// Orbit's API acts only for Orbit's own pages: a request that changes something (anything but GET,
// HEAD and OPTIONS) must say, as browsers do, that it comes from one of Orbit's own origins (403
// otherwise), before anything is read. A production build with no trusted origin configured refuses them all. See utils/request-origin.ts. Assistant protocol routes (/oauth,
// /mcp, /connect) aren't under /api and keep their own rules.
import { fromOrbit, trustedOrigins } from '../utils/request-origin'

const METHODS_THAT_READ = new Set(['GET', 'HEAD', 'OPTIONS'])

export default defineEventHandler((event) => {
  if (METHODS_THAT_READ.has(event.method) || !event.path.startsWith('/api/')) return
  const req = event.node.req
  const config = useRuntimeConfig(event)
  const trusted = trustedOrigins([config.trustedOrigins, config.assistantIssuer], () => {
    const host = req.headers.host
    const tls = !!(req.socket as { encrypted?: boolean } | undefined)?.encrypted
    return host ? `${tls ? 'https' : 'http'}://${host}`.toLowerCase() : null
  }, import.meta.dev)
  if (fromOrbit(req.headers['sec-fetch-site'] as string | undefined, req.headers.origin, trusted)) return
  setResponseStatus(event, 403, 'Forbidden')
  setResponseHeader(event, 'cache-control', 'no-store')
  return { error: true, statusCode: 403, statusMessage: 'This request didn’t come from Orbit.', data: { reason: 'cross_site_request' } }
})
