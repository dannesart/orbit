// Workspace assistant authority under real concurrency (PostgreSQL 17, separate sessions as orbit_app).
// An authorization being given while the capability is disabled, the person is removed, or the
// assistant is disconnected never survives as authority: either the change waits for it and then ends
// it (recorded on it), or it sees the change and is refused. A controlling session ("X") holds row
// locks to force each order; the domain functions run in their own sessions.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createConnection, disconnect } from '../../server/assistant/connections'
import {
  assistantWorkspaceAuthority, authorizeAssistant, revokeAssistant, setAssistantPolicy,
} from '../../server/utils/assistant-authority'
import { type Session, startPostgres } from './postgres'

const ISSUER = 'https://orbi-t.netlify.app'
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const READ = 'read_definitions' as const

let pg: Awaited<ReturnType<typeof startPostgres>>
let X: Session // controlling (superuser): holds row locks to force an order
let A: Session // authorizes
let C: Session // the concurrent change
let racers: Session[]
let k = 0

beforeAll(async () => {
  pg = await startPostgres()
  X = await pg.session('control', { superuser: true })
  A = await pg.session('authorize')
  C = await pg.session('change')
  racers = await Promise.all(Array.from({ length: 8 }, (_, i) => pg.session(`racer ${i}`)))
}, 180_000)
afterAll(async () => { await pg?.stop() })
afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting: no stuck or deadlocked sessions

/** An owner and a member in a fresh workspace permitting Read Definitions; the member has a live connection. */
async function world() {
  const n = ++k
  const [owner, member] = await pg.admin<{ id: string }[]>`
    INSERT INTO orbit.users (auth_subject, email, display_name) VALUES (${`o${n}`}, ${`o${n}@x.test`}, 'O'), (${`m${n}`}, ${`m${n}@x.test`}, 'M') RETURNING id`
  const w = await pg.admin.begin(async (tx) => { // the owner is a member: checked at commit
    const [row] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${`W${n}`}, ${owner!.id}, ${owner!.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${owner!.id}, ${row!.id}, 'admin'), (${member!.id}, ${row!.id}, 'member')`
    return row
  })
  const grantId = `grant-${n}`
  const connection = await pg.admin.begin((tx) => createConnection(tx, { userId: member!.id, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))
  expect(await setAssistantPolicy(pg.admin, owner!.id, w!.id, READ, true)).toMatchObject({ ok: true })
  const [p] = await pg.admin<{ id: string }[]>`SELECT id FROM orbit.workspace_assistant_policies WHERE workspace_id = ${w!.id} AND disabled_at IS NULL`
  const [m] = await pg.admin<{ id: string }[]>`SELECT id FROM orbit.memberships WHERE workspace_id = ${w!.id} AND user_id = ${member!.id}`
  return { ws: w!.id, owner: owner!.id, member: member!.id, membership: m!.id, policy: p!.id, connection, grantId }
}
type World = Awaited<ReturnType<typeof world>>
const authorize = (w: World, s: Pick<Session, 'sql'> = A) => authorizeAssistant(s.sql, w.member, w.ws, w.connection, READ, ISSUER)
const access = (w: World) => assistantWorkspaceAuthority(pg.admin, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: READ })
const reasons = async (w: World) => (await pg.admin<{ ended_reason: string | null }[]>`
  SELECT ended_reason FROM orbit.assistant_workspace_authorizations WHERE connection_id = ${w.connection} AND workspace_id = ${w.ws}`).map((r) => r.ended_reason)

/** X takes a row lock in its own open transaction, until released. */
async function hold(table: string, id: string, mode = 'FOR UPDATE') {
  await X.sql`BEGIN`
  await X.sql.unsafe(`SELECT 1 FROM orbit.${table} WHERE id = $1 ${mode}`, [id])
}
/** X holds an uncommitted authorization for the same connection, workspace and capability: an authorization in flight waits at its insert, after taking its locks. */
async function holdInsert(w: World) {
  await X.sql`BEGIN`
  await X.sql`INSERT INTO orbit.assistant_workspace_authorizations (connection_id, user_id, workspace_id, membership_id, policy_id, capability)
              VALUES (${w.connection}, ${w.member}, ${w.ws}, ${w.membership}, ${w.policy}, ${READ})`
}
const release = () => X.sql`ROLLBACK`

describe('authorizing while the capability is disabled', () => {
  it('disabled first: the authorization sees it and is refused', async () => {
    const w = await world()
    await hold('assistant_connections', w.connection) // pauses the authorization at the connection, before the policy
    const authorizing = authorize(w)
    await pg.waitsFor(A, X)
    expect(await setAssistantPolicy(C.sql, w.owner, w.ws, READ, false)).toMatchObject({ ok: true, enabled: false })
    await release()
    expect(await authorizing).toEqual({ ok: false, reason: 'policy_disabled' })
    expect(await reasons(w)).toEqual([])
    expect(await access(w)).toBeNull()
  })

  it('authorization first: disabling waits for it, then ends it', async () => {
    const w = await world()
    await holdInsert(w) // pauses the authorization at its insert, holding its locks
    const authorizing = authorize(w)
    await pg.waitsFor(A, X)
    const disabling = setAssistantPolicy(C.sql, w.owner, w.ws, READ, false)
    await pg.waitsFor(C, A) // the disable waits on the policy the authorization holds
    await release()
    expect(await authorizing).toEqual({ ok: true, capability: READ })
    expect(await disabling).toMatchObject({ ok: true, enabled: false })
    expect(await reasons(w)).toEqual(['policy_disabled'])
    expect(await access(w)).toBeNull()
  })
})

describe('authorizing while the person is removed', () => {
  it('authorization first: the removal waits for it, then ends it; rejoining restores nothing', async () => {
    const w = await world()
    await holdInsert(w)
    const authorizing = authorize(w)
    await pg.waitsFor(A, X)
    const removing = C.sql`DELETE FROM orbit.memberships WHERE id = ${w.membership}`.execute() // sent now: a tagged query is otherwise lazy
    await pg.waitsFor(C, A) // the removal waits on the membership the authorization holds
    await release()
    expect(await authorizing).toEqual({ ok: true, capability: READ })
    await removing
    expect(await reasons(w)).toEqual(['membership_ended'])
    expect(await access(w)).toBeNull()
    await pg.admin`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${w.member}, ${w.ws}, 'member')`
    expect(await access(w)).toBeNull()
  })

  it('removed first: the authorization waits, then finds no membership', async () => {
    const w = await world()
    await hold('memberships', w.membership) // the removal's delete will wait on X; so will the authorization's share lock
    const removing = C.sql`DELETE FROM orbit.memberships WHERE id = ${w.membership}`.execute() // sent now: a tagged query is otherwise lazy
    await pg.waitsFor(C, X)
    const authorizing = authorize(w)
    await pg.waitsFor(A, C)
    await release()
    await removing
    expect(await authorizing).toEqual({ ok: false, reason: 'not_found' })
    expect(await access(w)).toBeNull()
  })
})

describe('authorizing while the assistant is disconnected', () => {
  it('authorization first: the disconnect waits for it, then ends it; connecting again restores nothing', async () => {
    const w = await world()
    await holdInsert(w)
    const authorizing = authorize(w)
    await pg.waitsFor(A, X)
    const disconnecting = disconnect(C.sql, w.member, ISSUER, w.connection)
    await pg.waitsFor(C, A) // the disconnect waits on the connection the authorization holds
    await release()
    expect(await authorizing).toEqual({ ok: true, capability: READ })
    expect(await disconnecting).toMatchObject({ status: 'disconnected' })
    expect(await reasons(w)).toEqual(['connection_ended'])
    expect(await access(w)).toBeNull()
  })
})

describe('many changes at once', () => {
  it('keeps one authorization in force when the same one is given from many requests at once', async () => {
    const w = await world()
    const outcomes = await Promise.all(racers.map((s) => authorize(w, s)))
    expect(outcomes.every((o) => o.ok)).toBe(true)
    expect(await reasons(w)).toEqual([null])
    expect(await access(w)).not.toBeNull()
  })

  it('keeps one enablement in force when the owner enables it from many requests at once', async () => {
    const w = await world()
    await setAssistantPolicy(pg.admin, w.owner, w.ws, READ, false)
    const outcomes = await Promise.all(racers.map((s) => setAssistantPolicy(s.sql, w.owner, w.ws, READ, true)))
    expect(outcomes.every((o) => o.ok)).toBe(true)
    const [{ n }] = await pg.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.workspace_assistant_policies WHERE workspace_id = ${w.ws} AND disabled_at IS NULL` as unknown as [{ n: number }]
    expect(n).toBe(1)
    expect(await access(w)).toBeNull() // and nobody is authorized by it
  })
})

