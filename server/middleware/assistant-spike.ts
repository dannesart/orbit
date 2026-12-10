// EXPERIMENTAL (exp/assistant-connection-spike, never merged): the one entry to the A1.2b spike.
// Every experimental path answers 404 unless spikeState() proves the isolated setup (isolation.ts).
//   /.well-known/oauth-protected-resource[/mcp]   RFC 9728 protected resource metadata
//   /.well-known/oauth-authorization-server        RFC 8414 (served from the library's discovery)
//   /.well-known/openid-configuration              the library's discovery document
//   /oauth/*                                        oidc-provider (authorize, token, register, revoke, jwks)
//   /mcp                                            the MCP endpoint (SDK v2, stateless JSON)
//   /spike/*                                        experimental interaction and connections pages
import { spikeState } from '../spike/isolation'
import { createSpikeMcp, protectedResourceMetadata } from '../spike/mcp'
import { handleSpikePage } from '../spike/pages'
import { OAUTH_PREFIX, createSpikeProvider } from '../spike/provider'

const isSpikePath = (p: string) =>
  p === '/mcp' || p.startsWith(`${OAUTH_PREFIX}/`) || p.startsWith('/spike/')
  || p.startsWith('/.well-known/oauth-') || p === '/.well-known/openid-configuration'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let runtime: { provider: any; callback: (req: unknown, res: unknown) => Promise<void>; mcp: (r: Request) => Promise<Response> } | undefined

export default defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]!
  if (!isSpikePath(path)) return

  const state = await spikeState()
  if (!state.ok) {
    setResponseStatus(event, 404)
    return 'Not found'
  }
  if (!runtime) {
    const provider = createSpikeProvider(state)
    runtime = { provider, callback: provider.callback(), mcp: createSpikeMcp(state, provider) }
  }

  if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') {
    setResponseHeader(event, 'cache-control', 'no-store')
    return protectedResourceMetadata(state.settings)
  }
  if (path === '/mcp') {
    const response = await runtime.mcp(toWebRequest(event))
    return sendWebResponse(event, response)
  }
  if (path.startsWith('/spike/')) return handleSpikePage(event, state, runtime.provider)

  // RFC 8414's well-known name answers with the library's own discovery document.
  if (path === '/.well-known/oauth-authorization-server') event.node.req.url = '/.well-known/openid-configuration'
  else if (path.startsWith('/.well-known/oauth-')) {
    setResponseStatus(event, 404)
    return 'Not found'
  }
  // Hand the Node request to oidc-provider (Koa). On Nitro's Node server it's a real, unread stream.
  // On the Netlify preset, Nitro's localCall gives a mocked request (readable = false) holding the body
  // as a web ReadableStream, which the library can't read; it then uses its documented fallback for an
  // already-read body (req.body), so read it once here and hand it over as a Buffer.
  const req = event.node.req as typeof event.node.req & { body?: unknown }
  if (!req.readable && !['GET', 'HEAD'].includes(event.method)) req.body = (await readRawBody(event, false)) ?? Buffer.alloc(0)
  await runtime.callback(req, event.node.res)
})
