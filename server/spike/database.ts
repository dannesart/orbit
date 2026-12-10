// EXPERIMENTAL (A1.2b spike, never merged): where the spike's database may be, how it must be reached,
// and how it is positively identified. Shared by the runtime (isolation.ts) and the hosted setup script
// (scripts/spike/setup-hosted-db.mjs, plain Node), so it has no relative imports.
import { isIP } from 'node:net'
import type { ConnectionOptions } from 'node:tls'
import postgres, { type Sql } from 'postgres'

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
export const isLoopbackHost = (host: string) => LOOPBACK.has(host.toLowerCase())

export type DatabaseTarget =
  | { ok: true; url: string; mode: 'local' | 'verified-tls'; ssl: false | ConnectionOptions }
  | { ok: false; reason: string }

/**
 * Loopback without an approved host: a local disposable database, no TLS. Otherwise the host must be
 * exactly the explicitly approved host, and the connection is TLS with the certificate chain and the
 * host name verified (against the system's roots, or `ca` when given). Connection options in the URL
 * (sslmode and the like) are refused, so nothing in the URL can weaken that. No deny-list: a database
 * that isn't positively approved is refused.
 */
export function resolveDatabaseTarget({ url, approvedHost, ca }: { url?: string; approvedHost?: string; ca?: string }): DatabaseTarget {
  if (!url) return { ok: false, reason: 'no isolated database configured' }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, reason: 'isolated database URL is not a URL' }
  }
  if (!['postgres:', 'postgresql:'].includes(parsed.protocol)) return { ok: false, reason: 'isolated database URL is not a PostgreSQL URL' }
  if (parsed.search) return { ok: false, reason: 'isolated database URL must not carry connection options' }
  const host = parsed.hostname.toLowerCase()
  if (!approvedHost) {
    return isLoopbackHost(host)
      ? { ok: true, url, mode: 'local', ssl: false }
      : { ok: false, reason: 'isolated database host is not approved' }
  }
  if (approvedHost.toLowerCase() !== host) return { ok: false, reason: 'isolated database host is not the approved host' }
  const bare = host.replace(/^\[|\]$/g, '')
  // A PEM given in a single-line environment value may carry literal "\n" sequences.
  const pem = ca?.replace(/\\n/g, '\n')
  return {
    ok: true,
    url,
    mode: 'verified-tls',
    ssl: { rejectUnauthorized: true, minVersion: 'TLSv1.2', ...(isIP(bare) ? {} : { servername: bare }), ...(pem ? { ca: pem } : {}) },
  }
}

/** A diagnostic naming a failure's kind (an error code), never a URL, host, key or token. */
export const errorCode = (e: unknown) => {
  const code = (e as { code?: unknown })?.code
  return typeof code === 'string' && /^[A-Z0-9_]{2,40}$/.test(code) ? ` (${code})` : ''
}

/** Connects (one connection, as Orbit's own useDb) and proves the database is the approved one. */
export async function openIdentifiedDatabase(
  database: Extract<DatabaseTarget, { ok: true }>,
  databaseId: string,
  marker: string,
): Promise<{ ok: true; db: Sql } | { ok: false; reason: string }> {
  // Locally there must be one connection: the disposable PGlite database serves every connection
  // through a single backend session.
  const db = postgres(database.url, { max: 1, prepare: false, ssl: database.ssl as never, idle_timeout: 20, connect_timeout: 10, onnotice: () => {} })
  try {
    const [row] = await db<{ found: number }[]>`SELECT 1 AS found FROM orbit_spike.isolation WHERE marker = ${marker} AND database_id = ${databaseId}::uuid`
    if (row) return { ok: true, db }
    await db.end({ timeout: 1 }).catch(() => {})
    return { ok: false, reason: 'not the approved database (its identity was not found)' }
  } catch (e) {
    await db.end({ timeout: 1 }).catch(() => {})
    // A PostgreSQL error (it answered) means the identity couldn't be read; anything else is the connection.
    const answered = typeof (e as { severity?: unknown })?.severity === 'string'
    return {
      ok: false,
      reason: answered
        ? `not the approved database (its identity could not be read)${errorCode(e)}`
        : `isolated database unreachable, or its TLS certificate could not be verified${errorCode(e)}`,
    }
  }
}
