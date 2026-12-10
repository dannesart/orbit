// EXPERIMENTAL (A1.2b spike, never merged): what a spike process answers at all, and how much it reads.
//
// With ORBIT_ASSISTANT_SPIKE=on the process is spike-only: these routes, and nothing else of Orbit
// (no pages, no /api, no static files), are answered; everything else is 404. Bodies are capped
// before any library reads them, and open client registration has a ceiling.
import type { H3Event } from 'h3'

/** The largest request body any spike route accepts. Registration metadata and MCP requests are small. */
export const SPIKE_MAX_BODY_BYTES = 64 * 1024
/** How much of a refused body is read and discarded (never kept) so the 413 reaches the client. */
const DRAIN_LIMIT = 1024 * 1024

/** The explicit allowlist: every path a spike process serves. */
export const SPIKE_ROUTES: readonly RegExp[] = [
  /^\/\.well-known\/oauth-protected-resource(\/mcp)?$/, // RFC 9728
  /^\/\.well-known\/oauth-authorization-server$/, // RFC 8414
  /^\/\.well-known\/openid-configuration$/,
  /^\/mcp$/,
  /^\/oauth\/authorize(\/[\w-]+)?$/, // the authorization endpoint, and its resume after the interaction
  /^\/oauth\/(token|register|revoke|jwks)$/,
  /^\/spike\/interaction\/[\w-]+(\/(approve|deny|shortcut))?$/,
  /^\/spike\/connections(\/[\w-]+\/revoke)?$/,
]

export const isSpikeRoute = (path: string) => SPIKE_ROUTES.some((r) => r.test(path))

/** The paths the spike owns even when it is off (always 404 then, never Orbit's app). */
export const isSpikeNamespace = (path: string) =>
  path === '/mcp' || path.startsWith('/oauth/') || path.startsWith('/spike/')
  || path.startsWith('/.well-known/oauth-') || path === '/.well-known/openid-configuration'

/**
 * Reads the body once, refusing more than `max` bytes, and leaves it where every reader finds it:
 * h3 (readBody, toWebRequest) and oidc-provider both use an already-read `req.body`.
 * On Nitro's Node server the request is a real stream, counted as it arrives (chunked bodies too).
 * On the Netlify preset it's a mocked request whose body the platform has already received
 * (Netlify itself caps request payloads), so it's measured after reading.
 */
export async function readCappedBody(event: H3Event, max = SPIKE_MAX_BODY_BYTES): Promise<'ok' | 'too-large'> {
  const req = event.node.req as typeof event.node.req & { body?: unknown }
  const declared = Number(req.headers['content-length'])
  const declaredTooLarge = Number.isFinite(declared) && declared > max
  let body: Buffer
  if (req.readable) {
    // Past the cap nothing more is kept. The rest is read and discarded up to DRAIN_LIMIT, so that a
    // client still sending gets the 413 rather than a reset connection (answering mid-upload races the
    // client's writes); beyond that the connection is simply closed. Not `for await`: leaving that loop
    // early destroys the socket.
    const read = await new Promise<Buffer | null>((resolve) => {
      if (declaredTooLarge && declared > DRAIN_LIMIT) return resolve(null)
      let chunks: Buffer[] = []
      let size = 0
      let over = declaredTooLarge
      const onData = (chunk: Buffer) => {
        size += chunk.length
        if (!over && size > max) { over = true; chunks = [] }
        if (!over) return void chunks.push(chunk)
        if (size > DRAIN_LIMIT) { req.off('data', onData); resolve(null) }
      }
      req.on('data', onData)
      req.once('end', () => resolve(over ? null : Buffer.concat(chunks)))
      req.once('error', () => resolve(null))
    })
    if (!read) return 'too-large'
    body = read
  } else {
    if (declaredTooLarge) return 'too-large'
    body = (await readRawBody(event, false)) ?? Buffer.alloc(0)
    if (body.length > max) return 'too-large'
  }
  req.body = body
  return 'ok'
}
