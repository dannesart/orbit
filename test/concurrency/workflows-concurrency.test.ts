// Workflows as truly concurrent PostgreSQL transactions (npm run test:concurrency; not part of npm
// test). Each operation is Orbit's real domain function, in its own session as orbit_app; a
// controlling session ("X") holds specific row locks to force each order, and pg_stat_activity proves
// who waits for whom, so every scenario is reproducible rather than timing-dependent.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createWorkflow, saveWorkflowDraft } from '../../server/utils/workflows'
import { type Session, startPostgres } from './postgres'

let pg: Awaited<ReturnType<typeof startPostgres>>
let A: Session // saving
let B: Session // saving, at the same time
let D: Session // changing someone's standing (as orbit_app)
let X: Session // controlling: holds row locks to force an order (superuser)
beforeAll(async () => {
  pg = await startPostgres()
  ;[A, B, D] = await Promise.all([pg.session('save'), pg.session('save too'), pg.session('demote')])
  X = await pg.session('control', { superuser: true })
})
afterAll(() => pg?.stop())

let k = 0
/** A fresh workspace (as superuser): owner O, steward S and member M, and a Workflow made by M. */
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email) VALUES (${name + k}, ${`${name}${k}@example.com`}) RETURNING id`)[0]!
  const [O, S, M] = [await user('owner'), await user('steward'), await user('member')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O.id}, ${O.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O.id}, ${w!.id}, 'admin'), (${S.id}, ${w!.id}, 'admin'), (${M.id}, ${w!.id}, 'member')`
    return w!.id
  })
  const made = await createWorkflow(db, M.id, ws, { name: 'Welcome a new employee' })
  if (!made.ok) throw new Error('not made')
  const id = made.workflow.id
  const draft = async () => (await db<{ revision: number; name: string; updated_by: string }[]>`SELECT revision, name, updated_by FROM orbit.workflow_drafts WHERE workflow_id = ${id}`)[0]!
  const save = (s: Session, who: { id: string }, name: string, basedOn = 1) =>
    saveWorkflowDraft(s.sql, who.id, ws, id, { basedOn, name, description: '', graph: { steps: [], connections: [] } })
  return { O, S, M, ws, id, draft, save }
}
/** X locks one Workflow's draft, in its own open transaction, until released. */
async function holdDraft(id: string) {
  await X.sql`BEGIN`
  await X.sql`SELECT 1 FROM orbit.workflow_drafts WHERE workflow_id = ${id} FOR UPDATE`
}
const release = () => X.sql`ROLLBACK`

afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting: no stuck or deadlocked sessions

describe('two saves of one draft at once', () => {
  it('from the same revision: one makes revision 2, the other waits its turn, then is refused as stale', async () => {
    const w = await world()
    await holdDraft(w.id) // both reach the draft and wait there

    const first = w.save(A, w.M, 'From the member')
    await pg.waitsFor(A, X)
    const second = w.save(B, w.O, 'From the owner')
    await pg.waitsFor(B, A) // queued for the draft behind the first (PostgreSQL's row-lock queue)
    await release()

    const results = await Promise.all([first, second])
    const won = results.filter((r) => r.ok)
    const lost = results.filter((r) => !r.ok)
    expect(won).toHaveLength(1)
    expect(lost).toEqual([{ ok: false, reason: 'stale', latest: 2, problems: [expect.stringContaining('was saved after you opened it')] }])
    // Exactly one revision was made, and it's entirely the winner's: nothing merged.
    const saved = await w.draft()
    expect(saved.revision).toBe(2)
    expect(saved.name).toBe(won[0]!.ok && won[0]!.workflow.draft.name)
  })

  it('in order: the second, started from the same revision, waits for the first and is refused', async () => {
    const w = await world()
    await holdDraft(w.id)
    const first = w.save(A, w.S, 'Steward’s')
    await pg.waitsFor(A, X)
    await release()
    expect((await first).ok).toBe(true)

    expect(await w.save(B, w.M, 'Member’s')).toMatchObject({ ok: false, reason: 'stale', latest: 2 })
    expect(await w.draft()).toMatchObject({ revision: 2, name: 'Steward’s', updated_by: w.S.id })
    // From the latest revision, it's saved.
    expect(await w.save(B, w.M, 'Member’s', 2)).toMatchObject({ ok: true, changed: true, workflow: { draft: { revision: 3 } } })
  })
})

describe('authority changing while a draft is saved', () => {
  it('saving first: a steward’s save holds their standing; the demotion waits until it’s committed', async () => {
    const w = await world()
    await holdDraft(w.id) // pauses the save at the draft, after it has locked the steward's standing

    const saving = w.save(A, w.S, 'Steward’s change')
    await pg.waitsFor(A, X)
    const demoting = D.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.S.id} AND workspace_id = ${w.ws}`.execute()
    await pg.waitsFor(D, A)
    await release()

    expect((await saving).ok).toBe(true)
    await demoting
    expect(await w.draft()).toMatchObject({ revision: 2, name: 'Steward’s change' })
    // Now a member, and not its maker: no longer theirs to change.
    expect(await w.save(B, w.S, 'Again', 2)).toEqual({ ok: false, reason: 'forbidden' })
  })

  it('demotion first: the save waits for it, then finds a member who didn’t make it, who may not', async () => {
    const w = await world()
    await D.sql`BEGIN`
    await D.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.S.id} AND workspace_id = ${w.ws}`

    const saving = w.save(A, w.S, 'Too late')
    await pg.waitsFor(A, D)
    await D.sql`COMMIT`

    expect(await saving).toEqual({ ok: false, reason: 'forbidden' })
    expect(await w.draft()).toMatchObject({ revision: 1, name: 'Welcome a new employee' })
  })

  it('its maker removed first: their save waits, then finds nothing (they no longer belong)', async () => {
    const w = await world()
    await X.sql`BEGIN`
    await X.sql`DELETE FROM orbit.memberships WHERE user_id = ${w.M.id} AND workspace_id = ${w.ws}`

    const saving = w.save(A, w.M, 'Gone')
    await pg.waitsFor(A, X)
    await X.sql`COMMIT`

    expect(await saving).toEqual({ ok: false, reason: 'not_found' })
    expect((await w.draft()).revision).toBe(1)
  })
})

describe('making Workflows at once', () => {
  it('with one name: two identities, each with its own draft at revision 1', async () => {
    const w = await world()
    const [a, b] = await Promise.all([
      createWorkflow(A.sql, w.O.id, w.ws, { name: 'Same' }),
      createWorkflow(B.sql, w.M.id, w.ws, { name: 'Same' }),
    ])
    if (!a.ok || !b.ok) throw new Error('not made')
    expect(a.workflow.id).not.toBe(b.workflow.id)
    const drafts = await pg.admin<{ revision: number }[]>`SELECT revision FROM orbit.workflow_drafts WHERE workflow_id IN (${a.workflow.id}, ${b.workflow.id})`
    expect(drafts.map((d) => d.revision)).toEqual([1, 1])
  })
})
