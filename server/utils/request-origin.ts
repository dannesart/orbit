/**
 * Whether a request that changes something comes from Orbit's own pages, by the browser's word. Orbit's
 * API serves only its own pages, and every browser that runs them says where a request comes from:
 *
 * - Origin, when sent, must be one of Orbit's own origins, exactly (scheme, host and port).
 * - Sec-Fetch-Site, when sent, must be "same-origin" ("same-site" is a sibling site, not Orbit).
 * - A request with neither is refused: Orbit's API has no other callers to make room for (assistants
 *   use their own protocol routes, which this doesn't govern).
 * - With no trusted origin at all, everything is refused, Sec-Fetch-Site: same-origin included: a
 *   deployment that doesn't know its own address can't tell its own pages from anyone's.
 *
 * Orbit's own origins come from configuration, never from the request: the deployment's addresses
 * (trustedOriginsFrom, fixed at build time), the assistant issuer, and NUXT_TRUSTED_ORIGINS. Only a
 * development build (nuxt dev, on a developer's own machine) also trusts the request's own address: its
 * Host header and whether its connection is TLS, never a forwarded header.
 */
export function fromOrbit(site: string | undefined, origin: string | undefined, trusted: readonly string[]): boolean {
  if (!trusted.length) return false
  if (site === undefined && origin === undefined) return false
  if (site !== undefined && site !== 'same-origin') return false
  if (origin !== undefined && !trusted.includes(originOf(origin) ?? '')) return false
  return true
}

/** An origin in its one serialized form (lower-case host, default port omitted), or null if it isn't one. */
export function originOf(text: string | undefined): string | null {
  if (!text || text === 'null') return null
  try {
    const url = new URL(text)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null
  } catch {
    return null
  }
}

/**
 * A deployment's own addresses, from Netlify's build settings: its own address (DEPLOY_PRIME_URL) and its
 * permalink (DEPLOY_URL), and in production also the site's main address (URL). A deploy preview or
 * branch deploy never trusts production's address, nor production a preview's.
 */
export function trustedOriginsFrom(env: Record<string, string | undefined>): string {
  const own = [...(env.CONTEXT === 'production' ? [env.URL] : []), env.DEPLOY_PRIME_URL, env.DEPLOY_URL]
  return [...new Set(own.map((v) => originOf(v)).filter((v): v is string => !!v))].join(',')
}

/**
 * The origins Orbit trusts: the configured ones, and the request's own only in a development build (a
 * developer's own machine). A production build never trusts the request's own address, configured or not:
 * with nothing configured it trusts nothing, and fromOrbit refuses every request that changes something.
 * A local production build (npm run preview) or a test server says where it is with NUXT_TRUSTED_ORIGINS.
 */
export function trustedOrigins(configured: readonly (string | undefined)[], own: () => string | null, development = false): string[] {
  const list = [...new Set(configured.flatMap((c) => (c ?? '').split(',')).map((c) => originOf(c.trim())).filter((c): c is string => !!c))]
  if (!development) return list
  const fallback = originOf(own() ?? undefined)
  return fallback && !list.includes(fallback) ? [...list, fallback] : list
}

/** A body that isn't declared JSON: what any form on any page can send. Judged on the bytes received. */
export function bodyIsNotJson(received: Buffer | undefined, contentType: string | undefined): boolean {
  if (!received?.length) return false
  return (contentType ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/json'
}
