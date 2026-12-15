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
