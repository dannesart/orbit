// Assistant connections: request bodies are read once, capped, before any library sees them, and left
// where every reader finds them: h3 (readBody, toWebRequest) and oidc-provider both use an already-read
// `req.body` (oidc-provider's documented fallback). This is also what makes the library work on
// Netlify, where the request it's given is a mock whose body it can't read itself.
import type { H3Event } from 'h3'

/** The largest body an assistant route accepts. Protocol requests and MCP messages are small. */
export const MAX_BODY_BYTES = 64 * 1024
/**
 * The largest MCP message: one may carry a suggested Test case of up to 64 KiB (SUGGESTION_MAX_BYTES,
 * server/utils/testCaseSuggestions.ts) inside its JSON-RPC envelope. Room for that, so a suggestion larger
 * than its limit reaches the tool and is refused there, in words the assistant can act on.
 */
export const MCP_BODY_BYTES = 128 * 1024
/** How much of a refused body is read and discarded (never kept), so the 413 reaches the client. */
const DRAIN_LIMIT = 1024 * 1024

export async function readCappedBody(event: H3Event, max = MAX_BODY_BYTES): Promise<'ok' | 'too-large'> {
  const req = event.node.req as typeof event.node.req & { body?: unknown }
  const declared = Number(req.headers['content-length'])
  const declaredTooLarge = Number.isFinite(declared) && declared > max
  let body: Buffer
  if (req.readable) {
    // Nitro's Node server: a real stream, counted as it arrives (chunked bodies too). Not `for await`:
    // leaving that loop early destroys the socket, and the 413 would never arrive. Past the cap
    // nothing is kept; the rest is drained up to DRAIN_LIMIT so a client still sending gets the 413.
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
    // Netlify: the platform has already received the body (and caps it itself).
    if (declaredTooLarge) return 'too-large'
    body = (await readRawBody(event, false)) ?? Buffer.alloc(0)
    if (body.length > max) return 'too-large'
  }
  req.body = body
  return 'ok'
}
