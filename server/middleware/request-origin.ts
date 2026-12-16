// Orbit's API acts only for Orbit's own pages: a request that changes something (anything but GET,
// HEAD and OPTIONS) is refused when the browser says it comes from another site (403), and a body must
// be JSON (415), before anything is read (request-size.ts runs after this). See utils/request-origin.ts.
import { fromElsewhere, sendsNonJson } from '../utils/request-origin'

const METHODS_THAT_READ = new Set(['GET', 'HEAD', 'OPTIONS'])

const hostOfOrigin = (origin: string | undefined) => {
  try {
    return origin ? new URL(origin).host : undefined
  } catch {
    return undefined
  }
}

export default defineEventHandler((event) => {
  if (METHODS_THAT_READ.has(event.method) || !event.path.startsWith('/api/')) return
  const headers = event.node.req.headers
  // Orbit's own hosts: the one this request addressed, and the configured public origin, if any.
  const ownHosts = [getRequestHost(event, { xForwardedHost: true }), hostOfOrigin(useRuntimeConfig(event).assistantIssuer)]
    .filter((h): h is string => !!h).map((h) => h.toLowerCase())
  if (fromElsewhere(headers['sec-fetch-site'] as string | undefined, headers.origin, ownHosts)) {
    setResponseStatus(event, 403, 'Forbidden')
    setResponseHeader(event, 'cache-control', 'no-store')
    return { error: true, statusCode: 403, statusMessage: 'This request didn’t come from Orbit.', data: { reason: 'cross_site_request' } }
  }
  if (sendsNonJson(headers)) {
    setResponseStatus(event, 415, 'Unsupported Media Type')
    setResponseHeader(event, 'cache-control', 'no-store')
    return { error: true, statusCode: 415, statusMessage: 'Send JSON.', data: { reason: 'unsupported_media_type' } }
  }
})
