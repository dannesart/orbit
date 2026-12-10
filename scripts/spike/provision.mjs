// EXPERIMENTAL (A1.2b spike, never merged): provisions a DISPOSABLE database for the spike, the same
// way locally (isolated-db.mjs, PGlite) and for an approved hosted disposable database
// (setup-hosted-db.mjs): Orbit's real migrations, the spike's schema, its positive identity (marker +
// a fresh random database id), the client registration limit, and two test accounts.
import { randomUUID } from 'node:crypto'
import { migrate } from '../../server/db/migrate.ts'
import { SPIKE_MARKER, spikeSchemaSql } from '../../server/spike/schema.ts'

/**
 * Refuses unless the database has never held Orbit or the spike: no `orbit` and no `orbit_spike`
 * schema. Orbit's shared database always has `orbit`, so it can never be provisioned by mistake.
 * @param {import('postgres').Sql} sql
 */
export async function assertPristine(sql) {
  const found = await sql`SELECT nspname FROM pg_namespace WHERE nspname IN ('orbit', 'orbit_spike')`
  if (found.length) throw new Error(`Refusing: this database already has the schema(s) ${found.map((r) => r.nspname).join(', ')}. The spike is provisioned only into a new, empty database.`)
}

/**
 * @param {import('postgres').Sql} sql a connection with rights to create schemas and roles
 * @param {{ maxClients?: number }} [options]
 * @returns {Promise<{ databaseId: string, users: Record<'ada' | 'ben', { id: string }> }>}
 */
export async function provisionSpikeDatabase(sql, { maxClients = 25 } = {}) {
  await assertPristine(sql)
  await migrate(sql) // creates orbit_app (the least-privileged runtime role) and Orbit's tables
  await sql.unsafe(spikeSchemaSql('orbit_app'))
  const databaseId = randomUUID()
  await sql`INSERT INTO orbit_spike.isolation (marker, database_id) VALUES (${SPIKE_MARKER}, ${databaseId})`
  await sql`INSERT INTO orbit_spike.limits (max_clients) VALUES (${maxClients})`
  /** @type {Record<'ada' | 'ben', { id: string }>} */
  const users = /** @type {any} */ ({})
  for (const [key, name] of [['ada', 'Ada (test)'], ['ben', 'Ben (test)']]) {
    const [u] = await sql`INSERT INTO orbit.users (auth_subject, email, display_name) VALUES (${'spike-' + key}, ${key + '@spike.test'}, ${name}) RETURNING id`
    users[/** @type {'ada' | 'ben'} */ (key)] = { id: u.id }
  }
  return { databaseId, users }
}
