/**
 * Where a request that changes something comes from, as the browser says, and what it sends. Orbit's
 * API acts only for Orbit's own pages (request-origin middleware).
 *
 * - Sec-Fetch-Site, which every current browser sends and no page can set, decides when present: only
 *   "same-origin" is Orbit itself ("same-site" is a sibling site, not Orbit).
 * - Without it (older browsers), Origin decides: it must be one of Orbit's own origins.
 * - With neither, the request comes from no browser, so it can't carry anyone's session by accident:
 *   the endpoint still decides, asking for a session as ever.
 */
export function fromElsewhere(site: string | undefined, origin: string | undefined, ownHosts: readonly string[]): boolean {
  if (site !== undefined) return site !== 'same-origin'
  if (origin === undefined) return false
  if (origin === 'null') return true
  try {
    return !ownHosts.includes(new URL(origin).host.toLowerCase())
  } catch {
    return true
  }
}

/** A body that isn't JSON: what a form on another page can send without anyone's permission. */
export function sendsNonJson(headers: { 'content-type'?: string; 'content-length'?: string; 'transfer-encoding'?: string }): boolean {
  const length = Number(headers['content-length'] ?? 0)
  const hasBody = (Number.isFinite(length) && length > 0) || headers['transfer-encoding'] !== undefined
  if (!hasBody) return false
  return (headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase() !== 'application/json'
}
