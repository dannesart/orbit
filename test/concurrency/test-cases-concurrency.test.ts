// Test cases as truly concurrent PostgreSQL transactions (npm run test:concurrency; not part of npm test).
// Each save is Orbit's real domain function, in its own session as orbit_app; a controlling session ("X")
// holds the Test case's advisory lock to force saves to wait at the same point, and pg_stat_activity proves
// who waits for whom, so each scenario is reproducible rather than timing-dependent.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { checkPropertyNames } from '../../shared/features/definitions'
import { createDefinition } from '../../server/utils/definitions'
import { TEST_CASE_LOCK, createTestCase, saveTestCase } from '../../server/utils/testCases'
import { createWorkflow } from '../../server/utils/workflows'
import { type Session, startPostgres } from './postgres'

let pg: Awaited<ReturnType<typeof startPostgres>>
let A: Session
let B: Session
let X: Session // controlling (superuser)
beforeAll(async () => {
  pg = await startPostgres()
  ;[A, B] = await Promise.all([pg.session('save'), pg.session('save too')])
  X = await pg.session('control', { superuser: true })
})
afterAll(() => pg?.stop())

let k = 0
/** A fresh workspace (as superuser): owner O, steward S and member M (the Workflow's maker); a Test case written by M. */
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email) VALUES (${name + k}, ${`${name}${k}@example.com`}) RETURNING id`)[0]!
  const [O, S, M] = [await user('owner'), await user('steward'), await user('maker')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O.id}, ${O.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O.id}, ${w!.id}, 'admin'), (${S.id}, ${w!.id}, 'admin'), (${M.id}, ${w!.id}, 'member')`
    return w!.id
  })
  const def = await createDefinition(db, O.id, ws, 'Person', [{ name: 'firstName', type: 'string' }])
  if (!def.ok) throw new Error('no Definition')
  const definition = { id: def.definition.id, version: 1 }
  const wf = await createWorkflow(db, M.id, ws, { name: 'Badges' })
  if (!wf.ok) throw new Error('no Workflow')
  const workflow = wf.workflow.id
  const made = await createTestCase(db, M.id, ws, workflow, { name: 'No first name', input: { definition, value: {} }, expectation: { kind: 'succeeds' } })
  if (!made.ok) throw new Error('not made')
  const id = made.testCase.id
  const revisions = async () => db<{ revision: number; name: string }[]>`SELECT revision, name FROM orbit.test_case_revisions WHERE test_case_id = ${id} ORDER BY revision`
  const save = (s: Session, who: { id: string }, name: string, basedOn = 1) =>
    saveTestCase(s.sql, who.id, ws, workflow, id, { basedOn, name, input: { definition, value: {} }, expectation: { kind: 'succeeds' } })
  return { O, S, M, ws, workflow, definition, id, revisions, save }
}
/** X takes the advisory lock saves of this Test case take turns on, in its own open transaction, until released. */
async function holdTurn(id: string) {
  await X.sql`BEGIN`
  await X.sql`SELECT pg_advisory_xact_lock(hashtext(${TEST_CASE_LOCK + id}))`
}
const release = () => X.sql`ROLLBACK`

afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting: no stuck or deadlocked sessions

