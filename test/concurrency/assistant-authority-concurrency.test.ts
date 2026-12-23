// Workspace assistant authority under real concurrency (PostgreSQL 17, separate sessions as orbit_app).
// A participation being given while the person is removed or the assistant is disconnected never
// survives as access: either the change waits for it and then ends it (recorded on it), or it sees the
// change and is refused. A policy change never ends a participation, however it interleaves. A
// controlling session ("X") holds row locks to force each order; the domain functions run in their own
// sessions.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { WORKSPACE_ACCESS_TERMS } from '../../shared/features/assistantAccess'
import { createConnection, disconnect } from '../../server/assistant/connections'
import {
  allowWorkspace, assistantWorkspaceAuthority, endWorkspace, setAssistantPolicy,
} from '../../server/utils/assistant-authority'
import { createKnowledgeDocument, readKnowledgeDocument, readKnowledgeLibrary, saveKnowledgeRevision } from '../../server/utils/knowledge'
import { type Session, startPostgres } from './postgres'

const ISSUER = 'https://orbi-t.netlify.app'
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const READ = 'read_definitions' as const

let pg: Awaited<ReturnType<typeof startPostgres>>
let X: Session // controlling (superuser): holds row locks to force an order
let A: Session // allows (or ends) participation
let C: Session // the concurrent change
let racers: Session[]
let k = 0

beforeAll(async () => {
  pg = await startPostgres()
  X = await pg.session('control', { superuser: true })
  A = await pg.session('allow')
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
  const [m] = await pg.admin<{ id: string }[]>`SELECT id FROM orbit.memberships WHERE workspace_id = ${w!.id} AND user_id = ${member!.id}`
  return { ws: w!.id, owner: owner!.id, member: member!.id, membership: m!.id, connection, grantId }
}
type World = Awaited<ReturnType<typeof world>>
const allow = (w: World, s: Pick<Session, 'sql'> = A) => allowWorkspace(s.sql, w.member, w.connection, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)
const access = (w: World) => assistantWorkspaceAuthority(pg.admin, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: READ })
const reasons = async (w: World) => (await pg.admin<{ ended_reason: string | null }[]>`
  SELECT ended_reason FROM orbit.assistant_workspace_participations WHERE connection_id = ${w.connection} AND workspace_id = ${w.ws} ORDER BY granted_at, id`).map((r) => r.ended_reason)
/** The suggestion consent records made with that access (always together with it): null while in force, else why it ended. */
const consents = async (w: World) => (await pg.admin<{ ended_reason: string | null }[]>`
  SELECT s.ended_reason FROM orbit.assistant_suggestion_consents s JOIN orbit.assistant_workspace_participations a ON a.id = s.participation_id
   WHERE a.connection_id = ${w.connection} AND a.workspace_id = ${w.ws} ORDER BY s.granted_at, s.id`).map((r) => r.ended_reason)

/** X takes a row lock in its own open transaction, until released. */
async function hold(table: string, id: string, mode = 'FOR UPDATE') {
  await X.sql`BEGIN`
  await X.sql.unsafe(`SELECT 1 FROM orbit.${table} WHERE id = $1 ${mode}`, [id])
}
/** X holds an uncommitted participation for the same connection and workspace: one in flight waits at its insert, after taking its locks. */
async function holdInsert(w: World) {
  await X.sql`BEGIN`
  await X.sql`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
              VALUES (${w.connection}, ${w.member}, ${w.ws}, ${w.membership})`
}
const release = () => X.sql`ROLLBACK`

describe('allowing while the person is removed', () => {
  it('allowed first: the removal waits for it, then ends it; rejoining restores nothing', async () => {
    const w = await world()
    await holdInsert(w)
    const allowing = allow(w)
    await pg.waitsFor(A, X)
    const removing = C.sql`DELETE FROM orbit.memberships WHERE id = ${w.membership}`.execute() // sent now: a tagged query is otherwise lazy
    await pg.waitsFor(C, A) // the removal waits on the membership the participation holds
    await release()
    expect(await allowing).toEqual({ ok: true })
    await removing
    expect(await reasons(w)).toEqual(['membership_ended'])
    expect(await consents(w)).toEqual(['participation_ended']) // made with the access, ended with it
    expect(await access(w)).toBeNull()
    await pg.admin`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${w.member}, ${w.ws}, 'member')`
    expect(await access(w)).toBeNull()
  })

  it('removed first: allowing waits, then finds no membership', async () => {
    const w = await world()
    await hold('memberships', w.membership) // the removal's delete will wait on X; so will the allow's share lock
    const removing = C.sql`DELETE FROM orbit.memberships WHERE id = ${w.membership}`.execute() // sent now: a tagged query is otherwise lazy
    await pg.waitsFor(C, X)
    const allowing = allow(w)
    await pg.waitsFor(A, C)
    await release()
    await removing
    expect(await allowing).toEqual({ ok: false, reason: 'not_found' })
    expect(await reasons(w)).toEqual([])
    expect(await consents(w)).toEqual([]) // neither
    expect(await access(w)).toBeNull()
  })
})

