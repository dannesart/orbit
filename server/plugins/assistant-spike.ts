// EXPERIMENTAL (exp/assistant-connection-spike, never merged): the one entry to the A1.2b spike.
//
// Installed at the very front of the request stack, ahead of Nitro's static files and Nuxt's pages,
// because a spike process must answer nothing of Orbit itself:
//   - spike off (the default): the spike's paths answer 404; everything else is Orbit, untouched;
//   - spike on (ORBIT_ASSISTANT_SPIKE=on): only the allowlisted routes (guard.ts) are answered, and only
//     once spikeState() has proved the isolated setup (isolation.ts); everything else is 404, so Orbit's
//     pages, /api and static files are unreachable from a spike process.
//   /.well-known/oauth-protected-resource[/mcp]   RFC 9728 protected resource metadata
//   /.well-known/oauth-authorization-server        RFC 8414 (served from the library's discovery)
//   /.well-known/openid-configuration              the library's discovery document
//   /oauth/{authorize,token,register,revoke,jwks}  oidc-provider
//   /mcp                                            the MCP endpoint (SDK v2, stateless)
//   /spike/{interaction,connections}/...           experimental interaction and connections pages
import type { H3Event } from 'h3'
import { isSpikeNamespace, isSpikeRoute, readCappedBody } from '../spike/guard'
import { spikeState } from '../spike/isolation'
import { createSpikeMcp, protectedResourceMetadata } from '../spike/mcp'
import { handleSpikePage } from '../spike/pages'
import { createSpikeProvider } from '../spike/provider'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let runtime: { provider: any; callback: (req: unknown, res: unknown) => Promise<void>; mcp: (r: Request) => Promise<Response> } | undefined

function notFound(event: H3Event) {
  setResponseStatus(event, 404)
  setResponseHeaders(event, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  return 'Not found'
}

function refuse(event: H3Event, status: number, error: string, description: string) {
  setResponseStatus(event, status)
  setResponseHeaders(event, { 'cache-control': 'no-store', ...(status === 413 ? { connection: 'close' } : {}) })
  return { error, error_description: description }
}

const spike = defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]!
  const on = process.env.ORBIT_ASSISTANT_SPIKE === 'on'
  if (!on) return isSpikeNamespace(path) ? notFound(event) : undefined
  if (!isSpikeRoute(path)) return notFound(event)

  const state = await spikeState()
  if (!state.ok) return notFound(event)

  // The public origin is the configured issuer, never the request's word for it. oidc-provider builds
  // every absolute URL it publishes (discovery, redirects) from Host / X-Forwarded-* (with proxy on),
  // so those are overwritten here, before any library reads them.
  const issuer = new URL(state.settings.issuer)
  const headers = event.node.req.headers
  headers.host = issuer.host
  headers['x-forwarded-host'] = issuer.host
  headers['x-forwarded-proto'] = issuer.protocol.slice(0, -1)
  delete headers.forwarded
  delete headers['x-forwarded-port']

  if (!runtime) {
    const provider = createSpikeProvider(state)
    runtime = { provider, callback: provider.callback(), mcp: createSpikeMcp(state, provider) }
  }

  // Every body is read here, once and capped, before any library sees the request.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(event.method) && await readCappedBody(event) === 'too-large') {
    return refuse(event, 413, 'invalid_request', 'The request body is too large.')
  }

  if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') {
    setResponseHeader(event, 'cache-control', 'no-store')
    return protectedResourceMetadata(state.settings)
  }
  if (path === '/mcp') return sendWebResponse(event, await runtime.mcp(toWebRequest(event)))
  if (path.startsWith('/spike/')) return handleSpikePage(event, state, runtime.provider)

  // Open registration has a ceiling, held by the database (orbit_spike.limits, enforced atomically by a
  // trigger on every insert: schema.ts). This is only the fast path that spares the library the work.
  if (path === '/oauth/register' && event.method === 'POST') {
    const [row] = await state.db<{ full: boolean | null }[]>`
      SELECT (SELECT count(*) FROM orbit_spike.oidc WHERE model = 'Client') >= (SELECT max_clients FROM orbit_spike.limits) AS full`
    if (row?.full !== false) {
      console.warn('[assistant-spike] client registration refused: limit reached')
      return refuse(event, 429, 'temporarily_unavailable', 'Client registration limit reached.')
    }
  }

  // RFC 8414's well-known name answers with the library's own discovery document.
  if (path === '/.well-known/oauth-authorization-server') event.node.req.url = '/.well-known/openid-configuration'
  // oidc-provider (Koa) reads the already-read body from req.body (its documented fallback).
  await runtime.callback(event.node.req, event.node.res)
})

export default defineNitroPlugin((nitroApp) => {
  // Ahead of every other handler, static files included.
  nitroApp.h3App.stack.unshift({ route: '', handler: spike })
})
