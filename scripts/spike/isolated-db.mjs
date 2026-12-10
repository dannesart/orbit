// EXPERIMENTAL (A1.2b spike, never merged): a disposable PostgreSQL (PGlite, in-process, on loopback),
// provisioned exactly like an approved hosted disposable database (provision.mjs): Orbit's real
// migrations, the spike's schema, its positive identity, the registration limit and two test accounts,
// plus a session for each account (for tests). Nothing here can reach the shared hosted database.
import { createHash, randomBytes } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'
import postgres from 'postgres'
import { freshKeys } from './keys.mjs'
import { provisionSpikeDatabase } from './provision.mjs'

/**
 * An empty PGlite database on a loopback socket, with Supabase's API roles (Orbit's migrations revoke
 * from them). `serve` lets a caller put something (a TLS terminator, in tests) in front of it.
 */
export async function startEmptyDatabase() {
  const pg = await PGlite.create({ extensions: { btree_gist } })
  await pg.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN;')
  const server = new PGLiteSocketServer({ db: pg, host: '127.0.0.1', port: 0, maxConnections: 20 })
  await server.start()
  const url = `postgres://postgres:postgres@${server.getServerConn()}/postgres`
  return { pg, url, port: Number(new URL(url).port), async close() { await server.stop(); await pg.close() } }
}

/**
 * `marker: false` makes a database that is otherwise identical but carries no identity (to prove the
 * refusal); `maxClients` sets the registration limit held by the database.
 */
export async function startIsolatedDatabase({ marker = true, maxClients = 25 } = {}) {
  const empty = await startEmptyDatabase()
  const sql = postgres(empty.url, { max: 1, prepare: false, ssl: false, onnotice: () => {} })
  const { databaseId, users: accounts } = await provisionSpikeDatabase(sql, { maxClients })
  if (!marker) await sql`DELETE FROM orbit_spike.isolation`

  /** @type {Record<'ada' | 'ben', { id: string, session: string }>} */
  const users = /** @type {any} */ ({})
  for (const key of /** @type {const} */ (['ada', 'ben'])) {
    const token = randomBytes(32).toString('base64url')
    await sql`INSERT INTO orbit.sessions (token_hash, user_id, created_at, expires_at) VALUES (${createHash('sha256').update(token).digest('hex')}, ${accounts[key].id}, now(), now() + interval '1 day')`
    users[key] = { id: accounts[key].id, session: token }
  }
  await empty.pg.exec('SET ROLE orbit_app') // as in production: the least-privileged role
  return {
    url: empty.url, port: empty.port, sql, users, databaseId,
    async close() { await sql.end({ timeout: 1 }); await empty.close() },
  }
}

export { freshKeys, shortcutCode } from './keys.mjs'

/**
 * The spike's own settings. Orbit's settings (NUXT_DATABASE_URL, NUXT_SUPABASE_*) are deliberately
 * absent: a spike process serves only the spike's routes, and refuses to run if it can see them.
 */
export async function spikeEnv({ databaseUrl, databaseId, issuer, extra = {} }) {
  return {
    ORBIT_ASSISTANT_SPIKE: 'on',
    ORBIT_SPIKE_DATABASE_URL: databaseUrl,
    ORBIT_SPIKE_DATABASE_ID: databaseId,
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