describe('allowing while the assistant is disconnected', () => {
  it('allowed first: the disconnect waits for it, then ends it; connecting again restores nothing', async () => {
    const w = await world()
    await holdInsert(w)
    const allowing = allow(w)
    await pg.waitsFor(A, X)
    const disconnecting = disconnect(C.sql, w.member, ISSUER, w.connection)
    await pg.waitsFor(C, A) // the disconnect waits on the connection the participation holds
    await release()
    expect(await allowing).toEqual({ ok: true })
    expect(await disconnecting).toMatchObject({ status: 'disconnected' })
    expect(await reasons(w)).toEqual(['connection_ended'])
    expect(await consents(w)).toEqual(['participation_ended'])
    expect(await access(w)).toBeNull()
  })

  it('disconnected first: allowing waits, then finds no live connection', async () => {
    const w = await world()
    await hold('assistant_connections', w.connection)
    const disconnecting = disconnect(C.sql, w.member, ISSUER, w.connection)
    await pg.waitsFor(C, X)
    const allowing = allow(w)
    await pg.waitsFor(A, C)
    await release()
    expect(await disconnecting).toMatchObject({ status: 'disconnected' })
    expect(await allowing).toEqual({ ok: false, reason: 'connection_not_found' })
    expect(await reasons(w)).toEqual([])
    expect(await consents(w)).toEqual([])
  })
})

describe('allowing while the policy changes', () => {
  it('neither waits for the other, and the policy ends nothing: access follows the policy, the participation stays', async () => {
    const w = await world()
    await holdInsert(w)
    const allowing = allow(w)
    await pg.waitsFor(A, X)
    expect(await setAssistantPolicy(C.sql, w.owner, w.ws, READ, false)).toMatchObject({ ok: true, enabled: false }) // doesn't wait
    await release()
    expect(await allowing).toEqual({ ok: true })
    expect(await reasons(w)).toEqual([null])
    expect(await access(w)).toBeNull()
    await setAssistantPolicy(pg.admin, w.owner, w.ws, READ, true)
    expect(await access(w)).not.toBeNull()
  })
})