describe('revoking while the capability is disabled', () => {
  it('ends the authorization once, with the first reason; the other finds it already ended', async () => {
    const w = await world()
    expect(await authorize(w, { sql: pg.admin })).toMatchObject({ ok: true })
    const [a] = await pg.admin<{ id: string }[]>`SELECT id FROM orbit.assistant_workspace_authorizations WHERE connection_id = ${w.connection} AND ended_at IS NULL`
    await hold('assistant_workspace_authorizations', a!.id) // both endings queue behind X, revoke first
    const revoking = revokeAssistant(A.sql, w.member, w.ws, w.connection, READ)
    await pg.waitsFor(A, X)
    const disabling = setAssistantPolicy(C.sql, w.owner, w.ws, READ, false)
    await pg.waitsFor(C, A) // the disable's ending waits behind the revoke
    await release()
    expect(await revoking).toEqual({ ok: true, capability: READ })
    expect(await disabling).toMatchObject({ ok: true, enabled: false })
    expect(await reasons(w)).toEqual(['revoked']) // ended once; its history unchanged by the second ending
    expect(await access(w)).toBeNull()
  })
})

describe('a read in progress while authority is revoked (when a read is authorized)', () => {
  it('a read keeps the snapshot it was authorized in; the next one, begun after the revocation, is refused', async () => {
    const w = await world()
    expect(await authorize(w, { sql: pg.admin })).toMatchObject({ ok: true })
    // As every assistant tool call does: authority and the read in one read-only snapshot.
    await A.sql`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`
    try {
      expect(await assistantWorkspaceAuthority(A.sql, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: READ })).not.toBeNull()
      expect(await revokeAssistant(C.sql, w.member, w.ws, w.connection, READ)).toMatchObject({ ok: true }) // commits meanwhile, without waiting
      // Still the snapshot it was authorized in: consistent, as if it had finished before the revocation.
      expect(await assistantWorkspaceAuthority(A.sql, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: READ })).not.toBeNull()
    } finally {
      await A.sql`COMMIT`
    }
    expect(await access(w)).toBeNull() // every read that begins after the revocation is refused
  })
})
