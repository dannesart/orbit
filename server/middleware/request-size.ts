// Every request to Orbit's API is bounded before any handler reads it: a body larger than its route
// takes is refused (413) without being kept, whatever the handler would have done with it. Each
// endpoint still applies its own, exact bounds to what it accepts (a Value, a name, a document); this
// is the outer limit, so nothing anyone sends costs more than its size allows. readCappedBody counts
// a streamed body as it arrives (chunked ones too) and leaves an accepted one where h3's readers find it.
import { readCappedBody } from '../assistant/body'
import { bodyIsNotJson } from '../utils/request-origin'

/** Signing in takes an address and a code: a few hundred bytes. */
export const AUTH_BODY_MAX = 8 * 1024
/** Above every bound Orbit keeps (the largest: a Test case's Value and expectation, 832 KiB). */
export const API_BODY_MAX = 1024 * 1024

export const bodyLimitFor = (path: string): number | null =>
  path.startsWith('/api/auth/') ? AUTH_BODY_MAX : path.startsWith('/api/') ? API_BODY_MAX : null

export default defineEventHandler(async (event) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(event.method)) return
  const max = bodyLimitFor(event.path.split('?')[0]!)
  if (max === null) return
  if (await readCappedBody(event, max) === 'ok') {
    // What was received, not what the headers announced: any body at all must be declared JSON (a form on
    // any page can send anything else). Nothing at all is a bodyless action, as ever.
    const received = (event.node.req as { body?: Buffer }).body
    if (!bodyIsNotJson(received, event.node.req.headers['content-type'])) return
    setResponseStatus(event, 415, 'Unsupported Media Type')
    setResponseHeader(event, 'cache-control', 'no-store')
    return { error: true, statusCode: 415, statusMessage: 'Send JSON.', data: { reason: 'unsupported_media_type' } }
  }
  setResponseStatus(event, 413, 'Request Entity Too Large')
  setResponseHeaders(event, { 'cache-control': 'no-store', connection: 'close' })
  return { error: true, statusCode: 413, statusMessage: 'This request is larger than Orbit takes.', data: { reason: 'request_too_large' } }
})
