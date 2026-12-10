// EXPERIMENTAL (exp/assistant-connection-spike, never merged): A1.2b compatibility spike for #49/#50.
//
// The spike's endpoints exist only when every one of these holds, checked once per process and
// failing closed (404 on every experimental path) otherwise:
//   1. ORBIT_ASSISTANT_SPIKE is exactly "on";
//   2. ORBIT_SPIKE_DATABASE_URL is set and points at a loopback host (never a hosted database);
//   3. that database contains the marker row the spike's own setup writes (orbit_spike.isolation),
//      which no shared or production database has: isolation is proven by content, not by a flag;
//   4. its issuer, cookie keys and signing keys are configured.
// The spike never uses Orbit's own database connection (useDb): accounts, sessions and protocol
// state are read from the isolated database only.
import postgres, { type Sql } from 'postgres'

export const SPIKE_MARKER = 'disposable-assistant-spike-database'

export interface SpikeSettings {
  issuer: string
  mcpUrl: string
  cookieKeys: string[]
  jwks: { keys: Record<string, unknown>[] }
  accessTokenTtl: number
  probeTool: boolean
  loginShortcut: boolean
}

export type SpikeState = { ok: true; db: Sql; settings: SpikeSettings } | { ok: false; reason: string }

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

/** The checks that need no database: which settings are present and well formed. */
export function readSpikeSettings(env: NodeJS.ProcessEnv): { ok: true; settings: SpikeSettings; databaseUrl: string } | { ok: false; reason: string } {
  if (env.ORBIT_ASSISTANT_SPIKE !== 'on') return { ok: false, reason: 'not enabled' }
  const databaseUrl = env.ORBIT_SPIKE_DATABASE_URL
  if (!databaseUrl) return { ok: false, reason: 'no isolated database configured' }
  let host: string
  try {
    host = new URL(databaseUrl).hostname
  } catch {
    return { ok: false, reason: 'isolated database URL is not a URL' }
  }
  if (!LOOPBACK.has(host)) return { ok: false, reason: 'isolated database is not on a loopback host' }
  const issuer = env.ORBIT_SPIKE_ISSUER?.replace(/\/+$/, '')
  if (!issuer || !/^https?:\/\/[^/]+$/.test(issuer)) return { ok: false, reason: 'no issuer origin configured' }
  const cookieKeys = (env.ORBIT_SPIKE_COOKIE_KEYS ?? '').split(',').filter((k) => k.length >= 32)
  if (!cookieKeys.length) return { ok: false, reason: 'no cookie keys configured' }
  let jwks: SpikeSettings['jwks']
  try {
    jwks = JSON.parse(env.ORBIT_SPIKE_JWKS ?? '')
    if (!Array.isArray(jwks?.keys) || !jwks.keys.length) throw new Error()
  } catch {
    return { ok: false, reason: 'no signing keys configured' }
  }
  const ttl = Number(env.ORBIT_SPIKE_ACCESS_TOKEN_TTL ?? 300)
  return {
    ok: true,
    databaseUrl,
    settings: {
      issuer,
      mcpUrl: `${issuer}/mcp`,
      cookieKeys,
      jwks,
      accessTokenTtl: Number.isInteger(ttl) && ttl > 0 ? ttl : 300,
      probeTool: env.ORBIT_SPIKE_PROBE_TOOL === 'on',
      loginShortcut: env.ORBIT_SPIKE_LOGIN_SHORTCUT === 'on',
    },
  }
}

let state: Promise<SpikeState> | undefined

/** The spike's state for this process: decided once, and never "on" without the isolated database's marker. */
export function spikeState(env: NodeJS.ProcessEnv = process.env): Promise<SpikeState> {
  state ??= (async (): Promise<SpikeState> => {
    const read = readSpikeSettings(env)
    if (!read.ok) return read
    // One connection: the spike's disposable PGlite database serves every connection through a single
    // backend session, so concurrent queries on two connections would interleave. (Real PostgreSQL would not.)
    const db = postgres(read.databaseUrl, { max: 1, prepare: false, ssl: false, idle_timeout: 20, connect_timeout: 5, onnotice: () => {} })
    try {
      const [row] = await db<{ marker: string }[]>`SELECT marker FROM orbit_spike.isolation WHERE marker = ${SPIKE_MARKER}`
      if (!row) throw new Error('marker missing')
    } catch {
      await db.end({ timeout: 1 }).catch(() => {})
      return { ok: false, reason: 'isolated database marker not found' }
    }
    return { ok: true, db, settings: read.settings }
  })().then((s) => {
    // One line, once: why it's off. Never a URL, key or token.
    if (!s.ok && s.reason !== 'not enabled') console.warn(`[assistant-spike] experimental endpoints disabled: ${s.reason}`)
    return s
  })
  return state
}
