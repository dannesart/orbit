// Assistant connections: the connection records and the protocol storage, on Orbit's real migrations
// (PGlite), as the least-privileged orbit_app.
import postgres from 'postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { activeConnection, createConnection, disconnect, endConnectionByGrant, listConnections } from '../server/assistant/connections'
import { claimInteraction, createStore, hashId } from '../server/assistant/store'
import { startTestDatabase } from './db'

const A = 'https://orbi-t.netlify.app'
const B = 'https://deploy-preview-70--orbi-t.netlify.app'
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'

let db: Awaited<ReturnType<typeof startTestDatabase>>
const sql = () => db.sql
let ada: string
let ben: string

beforeAll(async () => {
  db = await startTestDatabase({
    asApp: true,
    prepare: async (s: postgres.Sql) => {
      const rows = await s<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email, display_name) VALUES ('a', 'ada@x.test', 'Ada'), ('b', 'ben@x.test', 'Ben') RETURNING id`
      ;[ada, ben] = rows.map((r) => r.id) as [string, string]
    },
  })
}, 60_000)
afterAll(async () => { await db?.close() })
beforeEach(async () => {
  await sql()`DELETE FROM orbit.oauth_records`
  await sql()`UPDATE orbit.assistant_connections SET ended_at = now(), ended_reason = 'disconnected' WHERE ended_at IS NULL`
})

const connect = (userId: string, grantId: string, issuer = A) =>
  sql().begin((tx) => createConnection(tx, { userId, issuer, clientId: CLAUDE, clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))

describe('protocol storage', () => {
  it('keeps no recoverable credential: ids only as hashes, no jti in token payloads, given back only to whoever presents the value', async () => {
    const Store = createStore(sql(), A)
    const at = new Store('AccessToken')
    const token = 'secret-access-token-value-0123456789'
    await at.upsert(token, { jti: token, kind: 'AccessToken', grantId: 'g1', accountId: ada, exp: 9_999_999_999 }, 600)
    const raw = JSON.stringify(await sql()`SELECT * FROM orbit.oauth_records`)
    expect(raw).not.toContain(token)
    const [row] = await sql()<{ id_hash: string; payload: Record<string, unknown> }[]>`SELECT id_hash, payload FROM orbit.oauth_records`
    expect(row!.id_hash).toBe(hashId(token))
    expect(row!.payload).not.toHaveProperty('jti')
    expect(await at.find(token)).toMatchObject({ jti: token, grantId: 'g1' })
    expect(await at.find('another-value')).toBeUndefined()
  })

  it('finds sessions and interactions by uid only through its hash, and keeps a session whole', async () => {
    const Store = createStore(sql(), A)
    await new Store('Session').upsert('session-id-1', { jti: 'session-id-1', uid: 'session-uid-1', kind: 'Session' }, 600)
    expect(JSON.stringify(await sql()`SELECT uid_hash FROM orbit.oauth_records`)).not.toContain('session-uid-1')
    expect(await new Store('Session').findByUid('session-uid-1')).toMatchObject({ jti: 'session-id-1', uid: 'session-uid-1' })
  })

  it('is partitioned by deployment: another issuer never finds these records', async () => {
    await new (createStore(sql(), A))('AuthorizationCode').upsert('code-1', { jti: 'code-1', grantId: 'g' }, 60)
    expect(await new (createStore(sql(), B))('AuthorizationCode').find('code-1')).toBeUndefined()
    expect(await new (createStore(sql(), A))('AuthorizationCode').find('code-1')).toBeTruthy()
  })

  it('consumes once: a second use is refused and ends the connection behind it, as reuse', async () => {
    await connect(ada, 'grant-reuse')
    const codes = new (createStore(sql(), A))('AuthorizationCode')
    await codes.upsert('code-2', { jti: 'code-2', grantId: 'grant-reuse' }, 60)
    await codes.consume('code-2')
    expect(await codes.find('code-2')).toMatchObject({ consumed: expect.any(Number) })
    await expect(codes.consume('code-2')).rejects.toMatchObject({ error: 'invalid_grant' })
    const [c] = await sql()`SELECT ended_reason FROM orbit.assistant_connections WHERE grant_id = 'grant-reuse'`
    expect(c!.ended_reason).toBe('reuse')
    expect(await codes.find('code-2')).toBeUndefined() // the grant's records are gone
  })

  it('ends Orbit\'s connection when the library revokes a grant (the assistant gave it up)', async () => {
    await connect(ada, 'grant-revoked')
    const Store = createStore(sql(), A)
    await new Store('RefreshToken').upsert('rt-1', { jti: 'rt-1', grantId: 'grant-revoked' }, 600)
    await new Store('RefreshToken').revokeByGrantId('grant-revoked')
    expect(await activeConnection(sql(), A, 'grant-revoked', ada)).toBeNull()
    const [c] = await sql()`SELECT ended_reason FROM orbit.assistant_connections WHERE grant_id = 'grant-revoked'`
    expect(c!.ended_reason).toBe('assistant')
    expect(await new Store('RefreshToken').find('rt-1')).toBeUndefined()
  })

  it('lets an interaction be answered once only', async () => {
    await new (createStore(sql(), A))('Interaction').upsert('uid-1', { jti: 'uid-1', kind: 'Interaction' }, 600)
    expect(await claimInteraction(sql(), A, 'uid-1')).toBe(true)
    expect(await claimInteraction(sql(), A, 'uid-1')).toBe(false)
    expect(await claimInteraction(sql(), B, 'uid-1')).toBe(false) // nor from another deployment
    expect(await claimInteraction(sql(), A, 'no-such-uid')).toBe(false)
  })
})

describe('connections', () => {
  it('belong to their person and deployment; connecting again replaces the live one', async () => {
    await connect(ada, 'g-first')
    await new (createStore(sql(), A))('AccessToken').upsert('at-first', { jti: 'at-first', grantId: 'g-first' }, 600)
    await connect(ada, 'g-second')
    await connect(ben, 'g-ben')
    await connect(ada, 'g-preview', B)
    const list = await listConnections(sql(), ada, A)
    expect(list.map((c) => c.status)).toEqual(['connected', 'disconnected', 'disconnected', 'disconnected', 'disconnected', 'disconnected', 'disconnected'].slice(0, list.length))
    expect(list[0]).toMatchObject({ name: 'Claude', website: 'claude.ai', status: 'connected', endedBy: null })
    expect(list.filter((c) => c.status === 'connected')).toHaveLength(1)
    expect(await activeConnection(sql(), A, 'g-first', ada)).toBeNull() // replaced
    expect(await new (createStore(sql(), A))('AccessToken').find('at-first')).toBeUndefined() // its records went with it
    expect(await activeConnection(sql(), A, 'g-second', ada)).toEqual({ id: list[0]!.id })
    expect((await listConnections(sql(), ben, A)).filter((c) => c.status === 'connected')).toHaveLength(1)
    expect((await listConnections(sql(), ada, B))[0]).toMatchObject({ status: 'connected' })
  })

  it('refuses a request from an ended, expired, foreign-account or other-deployment connection', async () => {
    const id = await connect(ada, 'g-check')
    expect(await activeConnection(sql(), A, 'g-check', ada)).toEqual({ id })
    expect(await activeConnection(sql(), A, 'g-check', ben)).toBeNull()
    expect(await activeConnection(sql(), B, 'g-check', ada)).toBeNull()
    // Consent is absolute: 90 days from creation, and the app (orbit_app) can't rewrite either date
    const [{ days }] = await sql()<{ days: number }[]>`SELECT round(extract(epoch FROM consent_expires_at - created_at) / 86400) AS days FROM orbit.assistant_connections WHERE id = ${id}` as unknown as [{ days: number }]
    expect(Number(days)).toBe(90)
    await expect(sql()`UPDATE orbit.assistant_connections SET consent_expires_at = consent_expires_at + interval '90 days' WHERE id = ${id}`).rejects.toThrow(/permission denied/)
    await expect(sql()`UPDATE orbit.assistant_connections SET created_at = now() WHERE id = ${id}`).rejects.toThrow(/permission denied/)
    // Once the consent has run out (simulated as the database owner), the connection refuses at once
    await sql()`RESET ROLE`
    await sql()`UPDATE orbit.assistant_connections SET created_at = now() - interval '91 days', consent_expires_at = now() - interval '1 day' WHERE id = ${id}`
    await sql()`SET ROLE orbit_app`
    expect(await activeConnection(sql(), A, 'g-check', ada)).toBeNull()
    expect((await listConnections(sql(), ada, A)).find((c) => c.id === id)).toMatchObject({ status: 'expired' })
    await endConnectionByGrant(sql(), A, 'g-check', 'assistant')
    expect(await activeConnection(sql(), A, 'g-check', ada)).toBeNull()
  })

  it('is disconnected only by its owner, at once, and disconnecting again changes nothing', async () => {
    const id = await connect(ada, 'g-disc')
    expect(await disconnect(sql(), ben, A, id)).toBeNull() // not Ben's
    expect(await disconnect(sql(), ada, B, id)).toBeNull() // not this deployment's
    expect(await disconnect(sql(), ada, A, 'not-an-id')).toBeNull()
    const ended = await disconnect(sql(), ada, A, id)
    expect(ended).toMatchObject({ id, status: 'disconnected', endedBy: 'you' })
    expect(await activeConnection(sql(), A, 'g-disc', ada)).toBeNull()
    const again = await disconnect(sql(), ada, A, id)
    expect(again).toMatchObject({ id, status: 'disconnected', endedAt: ended!.endedAt })
  })
})
