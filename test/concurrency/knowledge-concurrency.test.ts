// Knowledge as truly concurrent PostgreSQL transactions (npm run test:concurrency; not part of npm test).
// Each save is Orbit's real domain function, in its own session as orbit_app; a controlling session
// ("X") holds the document's advisory lock to force both saves to wait at the same point, and
// pg_stat_activity proves who waits for whom, so each scenario is reproducible rather than timing-dependent.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createKnowledgeDocument, saveKnowledgeRevision } from '../../server/utils/knowledge'
import { type Session, startPostgres } from './postgres'

let pg: Awaited<ReturnType<typeof startPostgres>>
let A: Session // saving
let B: Session // saving, at the same time
let X: Session // controlling (superuser)
beforeAll(async () => {
  pg = await startPostgres()
  ;[A, B] = await Promise.all([pg.session('save'), pg.session('save too')])
  X = await pg.session('control', { superuser: true })
})
afterAll(() => pg?.stop())

let k = 0
/** A fresh workspace (as superuser): owner O and steward S, and a document written by S. */
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email) VALUES (${name + k}, ${`${name}${k}@example.com`}) RETURNING id`)[0]!
  const [O, S] = [await user('owner'), await user('steward')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O.id}, ${O.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O.id}, ${w!.id}, 'admin'), (${S.id}, ${w!.id}, 'admin')`
    return w!.id
  })
  const made = await createKnowledgeDocument(db, S.id, ws, { title: 'Principles', content: 'Be kind.' })
  if (!made.ok) throw new Error('not made')
  const id = made.document.id
  const revisions = async () => db<{ revision: number; content: string; created_by: string }[]>`
    SELECT revision, content, created_by FROM orbit.knowledge_revisions WHERE document_id = ${id} ORDER BY revision`
  const save = (s: Session, who: { id: string }, content: string, basedOn = 1) =>
    saveKnowledgeRevision(s.sql, who.id, ws, id, { basedOn, title: 'Principles', description: '', content })
  return { O, S, ws, id, revisions, save }
}
/** X takes the advisory lock saves of this document take turns on, in its own open transaction, until released. */
async function holdTurn(id: string) {
  await X.sql`BEGIN`
  await X.sql`SELECT pg_advisory_xact_lock(hashtext(${'orbit.knowledge-document:' + id}))`
}
const release = () => X.sql`ROLLBACK`

afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting: no stuck or deadlocked sessions

describe('two saves of one document at once', () => {
  it('from the same revision: one makes revision 2, the other waits its turn, then is refused as stale; nothing is merged or written over', async () => {
    const w = await world()
    await holdTurn(w.id)
    const first = w.save(A, w.S, 'Be kind, and say why.')
    await pg.waitsFor(A, X)
    const second = w.save(B, w.O, 'Be kind and clear.')
    await pg.waitsFor(B, X)
    await release()

    const results = await Promise.all([first, second])
    const won = results.filter((r) => r.ok)
    const lost = results.filter((r) => !r.ok)
    expect(won).toHaveLength(1)
    expect(lost).toEqual([{ ok: false, reason: 'stale', latest: 2, problems: [expect.stringContaining('revision 2')] }])
    const all = await w.revisions()
    expect(all.map((r) => r.revision)).toEqual([1, 2])
    expect(all[0]!.content).toBe('Be kind.') // revision 1, untouched
    expect(all[1]!.content).toBe(won[0]!.ok && won[0]!.document.current.content) // entirely the winner's
  })

  it('many at once from the same revision: exactly one revision is made; every other save is stale', async () => {
    const w = await world()
    const sessions = [A, B, await pg.session('third'), await pg.session('fourth')]
    const results = await Promise.all(sessions.map((s, i) => w.save(s, i % 2 ? w.O : w.S, `Version ${i}`)))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === 'stale')).toBe(true)
    expect((await w.revisions()).map((r) => r.revision)).toEqual([1, 2])
  })

  it('in turn: a save from the new current revision, after the first, makes revision 3', async () => {
    const w = await world()
    expect(await w.save(A, w.S, 'Second')).toMatchObject({ ok: true, changed: true })
    expect(await w.save(B, w.O, 'Third', 2)).toMatchObject({ ok: true, changed: true, document: { current: { revision: 3 } } })
    expect((await w.revisions()).map((r) => [r.revision, r.content])).toEqual([[1, 'Be kind.'], [2, 'Second'], [3, 'Third']])
  })
})
