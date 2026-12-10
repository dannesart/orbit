// EXPERIMENTAL (A1.2b spike, never merged): a disposable PostgreSQL (PGlite, in-process) with Orbit's
// real migrations, the spike's own schema and isolation marker, and two seeded test accounts.
// Nothing here can reach the shared hosted database.
import { createHash, randomBytes } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import { exportJWK, generateKeyPair } from 'jose'
import postgres from 'postgres'
import { migrate } from '../../server/db/migrate.ts'

export const SPIKE_MARKER = 'disposable-assistant-spike-database'
// Kept in step with server/spike/adapter.ts (SPIKE_SCHEMA_SQL).
const SCHEMA = `
CREATE SCHEMA IF NOT EXISTS orbit_spike;
CREATE TABLE IF NOT EXISTS orbit_spike.isolation (marker text PRIMARY KEY);
CREATE TABLE IF NOT EXISTS orbit_spike.oidc (
  model text NOT NULL, id text NOT NULL, payload jsonb NOT NULL, grant_id text, uid text, user_code text,
  expires_at timestamptz, consumed_at timestamptz, PRIMARY KEY (model, id));
CREATE INDEX IF NOT EXISTS oidc_grant_id ON orbit_spike.oidc (grant_id);
CREATE INDEX IF NOT EXISTS oidc_uid ON orbit_spike.oidc (model, uid);
GRANT USAGE ON SCHEMA orbit_spike TO orbit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON orbit_spike.oidc TO orbit_app;
GRANT SELECT ON orbit_spike.isolation TO orbit_app;
`

/** `marker: false` makes a database that is otherwise identical but unmarked (to prove the refusal). */
export async function startIsolatedDatabase({ marker = true } = {}) {
  const pg = await PGlite.create({ extensions: { btree_gist } })
  await pg.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;')
  const server = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port: 0, maxConnections: 20 })
  await server.start()
  const url = `postgres://postgres:postgres@${server.getServerConn()}/postgres`
  const sql = postgres(url, { max: 1, prepare: false, ssl: false, onnotice: () => {} })
  await migrate(sql)
  await sql.unsafe(SCHEMA)
  if (marker) await sql`INSERT INTO orbit_spike.isolation (marker) VALUES (${SPIKE_MARKER})`

  /** @type {Record<'ada' | 'ben', { id: string, session: string }>} */
  const users = /** @type {any} */ ({})
  for (const [key, name] of [['ada', 'Ada (test)'], ['ben', 'Ben (test)']]) {
    const [u] = await sql`INSERT INTO orbit.users (auth_subject, email, display_name) VALUES (${'spike-' + key}, ${key + '@spike.test'}, ${name}) RETURNING id`
    const token = randomBytes(32).toString('base64url')
    await sql`INSERT INTO orbit.sessions (token_hash, user_id, created_at, expires_at) VALUES (${createHash('sha256').update(token).digest('hex')}, ${u.id}, now(), now() + interval '1 day')`
    users[key] = { id: u.id, session: token }
  }
  await pg.exec('SET ROLE orbit_app') // as in production: the least-privileged role
  return {
    url, sql, users,
    async close() { await sql.end({ timeout: 1 }); await server.stop(); await pg.close() },
  }
}

/** Fresh signing and cookie keys for one run: never committed, never reused. */
export async function freshKeys() {
  const { privateKey } = await generateKeyPair('RS256', { extractable: true })
  const jwk = { ...(await exportJWK(privateKey)), use: 'sig', alg: 'RS256', kid: randomBytes(8).toString('hex') }
  return { ORBIT_SPIKE_JWKS: JSON.stringify({ keys: [jwk] }), ORBIT_SPIKE_COOKIE_KEYS: randomBytes(32).toString('base64url') }
}

/** A one-run access code for the experimental login shortcut (192 bits), shown only to the operator. */
export const shortcutCode = () => randomBytes(24).toString('base64url')

/**
 * The spike's own settings. Orbit's settings (NUXT_DATABASE_URL, NUXT_SUPABASE_*) are deliberately
 * absent: a spike process serves only the spike's routes, and refuses to run if it can see them.
 */
export async function spikeEnv({ databaseUrl, issuer, extra = {} }) {
  return {
    ORBIT_ASSISTANT_SPIKE: 'on',
    ORBIT_SPIKE_DATABASE_URL: databaseUrl,
    ORBIT_SPIKE_ISSUER: issuer,
    ...(await freshKeys()),
    ...extra,
  }
}

/** The only variables a spike process inherits from whoever starts it: what Node needs to run. */
const INHERITED = ['PATH', 'SystemRoot', 'TEMP', 'TMP']

/**
 * The whole environment of a spike process: nothing inherited beyond INHERITED (no tokens, credential
 * helpers or Orbit settings from the operator's shell), plus `vars`, and always bound to loopback.
 */
export function isolatedProcessEnv(vars) {
  /** @type {Record<string, string>} */
  const env = {}
  for (const name of INHERITED) if (process.env[name] !== undefined) env[name] = /** @type {string} */ (process.env[name])
  return { ...env, ...vars, NITRO_HOST: '127.0.0.1', HOST: '127.0.0.1' }
}