describe('two saves of one Test case at once', () => {
  it('from the same revision: one makes revision 2, the other waits its turn, then is refused as stale; nothing is merged or written over', async () => {
    const w = await world()
    await holdTurn(w.id)
    const first = w.save(A, w.M, 'Without a first name')
    await pg.waitsFor(A, X)
    const second = w.save(B, w.O, 'Missing first name')
    await pg.waitsFor(B, X)
    await release()
    const results = await Promise.all([first, second])
    const won = results.filter((r) => r.ok)
    expect(won).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'stale', latest: 2, problems: [expect.stringContaining('Revision 2 of this Test case')] }])
    const all = await w.revisions()
    expect(all.map((r) => r.revision)).toEqual([1, 2])
    expect(all[0]!.name).toBe('No first name') // revision 1, untouched
    expect(all[1]!.name).toBe(won[0]!.ok && won[0]!.testCase.current.name) // entirely the winner's
  })

  it('many at once from the same revision: exactly one revision is made; every other save is stale', async () => {
    const w = await world()
    const sessions = [A, B, await pg.session('third'), await pg.session('fourth')]
    const results = await Promise.all(sessions.map((s, i) => w.save(s, i % 2 ? w.O : w.S, `Version ${i}`)))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === 'stale')).toBe(true)
    expect((await w.revisions()).map((r) => r.revision)).toEqual([1, 2])
  })

  it('an unchanged save while another saves: it waits its turn, then is stale (never an empty revision)', async () => {
    const w = await world()
    await holdTurn(w.id)
    const changing = w.save(A, w.M, 'Changed')
    await pg.waitsFor(A, X)
    const unchanged = w.save(B, w.S, 'No first name')
    await pg.waitsFor(B, X)
    await release()
    const [a, b] = await Promise.all([changing, unchanged])
    // Whichever went first: the change makes revision 2, and the other is either unchanged (first) or stale (second).
    expect([a, b].filter((r) => r.ok && r.changed)).toHaveLength(1)
    expect((await w.revisions()).map((r) => r.revision)).toEqual([1, 2])
  })
})

describe('authority while saving', () => {
  it('a maker demoted from the Workflow’s authority mid-save: the save waits on their standing, then follows what’s true at commit', async () => {
    const w = await world()
    // M made the Workflow, so may edit while a member. Removing M while their save waits: it finds them gone.
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.memberships WHERE user_id = ${w.M.id} AND workspace_id = ${w.ws} FOR UPDATE`
    const saving = w.save(A, w.M, 'While leaving')
    await pg.waitsFor(A, X)
    await X.sql`DELETE FROM orbit.memberships WHERE user_id = ${w.M.id} AND workspace_id = ${w.ws}`
    await X.sql`COMMIT`
    expect(await saving).toEqual({ ok: false, reason: 'not_found' })
    expect((await w.revisions()).map((r) => r.revision)).toEqual([1])
  })
})

// Not concurrency: migration 023's expectation check on PostgreSQL itself (as deployed, not PGlite) holds
// the same naming rule as Definitions, character by character (test-cases.test.ts says more).
describe('The expectation check on PostgreSQL itself', () => {
  it('agrees with Definitions’ naming rule for a Definition’s property, and takes any key as an unexpected property’s own', async () => {
    const ch = (c: number) => String.fromCodePoint(c)
    const codes = [...Array.from({ length: 0x2ff }, (_, i) => i + 1), 0x1680, 0x180e, ...Array.from({ length: 0x61 }, (_, i) => 0x2000 + i), 0x3000, 0x3001, 0xfeff, 0xfffd, 0x1f642]
    // Every one this database can hold: all of them in UTF8 (as Orbit's database is); here, maybe fewer.
    const encoding = (await pg.admin<{ encoding: string }[]>`SELECT pg_encoding_to_char(encoding) AS encoding FROM pg_database WHERE datname = current_database()`)[0]!.encoding
    const held = encoding === 'UTF8' ? codes : codes.filter((c) => c < 0x80 || c === 0xa0)
    const names = ['', ...held.flatMap((c) => [`${ch(c)}x`, `x${ch(c)}`, ch(c)])]
    const rows = await pg.admin<{ n: string; definition: boolean; own: boolean }[]>`
      SELECT n,
        orbit.test_case_expectation_is_sound(jsonb_build_object('kind', 'refused', 'reason', 'invalid_value',
          'issues', jsonb_build_array(jsonb_build_object('problem', 'missing', 'path', jsonb_build_array(n))))) AS definition,
        orbit.test_case_expectation_is_sound(jsonb_build_object('kind', 'refused', 'reason', 'invalid_value',
          'issues', jsonb_build_array(jsonb_build_object('problem', 'unexpected', 'path', jsonb_build_array(n))))) AS own
      FROM jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb) AS n`
    expect(rows).toHaveLength(names.length)
    expect(rows.filter((r) => r.definition !== (checkPropertyNames([r.n]).length === 0)).map((r) => JSON.stringify(r.n))).toEqual([])
    expect(rows.filter((r) => !r.definition).length).toBeGreaterThan(0)
    expect(rows.every((r) => r.own)).toBe(true)
  }, 30_000)
})
