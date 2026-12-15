// Test cases (Mission 9.3.2, migration 023): a Workflow's Test suite, persisted. Orbit's domain functions,
// run as orbit_app as the server runs them; and the database's own guarantees, tried directly (as
// orbit_app, and as the superuser where only a trigger stands in the way): a permanent identity, revisions
// in sequence, each changing something, none ever changed; one workspace; an exact Definition version; an
// expectation only Orbit's boundary could meet. Nothing here touches a Workflow's draft.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition, createDefinitionVersion } from '../server/utils/definitions'
import { createTestCase, getTestCase, listTestCases, saveTestCase } from '../server/utils/testCases'
import { createWorkflow, getWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import { acceptValue } from '../shared/features/acceptance'
import { type DefinitionVersion, type Field, type Resolve, checkPropertyNames } from '../shared/features/definitions'
import { EXAMPLE_TEXT_MAX } from '../shared/features/exampleData'
import { offerFor } from '../shared/features/testCases'
import { startTestDatabase } from './db'

let app: Awaited<ReturnType<typeof startTestDatabase>> // as orbit_app, as the server runs
let root: Awaited<ReturnType<typeof startTestDatabase>> // as the superuser
beforeAll(async () => { [app, root] = await Promise.all([startTestDatabase({ asApp: true }), startTestDatabase()]) })
afterAll(async () => { await Promise.all([app.close(), root.close()]) })
const sql = () => app.sql

let n = 0
async function person(name: string, db = sql()) {
  const email = `${name.toLowerCase()}${++n}@example.com`
  const account = await upsertAccount(db, `auth-${email}`, email)
  await setName(db, account.id, name)
  return { id: account.id }
}

const SUCCEEDS = { kind: 'succeeds' } as const
const MISSING_FIRST_NAME = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] } as const

