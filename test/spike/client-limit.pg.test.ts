// EXPERIMENTAL (A1.2b spike, never merged): the client registration ceiling is held by the database,
// under REAL concurrency: PostgreSQL 17 (embedded-postgres, a temporary local server on loopback) with
// truly concurrent sessions as orbit_app, through the spike's own adapter. PGlite (one backend session)
// can't show this. Provisioned exactly as a hosted disposable database would be (provision.mjs).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import EmbeddedPostgres from 'embedded-postgres'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { provisionSpikeDatabase } from '../../scripts/spike/provision.mjs'
import { createAdapterFactory } from '../../server/spike/adapter'

const CAP = 10

describe('client registration ceiling on real PostgreSQL', () => {
  let dir: string
  let server: EmbeddedPostgres
  let url: string
  let admin: postgres.Sql
  const sessions: postgres.Sql[] = []

  /** One backend session as orbit_app: what one serverless instance's connection is. */
  async function session() {
    const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {} })
    await sql`SET ROLE orbit_app`
    sessions.push(sql)
    return sql
  }
  const clients = async () => (await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit_spike.oidc WHERE model = 'Client'`)[0]!.n
  const clear = () => admin`DELETE FROM orbit_spike.oidc WHERE model = 'Client'`
  const metadata = (i: number | string) => ({ client_id: `c-${i}`, redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], token_endpoint_auth_method: 'none' })

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'orbit-spike-pg-'))
    const port = 50_000 + Math.floor(Math.random() * 10_000)
    const password = Math.random().toString(36).slice(2) // throwaway, for this local server only
    server = new EmbeddedPostgres({ databaseDir: join(dir, 'data'), user: 'postgres', password, port, persistent: false, onLog: () => {}, onError: () => {} })
    await server.initialise()
    await server.start()
    url = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`
    admin = postgres(url, { max: 1, onnotice: () => {} })
    await provisionSpikeDatabase(admin, { maxClients: CAP })
  }, 180_000)
  afterAll(async () => {
    for (const s of sessions) await s.end({ timeout: 1 })
    await admin?.end({ timeout: 1 })
    await server?.stop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('admits exactly the room left when 40 sessions register at once', async () => {
    await clear()
    const all = await Promise.all(Array.from({ length: 40 }, () => session()))
    const Client = (sql: postgres.Sql) => new (createAdapterFactory(sql))('Client')
    const outcomes = await Promise.allSettled(all.map((sql, i) => Client(sql).upsert(`c-${i}`, metadata(i))))
    const refused = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected')
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(CAP)
    expect(refused).toHaveLength(40 - CAP)
    for (const r of refused) expect(r.reason).toMatchObject({ status: 429, error: 'temporarily_unavailable' })
    expect(await clients()).toBe(CAP)
  }, 60_000)

  it('makes a competing registration wait for the one in progress, then counts it', async () => {
    await clear()
    for (let i = 0; i < CAP - 1; i++) await admin`INSERT INTO orbit_spike.oidc (model, id, payload) VALUES ('Client', ${`pre-${i}`}, ${admin.json(metadata(i))})`
    const [first, second] = [await session(), await session()]
    const pid = (await second<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`)[0]!.pid
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    // first: takes the last place inside a transaction that stays open
    const firstDone = first.begin(async (tx) => {
      await tx`INSERT INTO orbit_spike.oidc (model, id, payload) VALUES ('Client', 'last', ${tx.json(metadata('last'))})`
      await held
    })
    await new Promise((r) => setTimeout(r, 200))
    // second: must wait (for the advisory lock), not count past the uncommitted insert
    const secondDone = second`INSERT INTO orbit_spike.oidc (model, id, payload) VALUES ('Client', 'late', ${second.json(metadata('late'))})`.then(() => 'admitted', (e) => e.code)
    let waited = false
    for (let i = 0; i < 100 && !waited; i++) {
      const [row] = await admin<{ wait: string | null }[]>`SELECT wait_event_type AS wait FROM pg_stat_activity WHERE pid = ${pid}`
      waited = row?.wait === 'Lock'
      if (!waited) await new Promise((r) => setTimeout(r, 25))
    }
    expect(waited).toBe(true)
    release()
    await firstDone
    expect(await secondDone).toBe('SP429') // refused once the first committed: the database is full
    expect(await clients()).toBe(CAP)
  }, 60_000)

  it('admits the waiting registration when the one in progress rolls back', async () => {
    await clear()
    for (let i = 0; i < CAP - 1; i++) await admin`INSERT INTO orbit_spike.oidc (model, id, payload) VALUES ('Client', ${`pre-${i}`}, ${admin.json(metadata(i))})`
    const [first, second] = [await session(), await session()]
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const firstDone = first.begin(async (tx) => {
      await tx`INSERT INTO orbit_spike.oidc (model, id, payload) VALUES ('Client', 'last', ${tx.json(metadata('last'))})`
      await held
      throw new Error('roll back')
    }).catch(() => 'rolled back')
    await new Promise((r) => setTimeout(r, 200))
    const secondDone = second`INSERT INTO orbit_spike.oidc (model, id, payload) VALUES ('Client', 'late', ${second.json(metadata('late'))})`.then(() => 'admitted', (e) => e.code)
    await new Promise((r) => setTimeout(r, 200))
    release()
    expect(await firstDone).toBe('rolled back')
    expect(await secondDone).toBe('admitted')
    expect(await clients()).toBe(CAP)
  }, 60_000)

  it('keeps updating an existing client possible at the ceiling, and refuses when the limit is missing', async () => {
    const sql = await session()
    const adapter = new (createAdapterFactory(sql))('Client')
    const id = (await admin<{ id: string }[]>`SELECT id FROM orbit_spike.oidc WHERE model = 'Client' LIMIT 1`)[0]!.id
    await adapter.upsert(id, { ...metadata(id), client_name: 'renamed' }) // an update, not a new client
    expect(await clients()).toBe(CAP)
    await admin`DELETE FROM orbit_spike.limits`
    try {
      await expect(new (createAdapterFactory(sql))('Client').upsert('no-limit', metadata('no-limit'))).rejects.toMatchObject({ status: 429 })
    } finally {
      await admin`INSERT INTO orbit_spike.limits (max_clients) VALUES (${CAP})`
    }
  }, 60_000)
})
