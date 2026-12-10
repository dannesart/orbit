// Assistant connections (#49, #50): the deployment's settings. Everything here comes from the
// deployment's own configuration, never from a request. Off unless NUXT_ASSISTANT_CONNECTIONS=on, and
// off (failing closed, one log line) if anything it needs is missing or malformed.
//
//   NUXT_ASSISTANT_CONNECTIONS     "on" to enable; anything else: every assistant path answers 404
//   NUXT_ASSISTANT_ISSUER          the trusted public origin of this deployment; by default fixed at
//                                  build time from Netlify's own deploy settings (nuxt.config.ts)
//   NUXT_ASSISTANT_JWKS            the signing keys, a JWKS with private keys (per deploy context)
//   NUXT_ASSISTANT_COOKIE_KEYS     comma-separated keys of 32+ characters (per deploy context)
//   NUXT_ASSISTANT_CLIENT_HOSTS    which assistants may connect, by their verified web address
//                                  (default claude.ai)
//   NUXT_ASSISTANT_PILOT_ACCOUNTS  TEMPORARY rollout restriction: comma-separated Orbit account ids that
//                                  may connect; empty means no restriction. Not a domain concept.

/** What a connection lets an assistant do. In this slice: be connected, nothing else. */
export const ASSISTANT_SCOPE = 'orbit:connect'

export const LIFETIMES = {
  accessToken: 10 * 60,
  refreshToken: 30 * 24 * 60 * 60,
  /** Absolute: from consent, never extended by refreshing. */
  consent: 90 * 24 * 60 * 60,
  authorizationCode: 60,
  interaction: 10 * 60,
  session: 10 * 60,
} as const

/** The names Orbit itself gives the assistants it knows, by verified web address. */
const KNOWN_ASSISTANTS: Record<string, string> = { 'claude.ai': 'Claude' }

export interface AssistantSettings {
  issuer: string
  mcpUrl: string
  jwks: { keys: Record<string, unknown>[] }
  cookieKeys: string[]
  clientHosts: string[]
  pilotAccounts: string[]
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** https, or http only on loopback (local tests). An origin exactly: no path, query or trailing slash. */
export function parseIssuer(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^https?:\/\/[^/?#\s]+$/.test(value)) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (url.origin !== value || url.username || url.password) return undefined
  return url.protocol === 'https:' || LOOPBACK.has(url.hostname) ? value : undefined
}

type Config = Record<string, unknown>
const list = (value: unknown) => (typeof value === 'string' ? value : '').split(',').map((s) => s.trim()).filter(Boolean)

export const assistantEnabled = (config: Config) => config.assistantConnections === 'on'

/** The settings, or why the feature can't run. */
export function readAssistantSettings(config: Config): { ok: true; settings: AssistantSettings } | { ok: false; reason: string } {
  if (!assistantEnabled(config)) return { ok: false, reason: 'not enabled' }
  const issuer = parseIssuer(config.assistantIssuer)
  if (!issuer) return { ok: false, reason: 'no valid issuer configured (an https origin)' }
  let jwks: AssistantSettings['jwks']
  try {
    // Nuxt parses a JSON-looking environment value into an object; a string is parsed here.
    const raw = config.assistantJwks
    jwks = typeof raw === 'string' ? JSON.parse(raw) : raw as AssistantSettings['jwks']
    if (!Array.isArray(jwks?.keys) || !jwks.keys.length || !jwks.keys.every((k) => k && typeof k === 'object' && 'd' in k)) throw new Error()
  } catch {
    return { ok: false, reason: 'no signing keys configured' }
  }
  const cookieKeys = list(config.assistantCookieKeys)
  if (!cookieKeys.length || cookieKeys.some((k) => k.length < 32)) return { ok: false, reason: 'no cookie keys configured (32+ characters each)' }
  const clientHosts = list(config.assistantClientHosts ?? 'claude.ai').map((h) => h.toLowerCase())
  if (!clientHosts.length || !clientHosts.every((h) => HOST.test(h))) return { ok: false, reason: 'invalid assistant hosts' }
  const pilotAccounts = list(config.assistantPilotAccounts)
  if (!pilotAccounts.every((id) => UUID.test(id))) return { ok: false, reason: 'invalid pilot accounts' }
  return { ok: true, settings: { issuer, mcpUrl: `${issuer}/mcp`, jwks, cookieKeys, clientHosts, pilotAccounts } }
}

/** TEMPORARY rollout restriction: whether this account may connect assistants (and use them). */
export const pilotAllows = (settings: AssistantSettings, accountId: string) =>
  !settings.pilotAccounts.length || settings.pilotAccounts.includes(accountId)

export interface AssistantIdentity {
  /** Orbit's own name for it when Orbit knows it, otherwise its web address. Never a name it gives itself. */
  name: string
  /** The verified web address it connects from: the host its metadata document was fetched from over https. */
  host: string
}

/** The verified identity of an assistant client (a client ID metadata document URL), if it's one Orbit accepts. */
export function assistantIdentity(settings: Pick<AssistantSettings, 'clientHosts'>, clientId: unknown): AssistantIdentity | undefined {
  if (typeof clientId !== 'string') return undefined
  let url: URL
  try {
    url = new URL(clientId)
  } catch {
    return undefined
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return undefined
  const host = url.hostname.toLowerCase()
  if (!settings.clientHosts.includes(host)) return undefined
  return { name: KNOWN_ASSISTANTS[host] ?? host, host }
}

/** The display identity of a stored connection's host (no fetch, no settings needed). */
export const identityForHost = (host: string): AssistantIdentity => ({ name: KNOWN_ASSISTANTS[host] ?? host, host })
