// EXPERIMENTAL (exp/assistant-connection-spike, never merged): A1.2b compatibility spike for #49/#50.
//
// The spike's endpoints exist only when every one of these holds, checked once per process (per
// serverless instance) and failing closed (404 on every experimental path) otherwise:
//   1. ORBIT_ASSISTANT_SPIKE is exactly "on";
//   2. none of Orbit's own database or Supabase settings is visible to the process: a spike process
//      must not hold a real credential at all, whatever it would or wouldn't use;
//   3. the issuer is configured explicitly (never derived from a request) and is https, or http on
//      loopback for local runs;
//   4. the database is POSITIVELY IDENTIFIED as the approved disposable one:
//        - its host is loopback (local runs), or exactly the explicitly approved host
//          (ORBIT_SPIKE_DATABASE_HOST), reached over TLS with a verified certificate and host name;
//        - it holds the spike's marker together with the exact random database id minted by the
//          spike's setup for that database (ORBIT_SPIKE_DATABASE_ID): no other database has it;
//      no host deny-list is involved: anything not positively identified is refused;
//   5. cookie keys and signing keys are configured;
//   6. the experimental login shortcut, if on, is protected by a strong access code.
// The spike never uses Orbit's own database connection (useDb): accounts, sessions and protocol
// state are read from the identified disposable database only.
import { createHash, timingSafeEqual } from 'node:crypto'
import type { Sql } from 'postgres'
import { type DatabaseTarget, isLoopbackHost, openIdentifiedDatabase, resolveDatabaseTarget } from './database'
import { SPIKE_MARKER } from './schema'

export { SPIKE_MARKER }

export interface SpikeSettings {
  issuer: string
  mcpUrl: string
  cookieKeys: string[]
  jwks: { keys: Record<string, unknown>[] }
  accessTokenTtl: number
  probeTool: boolean
  loginShortcut: boolean
  /** Checks a submitted shortcut access code (constant time). Always false when the shortcut is off. */
  shortcutCodeMatches: (submitted: string) => boolean
}

/** Orbit's real settings: a spike process refuses to run if it can see any of them. */
const ORBIT_CREDENTIALS = /^(NUXT_DATABASE_URL|DATABASE_URL|MIGRATION_DATABASE_URL|NUXT_SUPABASE_\w+|SUPABASE_\w+)$/i
const MIN_SHORTCUT_CODE = 22 // 128 bits and more as base64url
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const digest = (s: string) => createHash('sha256').update(s).digest()

export type SpikeState = { ok: true; db: Sql; settings: SpikeSettings } | { ok: false; reason: string }

/** An issuer origin, given explicitly: https, or http only on loopback (local runs). */
function readIssuer(value?: string): string | undefined {
  const issuer = value?.replace(/\/+$/, '')
  if (!issuer || !/^https?:\/\/[^/?#]+$/.test(issuer)) return undefined
  const url = new URL(issuer)
  if (url.origin !== issuer) return undefined
  if (url.protocol === 'https:') return issuer
  return isLoopbackHost(url.hostname) ? issuer : undefined
}

type Read = { ok: true; settings: SpikeSettings; database: Extract<DatabaseTarget, { ok: true }>; databaseId: string } | { ok: false; reason: string }

/** The checks that need no database: which settings are present and well formed. */
export function readSpikeSettings(env: NodeJS.ProcessEnv): Read {
  if (env.ORBIT_ASSISTANT_SPIKE !== 'on') return { ok: false, reason: 'not enabled' }
  // Names only, never values, in the reason.
  const visible = Object.keys(env).filter((k) => ORBIT_CREDENTIALS.test(k) && env[k])
  if (visible.length) return { ok: false, reason: `Orbit's own settings are present in the environment (${visible.join(', ')})` }
  const database = resolveDatabaseTarget({ url: env.ORBIT_SPIKE_DATABASE_URL, approvedHost: env.ORBIT_SPIKE_DATABASE_HOST || undefined, ca: env.ORBIT_SPIKE_DATABASE_CA || undefined })
  if (!database.ok) return database
  const databaseId = env.ORBIT_SPIKE_DATABASE_ID ?? ''
  if (!UUID.test(databaseId)) return { ok: false, reason: 'no approved database identity configured' }
  const issuer = readIssuer(env.ORBIT_SPIKE_ISSUER)
  if (!issuer) return { ok: false, reason: 'no valid issuer configured (https, or http on loopback)' }
  const cookieKeys = (env.ORBIT_SPIKE_COOKIE_KEYS ?? '').split(',').filter((k) => k.length >= 32)
  if (!cookieKeys.length) return { ok: false, reason: 'no cookie keys configured' }
  let jwks: SpikeSettings['jwks']
  try {
    jwks = JSON.parse(env.ORBIT_SPIKE_JWKS ?? '')
    if (!Array.isArray(jwks?.keys) || !jwks.keys.length) throw new Error()
  } catch {
    return { ok: false, reason: 'no signing keys configured' }
  }
  const loginShortcut = env.ORBIT_SPIKE_LOGIN_SHORTCUT === 'on'
  const code = env.ORBIT_SPIKE_LOGIN_SHORTCUT_CODE ?? ''
  if (loginShortcut && code.length < MIN_SHORTCUT_CODE) return { ok: false, reason: 'login shortcut enabled without a strong access code' }
  const expected = digest(code)
  const ttl = Number(env.ORBIT_SPIKE_ACCESS_TOKEN_TTL ?? 300)
  return {
    ok: true,
    database,
    databaseId,
    settings: {
      issuer,
      mcpUrl: `${issuer}/mcp`,
      cookieKeys,
      jwks,
      accessTokenTtl: Number.isInteger(ttl) && ttl > 0 ? ttl : 300,
      probeTool: env.ORBIT_SPIKE_PROBE_TOOL === 'on',
      loginShortcut,
      shortcutCodeMatches: (submitted) => loginShortcut && timingSafeEqual(digest(submitted), expected),
    },
  }
}

let state: Promise<SpikeState> | undefined

/** The spike's state for this process: decided once, and never "on" without the identified database. */
export function spikeState(env: NodeJS.ProcessEnv = process.env): Promise<SpikeState> {
  state ??= (async (): Promise<SpikeState> => {
    const read = readSpikeSettings(env)
    if (!read.ok) return read
    const opened = await openIdentifiedDatabase(read.database, read.databaseId, SPIKE_MARKER)
    return opened.ok ? { ok: true, db: opened.db, settings: read.settings } : opened
  })().then((s) => {
    // One line, once: why it's off. Never a URL, key or token.
    if (!s.ok && s.reason !== 'not enabled') console.warn(`[assistant-spike] experimental endpoints disabled: ${s.reason}`)
    return s
  })
  return state
}