/** A workspace with an owner, a steward, the Workflow's maker (a member), another member and an outsider; Person v1 and v2; a Workflow starting with Person v1. */
async function world(db = sql()) {
  const [owner, steward, maker, member, outsider] = [await person('Olive', db), await person('Sam', db), await person('Mia', db), await person('Oscar', db), await person('Stan', db)]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  const elsewhere = (await createWorkspace(db, outsider.id, `Elsewhere ${n}`)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${maker.id}, ${ws}, 'member'), (${member.id}, ${ws}, 'member')`
  const made = await createDefinition(db, owner.id, ws, 'Person', [{ name: 'firstName', type: 'string' }, { name: 'age', type: 'number', optional: true }])
  if (!made.ok) throw new Error(JSON.stringify(made))
  const person1 = { id: made.definition.id, version: 1 }
  const v2 = await createDefinitionVersion(db, owner.id, ws, person1.id, 1, [{ name: 'firstName', type: 'string' }, { name: 'lastName', type: 'string' }])
  if (!v2.ok) throw new Error(JSON.stringify(v2))
  const person2 = { id: person1.id, version: 2 }
  const theirs = await createDefinition(db, outsider.id, elsewhere, 'Their person', [{ name: 'name', type: 'string' }])
  if (!theirs.ok) throw new Error(JSON.stringify(theirs))
  const foreign = { id: theirs.definition.id, version: 1 }
  const wf = await createWorkflow(db, maker.id, ws, { name: 'Badges' })
  if (!wf.ok) throw new Error(JSON.stringify(wf))
  const workflow = wf.workflow.id
  const start = randomUUID()
  const startWith = async (definition: { id: string; version: number }, basedOn: number) => {
    const saved = await saveWorkflowDraft(db, maker.id, ws, workflow, { basedOn, name: 'Badges', description: '', graph: { steps: [{ id: start, kind: 'input', position: { x: 0, y: 0 }, definition }], connections: [] } })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    return saved.workflow.draft.revision
  }
  await startWith(person1, 1)
  const content = (over: Record<string, unknown> = {}) => ({ name: 'A newcomer without a first name', input: { definition: person1, value: { age: 31 } }, expectation: MISSING_FIRST_NAME, ...over })
  const write = async (who: { id: string } = maker, over: Record<string, unknown> = {}) => {
    const r = await createTestCase(db, who.id, ws, workflow, content(over))
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.testCase
  }
  const save = (who: { id: string }, id: string, over: Record<string, unknown> = {}, where = { ws, workflow }) =>
    saveTestCase(db, who.id, where.ws, where.workflow, id, { basedOn: 1, ...content(over) })
  return { ws, elsewhere, owner, steward, maker, member, outsider, person1, person2, foreign, workflow, startWith, content, write, save }
}
const revisions = async (testCaseId: string, db = sql()) =>
  db<{ revision: number; name: string; input_value: unknown; expectation: unknown; created_by: string }[]>`
    SELECT revision, name, input_value, expectation, created_by FROM orbit.test_case_revisions WHERE test_case_id = ${testCaseId} ORDER BY revision`

describe('Writing a Test case', () => {
  it('makes its identity and revision 1 together, as the writer’s; the Workflow’s draft is untouched', async () => {
    const w = await world()
    const before = (await getWorkflow(sql(), w.maker.id, w.ws, w.workflow))!
    const made = await w.write()
    expect(made).toMatchObject({
      workflowId: w.workflow,
      createdBy: { you: true, name: 'Mia' },
      current: { revision: 1, name: 'A newcomer without a first name', input: { definition: w.person1, value: { age: 31 } }, expectation: MISSING_FIRST_NAME, author: { you: true, name: 'Mia' } },
      mayEdit: true,
    })
    const after = (await getWorkflow(sql(), w.maker.id, w.ws, w.workflow))!
    expect(after.draft).toEqual(before.draft) // same revision, same composition, same time
    expect(await revisions(made.id)).toEqual([{ revision: 1, name: 'A newcomer without a first name', input_value: { age: 31 }, expectation: MISSING_FIRST_NAME, created_by: w.maker.id }])
  })

  it('keeps any Value exactly, deliberately invalid ones included: not an object, null, wrong kinds, unexpected properties', async () => {
    const w = await world()
    for (const value of [null, 'Ada', 42, [1, 'two'], { firstName: 7 }, { firstName: 'Ada', nickname: 'A' }, { firstName: '12' }, { age: '31' }, { nested: { deeper: [true, null] } }]) {
      const made = await w.write(w.maker, { input: { definition: w.person1, value } })
      expect((await getTestCase(sql(), w.member.id, w.ws, w.workflow, made.id))!.current.input.value).toEqual(value)
    }
  })

  it('is for whoever may change the Workflow: its maker, the owner and stewards; other members read; outsiders learn nothing', async () => {
    const w = await world()
    for (const who of [w.maker, w.owner, w.steward]) expect(await createTestCase(sql(), who.id, w.ws, w.workflow, w.content())).toMatchObject({ ok: true })
    expect(await createTestCase(sql(), w.member.id, w.ws, w.workflow, w.content())).toEqual({ ok: false, reason: 'forbidden' })
    expect(await createTestCase(sql(), w.outsider.id, w.ws, w.workflow, w.content())).toEqual({ ok: false, reason: 'not_found' })
    expect(await createTestCase(sql(), w.outsider.id, w.elsewhere, w.workflow, w.content())).toEqual({ ok: false, reason: 'not_found' }) // not their workspace's Workflow
    expect(await createTestCase(sql(), w.maker.id, w.ws, randomUUID(), w.content())).toEqual({ ok: false, reason: 'not_found' })
    const suite = (await listTestCases(sql(), w.member.id, w.ws, w.workflow))!
    expect(suite.testCases).toHaveLength(3)
    expect(suite.mayEdit).toBe(false)
    expect(suite.testCases[0]).toMatchObject({ name: 'A newcomer without a first name', revision: 1, definition: w.person1, expectation: MISSING_FIRST_NAME })
    expect(await listTestCases(sql(), w.outsider.id, w.ws, w.workflow)).toBeNull()
    expect(await getTestCase(sql(), w.outsider.id, w.ws, w.workflow, suite.testCases[0]!.id)).toBeNull()
    expect((await listTestCases(sql(), w.maker.id, w.ws, w.workflow))!.mayEdit).toBe(true)
  })

  it('pins its Input to one of this workspace’s exact Definition versions, never another workspace’s', async () => {
    const w = await world()
    expect(await createTestCase(sql(), w.maker.id, w.ws, w.workflow, w.content({ input: { definition: w.foreign, value: {} } })))
      .toEqual({ ok: false, reason: 'invalid_test_case', problems: ['That Definition version isn’t one of this workspace’s.'] })
    expect(await createTestCase(sql(), w.maker.id, w.ws, w.workflow, w.content({ input: { definition: { ...w.person1, version: 9 }, value: {} } })))
      .toMatchObject({ ok: false, reason: 'invalid_test_case' })
  })

  it('refuses what isn’t a name, an exact Input or an expectation Orbit can hold, saying why', async () => {
    const w = await world()
    const refused = async (over: Record<string, unknown>) => createTestCase(sql(), w.maker.id, w.ws, w.workflow, w.content(over))
    expect(await refused({ name: '  ' })).toMatchObject({ ok: false, reason: 'invalid_test_case', problems: [expect.stringContaining('Say what you’re testing')] })
    expect(await refused({ name: 'x'.repeat(65) })).toMatchObject({ reason: 'invalid_test_case' })
    expect(await refused({ input: { definition: w.person1 } })).toMatchObject({ reason: 'invalid_test_case' }) // no Value at all
    expect(await refused({ input: { definition: w.person1, value: { age: -0 } } })).toMatchObject({ reason: 'invalid_test_case', problems: ['age: -0 would be kept as 0.'] })
    expect(await refused({ input: { definition: w.person1, value: { firstName: `A${String.fromCharCode(0)}` } } })).toMatchObject({ reason: 'invalid_test_case' })
    for (const expectation of [undefined, null, {}, { kind: null }, { kind: 'passes' }, { kind: 'succeeds', extra: 1 }, { kind: 'refused' }, { kind: 'refused', reason: 'not_found' },
      { kind: 'refused', reason: 'invalid_value', issues: [] }, { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'format', path: ['email'] }] },
      { kind: 'refused', reason: 'too_large', limit: 'everything' }]) {
      expect(await refused({ expectation })).toMatchObject({ ok: false, reason: 'invalid_test_case' })
    }
  })
})

describe('Saving a revision', () => {
  it('makes the next revision from the current one; earlier revisions stay exactly as they were', async () => {
    const w = await world()
    const made = await w.write()
    const r2 = await w.save(w.owner, made.id, { name: 'No first name' })
    expect(r2).toMatchObject({ ok: true, changed: true, testCase: { current: { revision: 2, name: 'No first name', author: { you: true, name: 'Olive' } } } })
    const r3 = await w.save(w.steward, made.id, { basedOn: 2, name: 'No first name', expectation: SUCCEEDS })
    expect(r3).toMatchObject({ ok: true, changed: true, testCase: { current: { revision: 3, expectation: SUCCEEDS } } })
    expect((await revisions(made.id)).map((r) => [r.revision, r.name, r.created_by])).toEqual([
      [1, 'A newcomer without a first name', w.maker.id], [2, 'No first name', w.owner.id], [3, 'No first name', w.steward.id],
    ])
  })

  it('makes no revision for an unchanged save, whatever the spaces around its name or the order of its Value’s keys', async () => {
    const w = await world()
    const made = await w.write(w.maker, { input: { definition: w.person1, value: { firstName: 'Ada', age: 31 } } })
    const same = await w.save(w.maker, made.id, { name: '  A newcomer without a first name ', input: { definition: w.person1, value: { age: 31, firstName: 'Ada' } } })
    expect(same).toMatchObject({ ok: true, changed: false, testCase: { current: { revision: 1 } } })
    expect(await revisions(made.id)).toHaveLength(1)
  })

  it('refuses a stale save, keeping nothing of it and naming the latest; and a base that doesn’t exist', async () => {
    const w = await world()
    const made = await w.write()
    expect(await w.save(w.maker, made.id, { name: 'Mine' })).toMatchObject({ ok: true, changed: true })
    expect(await w.save(w.owner, made.id, { name: 'Theirs' })).toEqual({ ok: false, reason: 'stale', latest: 2, problems: [expect.stringContaining('Revision 2 of this Test case was saved')] })
    expect(await w.save(w.owner, made.id, { basedOn: 7, name: 'Theirs' })).toMatchObject({ ok: false, reason: 'invalid_base' })
    expect(await w.save(w.owner, made.id, { basedOn: 0 })).toMatchObject({ ok: false, reason: 'invalid_base' })
    expect((await revisions(made.id)).map((r) => r.name)).toEqual(['A newcomer without a first name', 'Mine'])
  })

  it('is for whoever may change the Workflow; a Test case is found only under its own Workflow and workspace', async () => {
    const w = await world()
    const made = await w.write()
    expect(await w.save(w.member, made.id, { name: 'Member’s' })).toEqual({ ok: false, reason: 'forbidden' })
    expect(await w.save(w.outsider, made.id, { name: 'Outsider’s' })).toEqual({ ok: false, reason: 'not_found' })
    const other = await createWorkflow(sql(), w.maker.id, w.ws, { name: 'Another' })
    if (!other.ok) throw new Error('not made')
    expect(await w.save(w.maker, made.id, { name: 'Elsewhere' }, { ws: w.ws, workflow: other.workflow.id })).toEqual({ ok: false, reason: 'not_found' })
    expect(await getTestCase(sql(), w.maker.id, w.ws, other.workflow.id, made.id)).toBeNull()
    expect(await w.save(w.maker, randomUUID(), {})).toEqual({ ok: false, reason: 'not_found' })
  })

  it('keeps its exact Input when the Workflow’s Input changes: never upgraded; changing it is an explicit save that keeps the Value as it is', async () => {
    const w = await world()
    const made = await w.write(w.maker, { input: { definition: w.person1, value: { firstName: 'Ada', age: 31 } } })
    await w.startWith(w.person2, 2)
    expect((await getTestCase(sql(), w.maker.id, w.ws, w.workflow, made.id))!.current.input).toEqual({ definition: w.person1, value: { firstName: 'Ada', age: 31 } })
    const moved = await w.save(w.maker, made.id, { input: { definition: w.person2, value: { firstName: 'Ada', age: 31 } } })
    expect(moved).toMatchObject({ ok: true, changed: true, testCase: { current: { revision: 2, input: { definition: w.person2, value: { firstName: 'Ada', age: 31 } } } } })
  })
})

describe('What the database holds, whatever writes', () => {
  /** A Test case written through Orbit in the superuser's database (for trying its triggers directly). */
  async function rooted() {
    const w = await world(root.sql)
    const made = await w.write(w.maker)
    return { ...w, id: made.id, db: root.sql }
  }
  const message = async (p: Promise<unknown>) => p.then(() => 'accepted', (e: Error) => e.message)

  it('refuses every change or deletion of an identity or a revision, even the superuser’s', async () => {
    const r = await rooted()
    expect(await message(r.db`UPDATE orbit.test_case_revisions SET name = 'Rewritten' WHERE test_case_id = ${r.id}`)).toMatch(/is saved: it can't be changed or deleted/)
    expect(await message(r.db`DELETE FROM orbit.test_case_revisions WHERE test_case_id = ${r.id}`)).toMatch(/is saved/)
    expect(await message(r.db`UPDATE orbit.test_cases SET workflow_id = workflow_id WHERE id = ${r.id}`)).toMatch(/is permanent/)
    expect(await message(r.db`DELETE FROM orbit.test_cases WHERE id = ${r.id}`)).toMatch(/is permanent/)
  })

  it('gives orbit_app no way to change, delete, or choose an id or a time', async () => {
    const w = await world()
    const made = await w.write()
    expect(await message(sql()`UPDATE orbit.test_case_revisions SET name = 'Rewritten' WHERE test_case_id = ${made.id}`)).toMatch(/permission denied/)
    expect(await message(sql()`DELETE FROM orbit.test_case_revisions WHERE test_case_id = ${made.id}`)).toMatch(/permission denied/)
    expect(await message(sql()`UPDATE orbit.test_cases SET created_by = created_by WHERE id = ${made.id}`)).toMatch(/permission denied/)
    expect(await message(sql()`DELETE FROM orbit.test_cases WHERE id = ${made.id}`)).toMatch(/permission denied/)
    expect(await message(sql()`INSERT INTO orbit.test_cases (id, workspace_id, workflow_id, created_by) VALUES (${randomUUID()}, ${w.ws}, ${w.workflow}, ${w.maker.id})`)).toMatch(/permission denied/)
    expect(await message(sql()`INSERT INTO orbit.test_case_revisions (test_case_id, workspace_id, revision, name, input_definition_id, input_definition_version, input_value, expectation, created_by, created_at)
      VALUES (${made.id}, ${w.ws}, 2, 'Back-dated', ${w.person1.id}, 1, '{}'::jsonb, '{"kind":"succeeds"}'::jsonb, ${w.maker.id}, now() - interval '1 year')`)).toMatch(/permission denied/)
  })

  it('makes an identity only with its first revision, and revisions only in sequence, each changing something', async () => {
    const r = await rooted()
    const insertRevision = (revision: number, name: string, id = r.id) => r.db`
      INSERT INTO orbit.test_case_revisions (test_case_id, workspace_id, revision, name, input_definition_id, input_definition_version, input_value, expectation, created_by)
      VALUES (${id}, ${r.ws}, ${revision}, ${name}, ${r.person1.id}, 1, '{"age": 31}'::jsonb, ${JSON.stringify(MISSING_FIRST_NAME)}::text::jsonb, ${r.maker.id})`
    expect(await message(r.db.begin((tx) => tx`INSERT INTO orbit.test_cases (workspace_id, workflow_id, created_by) VALUES (${r.ws}, ${r.workflow}, ${r.maker.id})`)))
      .toMatch(/was made without its first revision/)
    expect(await message(insertRevision(3, 'Skipping 2'))).toMatch(/the next revision is 2/)
    expect(await message(insertRevision(1, 'Again'))).toMatch(/the next revision is 2/)
    expect(await message(insertRevision(2, 'A newcomer without a first name'))).toMatch(/would change nothing/)
    expect(await message(insertRevision(2, 'Something new'))).toBe('accepted')
  })

  it('keeps everything in one workspace: no revision under another’s, no Test case for another’s Workflow, no Input pinned to another’s Definition', async () => {
    const r = await rooted()
    const theirs = await world(root.sql) // a second workspace in the same database
    const insertInto = (over: { ws?: string; definition?: { id: string; version: number } }) => r.db`
      INSERT INTO orbit.test_case_revisions (test_case_id, workspace_id, revision, name, input_definition_id, input_definition_version, input_value, expectation, created_by)
      VALUES (${r.id}, ${over.ws ?? r.ws}, 2, 'Moved', ${(over.definition ?? r.person1).id}, ${(over.definition ?? r.person1).version}, '{}'::jsonb, '{"kind":"succeeds"}'::jsonb, ${r.maker.id})`
    expect(await message(insertInto({ ws: theirs.ws }))).toMatch(/violates foreign key constraint/)
    expect(await message(insertInto({ definition: theirs.person1 }))).toMatch(/test_case_revisions_input_definition/)
    expect(await message(insertInto({ definition: { ...r.person1, version: 9 } }))).toMatch(/test_case_revisions_input_definition/)
    expect(await message(r.db`INSERT INTO orbit.test_cases (workspace_id, workflow_id, created_by) VALUES (${r.ws}, ${theirs.workflow}, ${r.maker.id})`)).toMatch(/test_cases_workflow/)
  })

  it('holds only an expectation Orbit’s boundary could meet: a missing or null kind, or any other shape, is refused', async () => {
    const sound = async (e: unknown) => (await root.sql<{ ok: boolean | null }[]>`SELECT orbit.test_case_expectation_is_sound(${JSON.stringify(e)}::text::jsonb) AS ok`)[0]!.ok
    const issue = (problem: unknown, path: unknown) => ({ problem, path })
    const refused = (issues: unknown) => ({ kind: 'refused', reason: 'invalid_value', issues })
    for (const good of [
      { kind: 'succeeds' },
      refused([issue('missing', ['firstName'])]),
      refused([issue('not_an_object', [])]),
      refused([issue('wrong_type', ['address', 'street']), issue('unexpected', ['nickname'])]),
      { kind: 'refused', reason: 'too_large', limit: 'text' },
      { kind: 'refused', reason: 'too_large', limit: 'properties' },
    ]) expect(await sound(good), JSON.stringify(good)).toBe(true)
    for (const bad of [
      null, 'succeeds', [], {}, { kind: null }, { kind: 1 }, { reason: 'invalid_value', issues: [issue('missing', ['a'])] }, { kind: 'passes' },
      { kind: 'succeeds', extra: true }, { kind: 'refused' }, { kind: 'refused', reason: null }, { kind: 'refused', reason: 'not_found' },
      { kind: 'refused', reason: 'too_large' }, { kind: 'refused', reason: 'too_large', limit: null }, { kind: 'refused', reason: 'too_large', limit: 'text', extra: 1 },
      refused([]), refused(null), refused('missing'), refused([null]), refused([issue('format', ['email'])]), refused([issue(null, ['a'])]),
      refused([issue('missing', [])]), refused([issue('not_an_object', ['a'])]), refused([issue('missing', [''])]), refused([issue('missing', [1])]),
      refused([issue('missing', Array.from({ length: 17 }, (_, i) => `p${i}`))]), refused([{ problem: 'missing', path: ['a'], extra: 1 }]),
      refused([issue('missing', ['a']), issue('missing', ['a'])]), refused(Array.from({ length: 51 }, (_, i) => issue('missing', [`p${i}`]))),
      { ...refused([issue('missing', ['a'])]), extra: 1 },
    ]) expect(await sound(bad), JSON.stringify(bad)).toBe(false)
    // And as a constraint: a revision with a null kind isn't kept.
    const r = await rooted()
    expect(await message(r.db`
      INSERT INTO orbit.test_case_revisions (test_case_id, workspace_id, revision, name, input_definition_id, input_definition_version, input_value, expectation, created_by)
      VALUES (${r.id}, ${r.ws}, 2, 'No kind', ${r.person1.id}, 1, '{}'::jsonb, '{"kind": null}'::jsonb, ${r.maker.id})`)).toMatch(/test_case_revisions_expectation/)
  })

  it('bounds a Value (a backstop above the server’s own bound) and a name', async () => {
    const r = await rooted()
    const insert = (name: string, valueJson: string) => r.db`
      INSERT INTO orbit.test_case_revisions (test_case_id, workspace_id, revision, name, input_definition_id, input_definition_version, input_value, expectation, created_by)
      VALUES (${r.id}, ${r.ws}, 2, ${name}, ${r.person1.id}, 1, ${valueJson}::text::jsonb, '{"kind":"succeeds"}'::jsonb, ${r.maker.id})`
    expect(await message(insert('Huge', JSON.stringify({ firstName: 'x'.repeat(530_000) })))).toMatch(/test_case_revisions_input_value/)
    expect(await message(insert(' padded ', '{}'))).toMatch(/test_case_revisions_name/)
    expect(await message(insert('x'.repeat(65), '{}'))).toMatch(/test_case_revisions_name/)
    expect(await message(insert('Two\nlines', '{}'))).toMatch(/test_case_revisions_name/)
  })
})

// The migration review's two edge cases, through the database: an unexpected property's name is the
// Value's own key, whatever it is, and every other name a Definition's property; a refusal for size is
// the same whatever the order of the Value's keys (which jsonb doesn't keep).
describe('Expectations as Orbit’s boundary reports reasons, through the database and back', () => {
  const ch = (c: number) => String.fromCodePoint(c)
  const sound = async (e: unknown) => (await root.sql<{ ok: boolean }[]>`SELECT orbit.test_case_expectation_is_sound(${JSON.stringify(e)}::text::jsonb) AS ok`)[0]!.ok
  const refused = (issues: unknown[]) => ({ kind: 'refused', reason: 'invalid_value', issues })
  const at = (problem: string, ...path: string[]) => ({ problem, path })
  /** Person v1 as the boundary meets it (as world() makes it). */
  const personOf = (w: { ws: string; person1: { id: string; version: number } }): Resolve => {
    const v: DefinitionVersion = { ...w.person1, name: 'Person', workspaceId: w.ws, fields: [{ name: 'firstName', type: 'string' }, { name: 'age', type: 'number', optional: true }] }
    return (ref) => (ref.id === v.id && ref.version === v.version ? v : null)
  }
  const offerOf = (met: ReturnType<typeof acceptValue>) => offerFor(met.ok ? null : met.rejection)

  it('keeps an unexpected property’s name exactly, whatever it is', async () => {
    const w = await world()
    const keys = ['', ' ', '   ', ' a ', `a${ch(10)}b`, ch(9), ch(0xa0), ch(0x200b), ch(0xfeff), 'x › y', ch(92), '🙂', 'k'.repeat(50_000)]
    const value = Object.fromEntries([['age', 31], ...keys.map((k, i) => [k, i])])
    const met = acceptValue(w.person1, value, personOf(w))
    const offer = offerOf(met)
    expect(offer?.kind).toBe('all')
    const expectation = (offer as { expectation: unknown }).expectation
    expect(expectation).toEqual(refused([at('missing', 'firstName'), ...[...keys].sort().map((k) => at('unexpected', k))]))
    expect(await sound(expectation)).toBe(true)
    const made = await w.write(w.maker, { input: { definition: w.person1, value }, expectation })
    const got = (await getTestCase(sql(), w.maker.id, w.ws, w.workflow, made.id))!
    expect(got.current.expectation).toEqual(expectation) // every name, character for character, in the same order
    expect((await revisions(made.id))[0]!.expectation).toEqual(expectation)
    expect(got.current.input.value).toEqual(value)
    // Given back in jsonb's order, not the writer's, the Value is refused for the same reasons, in the same order.
    expect(Object.keys(got.current.input.value as object)).not.toEqual(Object.keys(value))
    expect(acceptValue(w.person1, got.current.input.value, personOf(w))).toEqual(met)
  })

  it('keeps every other name to Definitions’ naming rule: refused by the server, and by the database', async () => {
    const w = await world()
    for (const bad of ['', ' ', ' a', `a${ch(0xa0)}`, `a${ch(0x3000)}`, `${ch(0xfeff)}a`, `${ch(10)}a`]) {
      for (const e of [refused([at('missing', bad)]), refused([at('wrong_type', bad)]), refused([at('unexpected', bad, 'x')])]) {
        expect(await createTestCase(sql(), w.maker.id, w.ws, w.workflow, w.content({ expectation: e })), JSON.stringify(e)).toMatchObject({ ok: false, reason: 'invalid_test_case' })
        expect(await sound(e), JSON.stringify(e)).toBe(false)
      }
      // The same name as the unexpected property itself: a key a Value can hold.
      expect(await sound(refused([at('unexpected', bad)])), JSON.stringify(bad)).toBe(true)
      expect(await sound(refused([at('unexpected', 'firstName', bad)])), JSON.stringify(bad)).toBe(true)
    }
  })

  it('agrees with Definitions’ naming rule, character by character', async () => {
    // Every control and Latin-1 character, and every space-like one elsewhere (whitespace or not, to JavaScript):
    // U+1680, U+180E, U+2000-U+2060, U+3000, U+FEFF; and a few ordinary ones beyond.
    const codes = [...Array.from({ length: 0x2ff }, (_, i) => i + 1), 0x1680, 0x180e, ...Array.from({ length: 0x61 }, (_, i) => 0x2000 + i), 0x3000, 0x3001, 0xfeff, 0xfffd, 0x1f642]
    const names = codes.flatMap((c) => [`${ch(c)}x`, `x${ch(c)}`, ch(c)])
    const rows = await root.sql<{ n: string; ok: boolean }[]>`
      SELECT n, orbit.test_case_expectation_is_sound(jsonb_build_object('kind', 'refused', 'reason', 'invalid_value',
        'issues', jsonb_build_array(jsonb_build_object('problem', 'missing', 'path', jsonb_build_array(n))))) AS ok
      FROM jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb) AS n`
    expect(rows).toHaveLength(names.length)
    const disagree = rows.filter((r) => r.ok !== (checkPropertyNames([r.n]).length === 0)).map((r) => JSON.stringify(r.n))
    expect(disagree).toEqual([])
    expect(rows.filter((r) => !r.ok).length).toBeGreaterThan(0)
  }, 30_000)

  it('bounds an expectation as a whole: the server says so, and the database holds a backstop above it', async () => {
    const w = await world()
    const large = refused(Array.from({ length: 50 }, (_, i) => at('unexpected', `k${i}${'x'.repeat(11_000)}`)))
    expect(await createTestCase(sql(), w.maker.id, w.ws, w.workflow, w.content({ expectation: large })))
      .toEqual({ ok: false, reason: 'invalid_test_case', problems: ['These reasons are larger than Orbit keeps for one expectation (512 KiB).'] })
    expect(await sound(large)).toBe(true) // within the backstop: 1 MiB of jsonb text
    expect(await sound(refused(Array.from({ length: 50 }, (_, i) => at('unexpected', `k${i}${'x'.repeat(22_000)}`))))).toBe(false)
  })

  it('keeps “Expect the first 50” as offered, and the Value given back offers the same', async () => {
    const w = await world()
    const value = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`u${70 - i}`, i])) // keys of two lengths, written high to low
    const offer = offerOf(acceptValue(w.person1, value, personOf(w)))
    expect(offer).toMatchObject({ kind: 'first', reasons: 71 })
    const expectation = (offer as { expectation: unknown }).expectation
    const made = await w.write(w.maker, { input: { definition: w.person1, value }, expectation })
    const got = (await getTestCase(sql(), w.maker.id, w.ws, w.workflow, made.id))!
    expect(got.current.expectation).toEqual(expectation)
    expect(offerOf(acceptValue(w.person1, got.current.input.value, personOf(w)))).toEqual(offer)
  })

  it('expects a refusal for size the Value meets the same way before and after the database, whatever its keys’ order', async () => {
    const w = await world()
    // Big's Values have 45 + 45 × 45 = 2070 values: more than Orbit takes. Names of two lengths, so jsonb reorders them.
    const names = (p: string) => Array.from({ length: 45 }, (_, i) => `${p}${i}`)
    const leafFields: Field[] = names('l').map((name) => ({ name, type: 'string' }))
    const leafMade = await createDefinition(sql(), w.owner.id, w.ws, 'Leaf', leafFields)
    if (!leafMade.ok) throw new Error(JSON.stringify(leafMade))
    const LEAF = { id: leafMade.definition.id, version: 1 }
    const bigFields: Field[] = names('r').map((name) => ({ name, type: 'reference', definition: LEAF }))
    const bigMade = await createDefinition(sql(), w.owner.id, w.ws, 'Big', bigFields)
    if (!bigMade.ok) throw new Error(JSON.stringify(bigMade))
    const BIG = { id: bigMade.definition.id, version: 1 }
    const versions: DefinitionVersion[] = [{ ...LEAF, name: 'Leaf', workspaceId: w.ws, fields: leafFields }, { ...BIG, name: 'Big', workspaceId: w.ws, fields: bigFields }]
    const resolve: Resolve = (ref) => versions.find((v) => v.id === ref.id && v.version === ref.version) ?? null
    // Written with its one long text first of all: a first-found judgement would have said "text" here, and "properties" for the same Value given back.
    const value = Object.fromEntries(names('r').reverse().map((r) => [r, Object.fromEntries(names('l').reverse().map((l) => [l, r === 'r44' && l === 'l44' ? 'x'.repeat(EXAMPLE_TEXT_MAX + 1) : 'x']))]))
    const tooMany = { ok: false, rejection: { reason: 'too_large', limit: 'properties' } }
    expect(acceptValue(BIG, value, resolve)).toEqual(tooMany)
    const expectation = { kind: 'refused', reason: 'too_large', limit: 'properties' }
    const made = await w.write(w.maker, { input: { definition: BIG, value }, expectation })
    const stored = (await getTestCase(sql(), w.maker.id, w.ws, w.workflow, made.id))!.current
    expect(stored.expectation).toEqual(expectation)
    expect(stored.input.value).toEqual(value)
    expect(Object.keys(stored.input.value as object)[0]).toBe('r0') // jsonb's order, not the writer's (r44 first)
    expect(acceptValue(BIG, stored.input.value, resolve)).toEqual(tooMany)
  })
})