describe('many changes at once', () => {
  it('keeps one participation in force, with one consent record, when the same one is given from many requests at once', async () => {
    const w = await world()
    const outcomes = await Promise.all(racers.map((s) => allow(w, s)))
    expect(outcomes.every((o) => o.ok)).toBe(true)
    expect(await reasons(w)).toEqual([null])
    expect(await consents(w)).toEqual([null])
    expect(await access(w)).not.toBeNull()
  })

  it('keeps one enablement in force when the owner enables it from many requests at once', async () => {
    const w = await world()
    await setAssistantPolicy(pg.admin, w.owner, w.ws, READ, false)
    const outcomes = await Promise.all(racers.map((s) => setAssistantPolicy(s.sql, w.owner, w.ws, READ, true)))
    expect(outcomes.every((o) => o.ok)).toBe(true)
    const [{ n }] = await pg.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.workspace_assistant_policies WHERE workspace_id = ${w.ws} AND disabled_at IS NULL` as unknown as [{ n: number }]
    expect(n).toBe(1)
    expect(await access(w)).toBeNull() // and nobody is let in by it
  })
})

describe('ending while the assistant is disconnected', () => {
  it('ends the participation once, with the first reason; the other finds it already ended', async () => {
    const w = await world()
    expect(await allow(w, { sql: pg.admin })).toMatchObject({ ok: true })
    const [p] = await pg.admin<{ id: string }[]>`SELECT id FROM orbit.assistant_workspace_participations WHERE connection_id = ${w.connection} AND ended_at IS NULL`
    await hold('assistant_workspace_participations', p!.id) // both endings queue behind X, the person's first
    const ending = endWorkspace(A.sql, w.member, w.connection, w.ws, ISSUER)
    await pg.waitsFor(A, X)
    const disconnecting = disconnect(C.sql, w.member, ISSUER, w.connection)
    await pg.waitsFor(C, A) // the disconnect's ending waits behind the person's
    await release()
    expect(await ending).toEqual({ ok: true })
    expect(await disconnecting).toMatchObject({ status: 'disconnected' })
    expect(await reasons(w)).toEqual(['revoked']) // ended once; its history unchanged by the second ending
    expect(await access(w)).toBeNull()
  })
})

describe('a read in progress while access ends (when a read is authorized)', () => {
  it('a read keeps the snapshot it was authorized in; the next one, begun after the ending, is refused', async () => {
    const w = await world()
    expect(await allow(w, { sql: pg.admin })).toMatchObject({ ok: true })
    // As every assistant tool call does: authority and the read in one read-only snapshot.
    await A.sql`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`
    try {
      expect(await assistantWorkspaceAuthority(A.sql, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: READ })).not.toBeNull()
      expect(await endWorkspace(C.sql, w.member, w.connection, w.ws, ISSUER)).toMatchObject({ ok: true }) // commits meanwhile, without waiting
      // Still the snapshot it was authorized in: consistent, as if it had finished before the ending.
      expect(await assistantWorkspaceAuthority(A.sql, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: READ })).not.toBeNull()
    } finally {
      await A.sql`COMMIT`
    }
    expect(await access(w)).toBeNull() // every read that begins after the ending is refused
  })

  it('likewise for the policy: a read in progress keeps its snapshot; the next one follows the policy', async () => {
    const w = await world()
    expect(await allow(w, { sql: pg.admin })).toMatchObject({ ok: true })
    await A.sql`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`
    try {
      expect(await assistantWorkspaceAuthority(A.sql, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: READ })).not.toBeNull()
      expect(await setAssistantPolicy(C.sql, w.owner, w.ws, READ, false)).toMatchObject({ ok: true })
      expect(await assistantWorkspaceAuthority(A.sql, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: READ })).not.toBeNull()
    } finally {
      await A.sql`COMMIT`
    }
    expect(await access(w)).toBeNull()
    expect(await reasons(w)).toEqual([null])
  })
})

describe('a Knowledge read in progress while the document and access change', () => {
  it('reads authority and Knowledge from one snapshot: a revision saved and access ended meanwhile are seen only by the next read', async () => {
    const w = await world()
    const KNOWLEDGE = 'read_knowledge' as const
    expect(await setAssistantPolicy(pg.admin, w.owner, w.ws, KNOWLEDGE, true)).toMatchObject({ ok: true })
    expect(await allow(w, { sql: pg.admin })).toMatchObject({ ok: true })
    const made = await createKnowledgeDocument(pg.admin, w.owner, w.ws, { title: 'Principles', content: 'Be kind.' })
    if (!made.ok) throw new Error('not made')
    const doc = made.document.id
    const authority = (s: Pick<Session, 'sql'>) => assistantWorkspaceAuthority(s.sql, { issuer: ISSUER, grantId: w.grantId, userId: w.member, workspaceId: w.ws, capability: KNOWLEDGE })

    // As the Knowledge tools do: authority, then the reads, in one read-only snapshot.
    await A.sql`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`
    try {
      expect(await authority(A)).not.toBeNull()
      expect((await readKnowledgeDocument(A.sql, w.member, w.ws, doc, null))!.current).toMatchObject({ revision: 1, content: 'Be kind.' })
      // Meanwhile, committed without waiting: a new revision, then the person ends the participation.
      expect(await saveKnowledgeRevision(C.sql, w.owner, w.ws, doc, { basedOn: 1, title: 'Principles', description: '', content: 'Be kind, and say why.' })).toMatchObject({ ok: true, changed: true })
      expect(await endWorkspace(C.sql, w.member, w.connection, w.ws, ISSUER)).toMatchObject({ ok: true })
      // Still the one snapshot: the same authority and the same Knowledge, never a mix of before and after.
      expect(await authority(A)).not.toBeNull()
      const read = (await readKnowledgeDocument(A.sql, w.member, w.ws, doc, null))!
      expect([read.current.revision, read.current.content, read.revisions.length]).toEqual([1, 'Be kind.', 1])
      expect((await readKnowledgeDocument(A.sql, w.member, w.ws, doc, 2))!.shown).toBeNull() // revision 2 doesn't exist in this snapshot
      expect((await readKnowledgeLibrary(A.sql, w.member, w.ws, 'say why')).documents).toEqual([])
    } finally {
      await A.sql`COMMIT`
    }
    // The next read begins after both: refused, and the document has moved on.
    expect(await authority({ sql: pg.admin })).toBeNull()
    expect((await readKnowledgeDocument(pg.admin, w.member, w.ws, doc, null))!.current.revision).toBe(2)
  })
})
