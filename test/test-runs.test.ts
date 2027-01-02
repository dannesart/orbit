// Test runs (Mission 9.3.3, migration 024): a Workflow challenged by its Test cases through the real
// execution boundary, recorded whole. Orbit's domain functions, run as orbit_app as the server runs them;
// and the database's own guarantees, tried directly (as orbit_app, and as the superuser where only a
// trigger stands in the way): runs and results never change; one workspace and one Workflow; exactly the
// results a run set out to have, in its own transaction; verdicts true to the expectation and the
// observation; linked Executions made by the run, of what it challenged; no Execution from a Test case
// without its result. Nothing here keeps a Value.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition, createDefinitionVersion } from '../server/utils/definitions'
import { listExecutions, startExecution } from '../server/utils/executions'
import { applyMapping, saveMappingDraft } from '../server/utils/mappings'
import { createTestCase, saveTestCase } from '../server/utils/testCases'
import { TEST_RUN_MAX, getTestRun, runTests, testCaseResults, testStatus } from '../server/utils/testRuns'
import { createWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import { EXAMPLE_TEXT_MAX } from '../shared/features/exampleData'
import type { MappingProperty } from '../shared/features/mappings'
import type { Issue } from '../shared/features/definitions'
import type { Expectation } from '../shared/features/testCases'
import { OBSERVED_ISSUES_BYTES, type Seen, judge } from '../shared/features/testResults'
import { utf8Bytes } from '../shared/features/exactJson'
import { standInForSaveHistory } from './before-save-history'
import { startTestDatabase } from './db'

let app: Awaited<ReturnType<typeof startTestDatabase>> // as orbit_app, as the server runs
let root: Awaited<ReturnType<typeof startTestDatabase>> // as the superuser
beforeAll(async () => { [app, root] = await Promise.all([startTestDatabase({ asApp: true }), startTestDatabase()]) }, 60_000)
afterAll(async () => { await Promise.all([app.close(), root.close()]) })
const sql = () => app.sql

let n = 0
async function person(name: string, db = sql()) {
  const email = `${name.toLowerCase()}${++n}@example.com`
  const account = await upsertAccount(db, `auth-${email}`, email)
  await setName(db, account.id, name)
  return { id: account.id }
}
const prop = (name: string) => ({ kind: 'property', name })
const call = (fn: string, ...args: unknown[]) => ({ kind: 'call', fn, args })
const P = (name: string, source: unknown): MappingProperty => ({ name, source: source as MappingProperty['source'] })
const INITIALS = P('initials', call('join', { kind: 'list', items: [call('firstCharacter', prop('firstName')), call('firstCharacter', prop('lastName'))] }, { kind: 'literal', value: '' }))

const SUCCEEDS: Expectation = { kind: 'succeeds' }
const MISSING_FIRST_NAME: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] }
const TOO_MUCH_TEXT: Expectation = { kind: 'refused', reason: 'too_large', limit: 'text' }
// Values only a Test case revision holds: none of these words may appear in any record of a run.
const ADA = { firstName: 'Ada', lastName: 'Lovelace', age: 36 }
const NAMELESS = { lastName: 'Hopper', age: 85 }
const LONG = { firstName: 'Q'.repeat(EXAMPLE_TEXT_MAX + 1), lastName: 'Quixote' }
const SECRETS = ['Lovelace', 'Hopper', 'Quixote', 'QQQQQQQQ', 'Grace']

/**
 * A workspace (owner, the Workflow's maker, another member, an outsider) with Person v1 (and v2) and
 * Badge, and a saved Workflow: Input (Person v1) → Transform (INITIALS applied) → Console.
 */
async function world(db = sql()) {
  const [owner, maker, member, outsider] = [await person('Olive', db), await person('Mia', db), await person('Oscar', db), await person('Stan', db)]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  await createWorkspace(db, outsider.id, `Elsewhere ${n}`)
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${maker.id}, ${ws}, 'member'), (${member.id}, ${ws}, 'member')`
  const define = async (name: string, fields: unknown) => {
    const r = await createDefinition(db, owner.id, ws, name, fields)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return { id: r.definition.id, version: 1 }
  }
  const person1 = await define('Person', [{ name: 'firstName', type: 'string' }, { name: 'lastName', type: 'string' }, { name: 'age', type: 'number', optional: true }])
  const badge1 = await define('Badge', [{ name: 'initials', type: 'string' }])
  const v2 = await createDefinitionVersion(db, owner.id, ws, person1.id, 1, [{ name: 'firstName', type: 'string' }])
  if (!v2.ok) throw new Error(JSON.stringify(v2))
  const person2 = { id: person1.id, version: 2 }
  const made = await createWorkflow(db, maker.id, ws, { name: 'Badges' })
  if (!made.ok) throw new Error(JSON.stringify(made))
  const workflow = made.workflow.id
  const [start, transform, consoleStep] = [randomUUID(), randomUUID(), randomUUID()]
  const graph = (over: { definition?: unknown; x?: number; connected?: boolean } = {}) => ({
    steps: [
      { id: start, kind: 'input', position: { x: over.x ?? 0, y: 0 }, definition: over.definition ?? person1 },
      { id: transform, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 200, y: 0 } },
      { id: consoleStep, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 400, y: 0 } },
    ],
    connections: over.connected === false ? [] : [{ source: start, target: transform }, { source: transform, target: consoleStep }],
  })
  let revision = 1
  const saveWorkflow = async (g: unknown, name = 'Badges') => {
    const saved = await saveWorkflowDraft(db, maker.id, ws, workflow, { basedOn: revision, name, description: '', graph: g })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    revision = saved.workflow.draft.revision
  }
  await saveWorkflow(graph())
  let mappingRevision: number | null = null
  const applyProperties = async (properties: MappingProperty[]) => {
    const saved = await saveMappingDraft(db, maker.id, ws, workflow, transform, { basedOn: mappingRevision, input: person1, output: badge1, properties, aside: [] })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    mappingRevision = saved.configuration.draft!.revision
    const applied = await applyMapping(db, maker.id, ws, workflow, transform, { basedOn: mappingRevision })
    if (!applied.ok) throw new Error(JSON.stringify(applied))
  }
  await applyProperties([INITIALS])
  const write = async (name: string, value: unknown, expectation: Expectation, definition = person1) => {
    const r = await createTestCase(db, maker.id, ws, workflow, { name, input: { definition, value }, expectation })
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.testCase.id
  }
  const run = (who: { id: string } = member, only?: string, wf = workflow) => runTests(db, who.id, ws, wf, only)
  const counts = async () => {
    const [c] = await db<{ runs: number; results: number; executions: number }[]>`
      SELECT (SELECT count(*)::int FROM orbit.test_runs WHERE workspace_id = ${ws}) AS runs,
        (SELECT count(*)::int FROM orbit.test_results WHERE workspace_id = ${ws}) AS results,
        (SELECT count(*)::int FROM orbit.executions WHERE workspace_id = ${ws}) AS executions`
    return c!
  }
  return { db, ws, owner, maker, member, outsider, person1, person2, badge1, workflow, start, transform, graph, saveWorkflow, applyProperties, write, run, counts, latest: async () => (await db<{ revision: number }[]>`SELECT revision FROM orbit.workflow_drafts WHERE workflow_id = ${workflow}`)[0]!.revision }
}

/** The suite most tests challenge: one of each kind of outcome. */
async function suite(w: Awaited<ReturnType<typeof world>>) {
  return {
    ada: await w.write('Ada gets her badge', ADA, SUCCEEDS), // passed: a genuine Execution
    nameless: await w.write('A newcomer without a first name', NAMELESS, MISSING_FIRST_NAME), // passed: refused, no Execution
    adaRefused: await w.write('Ada is turned away', ADA, MISSING_FIRST_NAME), // failed: accepted where a refusal was expected
    namelessSucceeds: await w.write('A newcomer gets a badge', NAMELESS, SUCCEEDS), // failed: refused where success was expected
    long: await w.write('A very long name', LONG, TOO_MUCH_TEXT), // passed: refused for its size
    v2: await w.write('Written for Person v2', { firstName: 'Grace' }, SUCCEEDS, w.person2), // not run: written for another version
  }
}

describe('Running a Workflow’s Test suite', () => {
  it('challenges every Test case through the real boundary: refused Inputs make no Execution, accepted ones run as genuine Executions linked to their results', async () => {
    const w = await world()
    const c = await suite(w)
    const before = await w.counts()
    const r = await w.run()
    if (!r.ok) throw new Error(JSON.stringify(r))
    const run = r.run
    expect(run.scope).toBe('suite')
    expect(run.intended).toBe(6)
    expect(run.workflow).toEqual({ revision: await w.latest(), name: 'Badges' })
    expect(run.results.map((x) => [x.testCase.id, x.testCase.revision, x.verdict, x.observed.kind])).toEqual([
      [c.ada, 1, 'passed', 'executed'],
      [c.nameless, 1, 'passed', 'refused'],
      [c.adaRefused, 1, 'failed', 'executed'],
      [c.namelessSucceeds, 1, 'failed', 'refused'],
      [c.long, 1, 'passed', 'refused'],
      [c.v2, 1, 'not_run', 'input_mismatch'],
    ])
    expect(run.counts).toEqual({ passed: 3, failed: 2, notRun: 1 })
    expect(run.outcome).toBe('failed')
    // Exactly two genuine Executions: the two accepted Inputs. A refusal is never an Execution.
    const after = await w.counts()
    expect(after.executions - before.executions).toBe(2)
    expect(after.runs - before.runs).toBe(1)
    expect(after.results - before.results).toBe(6)
    const linked = run.results.filter((x) => x.executionId).map((x) => x.executionId!)
    expect(linked).toHaveLength(2)
    for (const id of linked) {
      const [e] = await w.db<{ workflowRevision: number; composition: unknown; outcome: string; startedBy: string }[]>`
        SELECT workflow_revision AS "workflowRevision", composition, outcome, started_by AS "startedBy" FROM orbit.executions WHERE id = ${id}`
      expect(e!.workflowRevision).toBe(run.workflow.revision)
      expect(e!.composition).toEqual(run.composition) // exactly what the run challenged
      expect(e!.outcome).toBe('succeeded')
      expect(e!.startedBy).toBe(w.member.id)
    }
    expect(run.composition.find((s) => s.kind === 'input')!.source).toBe('test_case')
    // Listed with the Workflow's Executions as given by a Test case: how they started, never the Value.
    const listed = await listExecutions(w.db, w.member.id, w.ws, w.workflow)
    for (const id of linked) expect(listed!.executions.find((e) => e.id === id)?.inputSource).toBe('test_case')
    // What each result says about the reasons.
    const nameless = run.results[1]!
    expect(nameless.observed).toEqual({ kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'], expected: 'string' }], total: 1 })
    expect(nameless.met).toEqual([true])
    expect(nameless.testCase.expectation).toEqual({ kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }], total: 1 })
    expect(run.results[2]!.met).toEqual([false])
    expect(run.results[4]!.observed).toEqual({ kind: 'refused', reason: 'too_large', limit: 'text' })
    expect(run.results[5]!.observed).toEqual({ kind: 'input_mismatch', expected: w.person1, actual: w.person2 })
    // And it reads back exactly as recorded.
    expect(await getTestRun(w.db, w.member.id, w.ws, w.workflow, run.id)).toEqual(run)
  })

  it('keeps no Value anywhere: not in the run, its results, or the Executions it made', async () => {
    const w = await world()
    await suite(w)
    const r = await w.run()
    if (!r.ok) throw new Error('no run')
    const stored = JSON.stringify(await w.db`SELECT * FROM orbit.test_runs WHERE workspace_id = ${w.ws}`)
      + JSON.stringify(await w.db`SELECT * FROM orbit.test_results WHERE workspace_id = ${w.ws}`)
      + JSON.stringify(await w.db`SELECT * FROM orbit.executions WHERE workspace_id = ${w.ws}`)
    for (const secret of SECRETS) expect(stored).not.toContain(secret)
    expect(JSON.stringify(r.run)).not.toContain('Lovelace')
  })

  it('runs one Test case as a run of its own, with exactly one result', async () => {
    const w = await world()
    const c = await suite(w)
    const r = await w.run(w.member, c.nameless)
    if (!r.ok) throw new Error(JSON.stringify(r))
    expect(r.run.scope).toBe('case')
    expect(r.run.intended).toBe(1)
    expect(r.run.results.map((x) => [x.testCase.id, x.verdict])).toEqual([[c.nameless, 'passed']])
    expect(r.run.outcome).toBe('passed')
  })

  it('records nothing when there’s nothing to challenge: a Workflow with nothing to run, an empty suite, a suite larger than one run takes', async () => {
    const w = await world()
    expect(await w.run()).toEqual({ ok: false, reason: 'empty_suite' })
    await w.write('Ada gets her badge', ADA, SUCCEEDS)
    await w.saveWorkflow(w.graph({ connected: false }))
    const notRunnable = await w.run()
    expect(notRunnable.ok === false && notRunnable.reason).toBe('not_runnable')
    expect(await w.counts()).toEqual({ runs: 0, results: 0, executions: 0 })
    await w.saveWorkflow(w.graph())
    for (let i = 1; i < TEST_RUN_MAX + 1; i++) await w.write(`Case ${i}`, ADA, SUCCEEDS)
    expect(await w.run()).toEqual({ ok: false, reason: 'too_many', testCases: TEST_RUN_MAX + 1, limit: TEST_RUN_MAX })
    expect(await w.counts()).toEqual({ runs: 0, results: 0, executions: 0 })
  }, 60_000)

  it('is for every member of the Workflow’s workspace; outsiders, other Workflows’ Test cases and unknown ids learn nothing', async () => {
    const w = await world()
    const c = await suite(w)
    const other = await world()
    const theirs = await other.write('Theirs', ADA, SUCCEEDS)
    for (const who of [w.owner, w.maker, w.member]) expect((await w.run(who, c.ada)).ok).toBe(true)
    expect(await w.run(w.outsider)).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.run(w.member, theirs)).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.run(w.member, randomUUID())).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.run(w.member, undefined, other.workflow)).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.run(w.member, 'nope')).toEqual({ ok: false, reason: 'not_found' })
    const r = await w.run(w.member, c.ada)
    if (!r.ok) throw new Error('no run')
    expect(await getTestRun(w.db, w.outsider.id, w.ws, w.workflow, r.run.id)).toBeNull()
    expect(await getTestRun(other.db, other.member.id, other.ws, other.workflow, r.run.id)).toBeNull()
    expect(await testStatus(w.db, w.outsider.id, w.ws, w.workflow)).toBeNull()
    expect(await testCaseResults(w.db, w.outsider.id, w.ws, w.workflow, c.ada)).toBeNull()
  })

  it('says a Workflow whose run stops fails an expected success, and still passes an expected refusal it never reached', async () => {
    const w = await world()
    // A Workflow whose Transform has no Mapping applied: a run that's accepted stops there.
    const fresh = await createWorkflow(w.db, w.maker.id, w.ws, { name: 'Unfinished' })
    if (!fresh.ok) throw new Error('no workflow')
    const [s, t] = [randomUUID(), randomUUID()]
    const saved = await saveWorkflowDraft(w.db, w.maker.id, w.ws, fresh.workflow.id, { basedOn: 1, name: 'Unfinished', description: '', graph: {
      steps: [{ id: s, kind: 'input', position: { x: 0, y: 0 }, definition: w.person1 }, { id: t, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 200, y: 0 } }],
      connections: [{ source: s, target: t }],
    } })
    if (!saved.ok) throw new Error('not saved')
    const write = async (name: string, value: unknown, expectation: Expectation) => {
      const r = await createTestCase(w.db, w.maker.id, w.ws, fresh.workflow.id, { name, input: { definition: w.person1, value }, expectation })
      if (!r.ok) throw new Error(JSON.stringify(r))
    }
    await write('Ada gets her badge', ADA, SUCCEEDS)
    await write('A newcomer without a first name', NAMELESS, MISSING_FIRST_NAME)
    const r = await runTests(w.db, w.member.id, w.ws, fresh.workflow.id)
    if (!r.ok) throw new Error(JSON.stringify(r))
    expect(r.run.results.map((x) => [x.verdict, x.observed])).toEqual([
      ['failed', { kind: 'executed', outcome: 'failed' }],
      ['passed', { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'], expected: 'string' }], total: 1 }],
    ])
  })
})

describe('Results stay as recorded, and say whether they’re still current', () => {
  it('keeps every earlier result exactly when the Workflow or a Test case changes, and judges currentness by what runs, never by how it’s drawn', async () => {
    const w = await world()
    const c = await suite(w)
    const first = await w.run()
    if (!first.ok) throw new Error('no run')
    const recorded = await getTestRun(w.db, w.member.id, w.ws, w.workflow, first.run.id)
    const status = async () => (await testStatus(w.db, w.member.id, w.ws, w.workflow))!
    let s = await status()
    expect(s.now).toEqual({ runnable: true, revision: await w.latest() })
    expect(s.testCases.every((t) => t.latest?.runId === first.run.id && t.latest.current.testCase && t.latest.current.composition)).toBe(true)
    expect(s.suite).toEqual({ runId: first.run.id, startedAt: first.run.startedAt, outcome: 'failed', intended: 6, counts: first.run.counts, covers: { composition: true, missing: [], changed: [], whole: true } })
    expect(s.suite!.counts).toEqual({ passed: 3, failed: 2, notRun: 1 }) // how its results came out, as the run itself says

    // Moving a step and renaming the Workflow make a new draft revision, and change nothing that runs.
    await w.saveWorkflow(w.graph({ x: 120 }), 'Badges for everyone')
    s = await status()
    expect(s.now).toEqual({ runnable: true, revision: await w.latest() })
    expect(s.testCases.every((t) => t.latest!.current.composition && t.latest!.workflowRevision === first.run.workflow.revision)).toBe(true)
    expect(s.suite!.covers.whole).toBe(true)

    // A Test case changed since: that one isn't current, and the suite run no longer covers the suite.
    const saved = await saveTestCase(w.db, w.maker.id, w.ws, w.workflow, c.nameless, { basedOn: 1, name: 'A newcomer without a first name', input: { definition: w.person1, value: { lastName: 'Hopper' } }, expectation: MISSING_FIRST_NAME })
    if (!saved.ok) throw new Error('not saved')
    // And one made since: it has never run.
    const added = await w.write('A newcomer with only a first name', { firstName: 'Kay' }, MISSING_FIRST_NAME)
    s = await status()
    const of = (id: string) => s.testCases.find((t) => t.id === id)!
    expect(of(c.nameless).latest!.current).toEqual({ testCase: false, composition: true })
    expect(of(c.nameless).revision).toBe(2)
    expect(of(c.ada).latest!.current).toEqual({ testCase: true, composition: true })
    expect(of(added).latest).toBeNull()
    expect(s.suite!.covers).toEqual({ composition: true, missing: [added], changed: [c.nameless], whole: false })

    // A new Mapping version applied: what runs has changed, for every result and the suite run.
    await w.applyProperties([P('initials', call('join', { kind: 'list', items: [call('firstCharacter', prop('lastName')), call('firstCharacter', prop('firstName'))] }, { kind: 'literal', value: '' }))])
    s = await status()
    expect(s.testCases.filter((t) => t.latest).every((t) => !t.latest!.current.composition)).toBe(true)
    expect(s.suite!.covers.composition).toBe(false)

    // The earlier run is exactly as it was recorded.
    expect(await getTestRun(w.db, w.member.id, w.ws, w.workflow, first.run.id)).toEqual(recorded)

    // A new run covers the suite as it is now; each Test case's history keeps both, newest first.
    const second = await w.run(w.owner)
    if (!second.ok) throw new Error('no run')
    s = await status()
    expect(s.suite!.runId).toBe(second.run.id)
    expect(s.suite!.covers.whole).toBe(true)
    const history = (await testCaseResults(w.db, w.member.id, w.ws, w.workflow, c.nameless))!.results
    expect(history.map((h) => [h.runId, h.testCase.revision, h.current])).toEqual([
      [second.run.id, 2, { testCase: true, composition: true }],
      [first.run.id, 1, { testCase: false, composition: false }],
    ])
    expect(history[1]!.workflowRevision).toBe(first.run.workflow.revision)
  })

  it('keeps a Test case written for an earlier Input as it was: it can’t run against the new Input, and its earlier result stays', async () => {
    const w = await world()
    const ada = await w.write('Ada gets her badge', ADA, SUCCEEDS)
    const first = await w.run()
    if (!first.ok) throw new Error('no run')
    await w.saveWorkflow(w.graph({ definition: w.person2 }))
    const second = await w.run()
    if (!second.ok) throw new Error('no run')
    expect(second.run.results.map((x) => [x.testCase.id, x.verdict, x.observed])).toEqual([[ada, 'not_run', { kind: 'input_mismatch', expected: w.person2, actual: w.person1 }]])
    expect(second.run.outcome).toBe('incomplete')
    expect((await getTestRun(w.db, w.member.id, w.ws, w.workflow, first.run.id))!.results[0]!.verdict).toBe('passed')
  })
})

describe('What the database holds, whatever code writes', () => {
  const message = async (p: Promise<unknown>) => p.then(() => 'accepted', (e: Error) => e.message)

  /** A real run recorded through Orbit in the superuser's database, with what it holds. */
  async function rooted() {
    const w = await world(root.sql)
    const c = await suite(w)
    const r = await w.run(w.member)
    if (!r.ok) throw new Error('no run')
    return { ...w, c, run: r.run }
  }

  it('never changes or deletes a run or a result, whoever asks; orbit_app can’t choose an identity or a time', async () => {
    const r = await rooted()
    expect(await message(r.db`UPDATE orbit.test_runs SET intended = intended WHERE id = ${r.run.id}`)).toMatch(/is recorded: it can't be changed or deleted/)
    expect(await message(r.db`DELETE FROM orbit.test_runs WHERE id = ${r.run.id}`)).toMatch(/is recorded/)
    expect(await message(r.db`UPDATE orbit.test_results SET verdict = 'passed' WHERE test_run_id = ${r.run.id}`)).toMatch(/is recorded: it can't be changed or deleted/)
    expect(await message(r.db`DELETE FROM orbit.test_results WHERE test_run_id = ${r.run.id}`)).toMatch(/is recorded/)
    const w = await world()
    await w.write('Ada gets her badge', ADA, SUCCEEDS)
    const made = await w.run()
    if (!made.ok) throw new Error('no run')
    for (const attempt of [
      sql()`UPDATE orbit.test_runs SET intended = intended WHERE id = ${made.run.id}`,
      sql()`DELETE FROM orbit.test_runs WHERE id = ${made.run.id}`,
      sql()`UPDATE orbit.test_results SET verdict = verdict WHERE test_run_id = ${made.run.id}`,
      sql()`DELETE FROM orbit.test_results WHERE test_run_id = ${made.run.id}`,
      sql()`INSERT INTO orbit.test_runs (id, workspace_id, workflow_id, scope, workflow_revision, workflow_name, composition, intended, started_by)
        VALUES (${randomUUID()}, ${w.ws}, ${w.workflow}, 'case', 1, 'x', ${sql().json(made.run.composition as never)}, 1, ${w.member.id})`,
      sql()`INSERT INTO orbit.test_runs (workspace_id, workflow_id, scope, workflow_revision, workflow_name, composition, intended, started_by, started_at)
        VALUES (${w.ws}, ${w.workflow}, 'case', 1, 'x', ${sql().json(made.run.composition as never)}, 1, ${w.member.id}, now() - interval '1 year')`,
    ]) expect(await message(attempt)).toMatch(/permission denied/)
  })

  /**
   * Tries to record, in one transaction as the superuser, a run of `r`'s Workflow (its real composition
   * unless changed) and the results `results` gives, as SQL against that run's id; the error, or 'accepted'.
   */
  async function record(r: Awaited<ReturnType<typeof rooted>>, results: (run: string, tx: typeof root.sql) => Promise<unknown>, over: { scope?: string; intended?: number; composition?: unknown } = {}) {
    return message(r.db.begin(async (tx) => {
      const [run] = await tx<{ id: string }[]>`
        INSERT INTO orbit.test_runs (workspace_id, workflow_id, scope, workflow_revision, workflow_name, composition, intended, started_by)
        VALUES (${r.ws}, ${r.workflow}, ${over.scope ?? 'suite'}, ${r.run.workflow.revision}, 'Badges', ${tx.json((over.composition ?? r.run.composition) as never)}, ${over.intended ?? 1}, ${r.member.id})
        RETURNING id`
      await results(run!.id, tx as unknown as typeof root.sql)
    }))
  }
  const result = (tx: typeof root.sql, run: string, r: Awaited<ReturnType<typeof rooted>>, v: { position?: number; testCase: string; revision?: number; verdict: string; observed: unknown; met?: unknown; execution?: string | null }) => tx`
    INSERT INTO orbit.test_results (test_run_id, workspace_id, workflow_id, position, test_case_id, test_case_revision, verdict, observed, expected_met, execution_id)
    VALUES (${run}, ${r.ws}, ${r.workflow}, ${v.position ?? 1}, ${v.testCase}, ${v.revision ?? 1}, ${v.verdict}, ${tx.json(v.observed as never)},
      ${v.met === undefined ? null : tx.json(v.met as never)}, ${v.execution ?? null})`
  const REFUSED_NAMELESS = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'], expected: 'string' }], total: 1 }

  it('records exactly the results a run set out to have, in its own transaction: a single-case run exactly one', async () => {
    const r = await rooted()
    const ok = (run: string, tx: typeof root.sql) => result(tx, run, r, { testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: [true] })
    expect(await record(r, ok)).toBe('accepted')
    expect(await record(r, ok, { intended: 2 })).toMatch(/set out to run 2 Test cases, and has 1 results/)
    expect(await record(r, async () => {}, { intended: 1 })).toMatch(/set out to run 1 Test cases, and has 0 results/)
    expect(await record(r, ok, { scope: 'case', intended: 2 })).toMatch(/test_runs_intended/)
    expect(await record(r, (run, tx) => result(tx, run, r, { position: 2, testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: [true] })))
      .toMatch(/there's no place 2/)
    expect(await record(r, async (run, tx) => { await ok(run, tx); await result(tx, run, r, { position: 2, testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: [true] }) }, { intended: 2 }))
      .toMatch(/test_results_once_per_run/)
    // Never added to a run afterwards.
    expect(await message(result(r.db, r.run.id, r, { position: 7, testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: [true] })))
      .toMatch(/is recorded: results can't be added to it/)
    // A run challenges an Input supplied by Test cases.
    const manual = r.run.composition.map((s) => (s.kind === 'input' ? { ...s, source: 'manual' } : s))
    expect(await record(r, ok, { composition: manual })).toMatch(/test_runs_composition/)
  })

  it('holds every verdict to the expectation and what was observed', async () => {
    const r = await rooted()
    const attempt = (v: Parameters<typeof result>[3]) => record(r, (run, tx) => result(tx, run, r, v))
    // An expected refusal: passed only when every expected reason occurred.
    expect(await attempt({ testCase: r.c.nameless, verdict: 'failed', observed: REFUSED_NAMELESS, met: [true] })).toMatch(/met its expectation: its verdict is passed, not failed/)
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: [false] })).toMatch(/Whether expected reason 1 occurred isn't what was observed/)
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: { ...REFUSED_NAMELESS, issues: [{ problem: 'missing', path: ['lastName'], expected: 'string' }] }, met: [true] }))
      .toMatch(/Whether expected reason 1 occurred/) // every reason kept, and it isn't among them
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: { ...REFUSED_NAMELESS, issues: [{ problem: 'missing', path: ['lastName'], expected: 'string' }], total: 300 }, met: [true] }))
      .toBe('accepted') // not every reason was kept: it may be among the rest
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS })).toMatch(/says, for every reason it expects, whether it occurred/)
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: [true, true] })).toMatch(/says, for every reason it expects, whether it occurred/)
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: ['yes'] })).toMatch(/aren't one flag per reason/)
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: { kind: 'refused', reason: 'too_large', limit: 'text' }, met: [true] })).toMatch(/Whether expected reason 1 occurred/)
    // An expected success: passed only for an Execution that succeeded; a refusal fails it.
    expect(await attempt({ testCase: r.c.namelessSucceeds, verdict: 'passed', observed: REFUSED_NAMELESS })).toMatch(/didn't meet its expectation: its verdict is failed, not passed/)
    expect(await attempt({ testCase: r.c.namelessSucceeds, verdict: 'failed', observed: REFUSED_NAMELESS, met: [false] })).toMatch(/has no expected reasons/)
    // Too large: only for that limit.
    expect(await attempt({ testCase: r.c.long, verdict: 'passed', observed: { kind: 'refused', reason: 'too_large', limit: 'properties' } })).toMatch(/its verdict is failed, not passed/)
    // Couldn't run is only for what was never judged, and what was never judged is only "couldn't run".
    expect(await attempt({ testCase: r.c.ada, verdict: 'not_run', observed: REFUSED_NAMELESS })).toMatch(/its verdict is failed, not not_run/)
    expect(await attempt({ testCase: r.c.v2, verdict: 'failed', observed: { kind: 'input_mismatch', expected: r.person1, actual: r.person2 } })).toMatch(/has no verdict but not_run/)
    expect(await attempt({ testCase: r.c.ada, verdict: 'not_run', observed: { kind: 'input_mismatch', expected: r.person1, actual: r.person1 } })).toMatch(/fits the challenged Input as it is/)
    expect(await attempt({ testCase: r.c.v2, verdict: 'failed', observed: REFUSED_NAMELESS })).toMatch(/was written for another version than the challenged Input expects/)
    // Only a sound observation, and only the current revision.
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: { ...REFUSED_NAMELESS, value: 'Hopper' }, met: [true] })).toMatch(/isn't one Orbit records|test_results_observed/)
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'], expected: 'string', value: 'x' }], total: 1 }, met: [true] })).toMatch(/isn't one Orbit records|test_results_observed/)
    await saveTestCase(r.db, r.maker.id, r.ws, r.workflow, r.c.nameless, { basedOn: 1, name: 'Renamed', input: { definition: r.person1, value: NAMELESS }, expectation: MISSING_FIRST_NAME })
    expect(await attempt({ testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: [true] })).toMatch(/isn't its current one/)
  })

  it('links only an Execution the run made of what it challenged, once; and an Execution from a Test case exists only as its result', async () => {
    const r = await rooted()
    const adaRun = r.run.results.find((x) => x.testCase.id === r.c.ada)!.executionId!
    const attempt = (execution: string | null, observed: unknown = { kind: 'executed', outcome: 'succeeded' }) =>
      record(r, (run, tx) => result(tx, run, r, { testCase: r.c.ada, verdict: 'passed', observed, execution }))
    // Another run's Execution (earlier, of the same composition): not this run's.
    expect(await attempt(adaRun)).toMatch(/isn't one this test run made/)
    // One given by hand, now: not of what the run challenged (its Input is supplied by hand).
    const manual = await startExecution(r.db, r.member.id, r.ws, r.workflow, { definition: r.person1, value: ADA, source: 'manual' })
    if (!manual.ok) throw new Error('no run')
    expect(await attempt(manual.execution.id)).toMatch(/isn't one this test run made/)
    expect(await attempt(null)).toMatch(/isn't one this test run made|test_results_execution_when_executed/)
    expect(await record(r, (run, tx) => result(tx, run, r, { testCase: r.c.nameless, verdict: 'passed', observed: REFUSED_NAMELESS, met: [true], execution: adaRun })))
      .toMatch(/test_results_execution_when_executed/)
    // One made now, in the run's transaction, of what it challenged: linked once.
    const insertExecution = (tx: typeof root.sql, composition: unknown, outcome = 'succeeded') => tx<{ id: string }[]>`
      INSERT INTO orbit.executions (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps)
      VALUES (${r.ws}, ${r.workflow}, ${r.run.workflow.revision}, 'Badges', ${r.member.id}, ${outcome}, ${tx.json(composition as never)}, ${tx.json(r.run.composition.map((s) => ({ stepId: s.id, outcome: { kind: 'succeeded' } })) as never)})
      RETURNING id`
    expect(await record(r, async (run, tx) => {
      const [e] = await insertExecution(tx, r.run.composition)
      await result(tx, run, r, { testCase: r.c.ada, verdict: 'passed', observed: { kind: 'executed', outcome: 'succeeded' }, execution: e!.id })
    })).toBe('accepted')
    expect(await record(r, async (run, tx) => {
      const [e] = await insertExecution(tx, r.run.composition, 'failed')
      await result(tx, run, r, { testCase: r.c.ada, verdict: 'passed', observed: { kind: 'executed', outcome: 'succeeded' }, execution: e!.id })
    })).toMatch(/isn't one this test run made/) // the outcome observed must be the Execution's
    expect(await record(r, async (run, tx) => {
      const [e] = await insertExecution(tx, r.run.composition.map((s) => (s.kind === 'input' ? { ...s, title: 'Renamed' } : s)))
      await result(tx, run, r, { testCase: r.c.ada, verdict: 'passed', observed: { kind: 'executed', outcome: 'succeeded' }, execution: e!.id })
    })).toMatch(/isn't one this test run made/) // exactly its composition
    // An Execution whose Input a Test case supplied, with no result recording it: never committed.
    expect(await message(r.db.begin((tx) => insertExecution(tx as unknown as typeof root.sql, r.run.composition)))).toMatch(/no Test result records it/)
    // Given by hand: untouched.
    expect(await message(r.db.begin((tx) => insertExecution(tx as unknown as typeof root.sql, r.run.composition.map((s) => (s.kind === 'input' ? { ...s, source: 'manual' } : s)))))).toBe('accepted')
  })

  it('keeps a run, its results, their Test cases and Executions to one Workflow in one workspace', async () => {
    const r = await rooted()
    const other = await world(root.sql)
    const theirs = await other.write('Theirs', NAMELESS, MISSING_FIRST_NAME)
    const otherWorkflow = await createWorkflow(root.sql, r.maker.id, r.ws, { name: 'Another' })
    if (!otherWorkflow.ok) throw new Error('no workflow')
    const sameWorkspace = await createTestCase(root.sql, r.maker.id, r.ws, otherWorkflow.workflow.id, { name: 'Elsewhere here', input: { definition: r.person1, value: NAMELESS }, expectation: MISSING_FIRST_NAME })
    if (!sameWorkspace.ok) throw new Error('no test case')
    for (const testCase of [theirs, sameWorkspace.testCase.id]) {
      expect(await record(r, (run, tx) => result(tx, run, r, { testCase, verdict: 'passed', observed: REFUSED_NAMELESS, met: [true] })))
        .toMatch(/test_results_test_case|has no revision 1 here/)
    }
    expect(await message(root.sql`INSERT INTO orbit.test_runs (workspace_id, workflow_id, scope, workflow_revision, workflow_name, composition, intended, started_by)
      VALUES (${r.ws}, ${other.workflow}, 'suite', 1, 'x', ${root.sql.json(r.run.composition as never)}, 1, ${r.member.id})`)).toMatch(/has no save that a run of its revision 1 could have run/)
  })

  it('says false, never unknown, for every malformed shape: no NULL lets one through, and none raises', async () => {
    const REF = { id: randomUUID(), version: 1 }
    const cases: Record<string, unknown[]> = {
      test_definition_ref_is_sound: [null, {}, [], 'x', 1, { id: REF.id }, { id: null, version: 1 }, { id: REF.id, version: null }, { id: REF.id, version: '1' }, { id: REF.id, version: 0 }, { id: REF.id, version: 1.5 }, { id: 'NOT-A-UUID', version: 1 }, { ...REF, extra: 1 }],
      test_path_is_sound: [null, {}, 'a', 1, [1], [null], [['a']], Array.from({ length: 33 }, () => 'a')],
      test_expected_met_is_sound: [null, {}, [], [null], ['true'], [1], Array.from({ length: 51 }, () => true)],
      test_composition_is_sound: [null, {}, [], 'x', [{ kind: 'input', source: 'manual' }], [{ kind: 'input' }], [{ kind: 'input', source: null }], Array.from({ length: 101 }, () => ({ kind: 'input', source: 'test_case' }))],
      test_observation_is_sound: [
        null, {}, [], 'x', 1, { kind: null }, { kind: 1 }, { kind: 'executed' }, { kind: 'executed', outcome: null }, { kind: 'executed', outcome: 1 }, { kind: 'executed', outcome: 'maybe' },
        { kind: 'input_mismatch', expected: {}, actual: {} }, { kind: 'input_mismatch', expected: REF, actual: { id: null, version: 1 } }, { kind: 'input_mismatch', expected: REF },
        { kind: 'refused' }, { kind: 'refused', reason: null }, { kind: 'refused', reason: 'not_found', extra: 1 }, { kind: 'refused', reason: 'invalid_contract' }, { kind: 'refused', reason: 'invalid_contract', definition: null },
        { kind: 'refused', reason: 'too_large' }, { kind: 'refused', reason: 'too_large', limit: null }, { kind: 'refused', reason: 'too_large', limit: 'bytes' },
        { kind: 'refused', reason: 'invalid_value', issues: null, total: 1 }, { kind: 'refused', reason: 'invalid_value', issues: {}, total: 1 }, { kind: 'refused', reason: 'invalid_value', issues: [], total: null },
        { kind: 'refused', reason: 'invalid_value', issues: [], total: '1' }, { kind: 'refused', reason: 'invalid_value', issues: [], total: 0 }, { kind: 'refused', reason: 'invalid_value', issues: [], total: 1.5 },
        { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'unexpected', path: ['a'] }], total: 0 }, { kind: 'refused', reason: 'invalid_value', issues: [null], total: 1 },
        { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'unexpected' }], total: 1 }, { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'unexpected', path: null }], total: 1 },
        { kind: 'refused', reason: 'invalid_value', issues: [{ problem: null, path: ['a'] }], total: 1 }, { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['a'] }], total: 1 },
        { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['a'], expected: null }], total: 1 }, { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'wrong_type', path: ['a'], expected: 'string' }], total: 1 },
        { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'unexpected', path: ['a'], value: 'x' }], total: 1 },
        { kind: 'refused', reason: 'invalid_value', issues: Array.from({ length: 201 }, () => ({ problem: 'unexpected', path: ['a'] })), total: 201 },
        { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'unexpected', path: ['k'.repeat(70_000)] }], total: 1 },
      ],
    }
    // (Each input reaches the function as the JSON it is: an object stays an object, never a string.)
    expect((await sql()<{ t: string }[]>`SELECT jsonb_typeof(${sql().json({ kind: 'executed' } as never)}::jsonb) AS t`)[0]!.t).toBe('object')
    for (const [fn, inputs] of Object.entries(cases)) {
      for (const input of inputs) {
        const [row] = await sql()<{ ok: boolean | null }[]>`SELECT orbit.${sql().unsafe(fn)}(${input === null ? null : sql().json(input as never)}::jsonb) AS ok`
        expect(row!.ok, `${fn}(${JSON.stringify(input)?.slice(0, 120)})`).toBe(false)
      }
    }
    // And what Orbit writes is sound, long places included.
    for (const [fn, input] of [
      ['test_observation_is_sound', { kind: 'refused', reason: 'invalid_value', issues: [], total: 3 }],
      ['test_observation_is_sound', { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'unexpected', path: [...Array.from({ length: 16 }, (_, i) => `level${i}`), 'k'.repeat(5000)] }], total: 1 }],
      ['test_path_is_sound', Array.from({ length: 32 }, () => 'a')],
      ['test_expected_met_is_sound', [true, false]],
    ] as const) {
      const [row] = await sql()<{ ok: boolean | null }[]>`SELECT orbit.${sql().unsafe(fn)}(${sql().json(input as never)}::jsonb) AS ok`
      expect(row!.ok, fn).toBe(true)
    }
    // Through the table: an observation without its kind, or an executed one without an outcome, is refused.
    const r = await rooted()
    for (const observed of [{ outcome: 'succeeded' }, { kind: 'executed' }]) {
      expect(await record(r, (run, tx) => result(tx, run, r, { testCase: r.c.ada, verdict: 'failed', observed }))).toMatch(/isn't one Orbit records/)
    }
  })

  it('keeps evidence bounded in bytes through the database, whatever the places, and still explains every expected reason', async () => {
    const r = await rooted()
    const longName = 'k'.repeat(100_000)
    // Its Value: Ada with an unexpected property whose name is 100,000 characters, and a nickname.
    const value = { ...ADA, [longName]: 'x', nickname: 'Ada' }
    const expectation: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'unexpected', path: [longName] }, { problem: 'unexpected', path: ['nickname'] }] }
    const id = await r.write('An unexpected long name', value, expectation)
    const ran = await runTests(r.db, r.member.id, r.ws, r.workflow, id)
    if (!ran.ok) throw new Error(JSON.stringify(ran))
    const res = ran.run.results[0]!
    expect(res.verdict).toBe('passed')
    expect(res.met).toEqual([true, true]) // both judged on every reason
    if (res.observed.kind !== 'refused' || res.observed.reason !== 'invalid_value') throw new Error('not refused')
    expect(res.observed.total).toBe(2)
    expect(res.observed.issues).toEqual([]) // the long one comes first (by name), and ends what's kept
    // The view of its expectation is bounded too: how many reasons it has, and the flags for all of them.
    expect(res.testCase.expectation).toEqual({ kind: 'refused', reason: 'invalid_value', issues: [], total: 2 })
    const [stored] = await r.db<{ bytes: number }[]>`SELECT octet_length(observed::text) AS bytes FROM orbit.test_results WHERE test_run_id = ${ran.run.id}`
    expect(stored!.bytes).toBeLessThan(1024)
    expect(utf8Bytes(JSON.stringify(ran.run))).toBeLessThan(8 * 1024)
  })

  it('agrees with Orbit’s judgement exactly: the database records the verdict and flags judge() gives, and nothing else', async () => {
    const r = await rooted()
    const multi = await r.write('Two reasons expected', NAMELESS, { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }, { problem: 'unexpected', path: ['nickname'] }] })
    const expectationOf = async (id: string) => (await r.db<{ expectation: Expectation }[]>`SELECT expectation FROM orbit.test_case_revisions WHERE test_case_id = ${id} ORDER BY revision DESC LIMIT 1`)[0]!.expectation
    const missingFirst: Issue = { problem: 'missing', path: ['firstName'], expected: 'string' }
    const nickname: Issue = { problem: 'unexpected', path: ['nickname'] }
    const filler = Array.from({ length: 250 }, (_, i): Issue => ({ problem: 'unexpected', path: [`f${String(i).padStart(3, '0')}`] }))
    const refusedFor = (...issues: Issue[]): Seen => ({ kind: 'refused', rejection: { reason: 'invalid_value', issues } })
    const seens: [string, Seen][] = [
      ['first name missing', refusedFor(missingFirst)],
      ['both', refusedFor(missingFirst, nickname)],
      ['nickname only', refusedFor(nickname)],
      ['last name missing', refusedFor({ problem: 'missing', path: ['lastName'], expected: 'string' })],
      ['both, beyond what is kept', refusedFor(...filler, missingFirst, nickname)],
      ['too much text', { kind: 'refused', rejection: { reason: 'too_large', limit: 'text' } }],
      ['too many properties', { kind: 'refused', rejection: { reason: 'too_large', limit: 'properties' } }],
      ['not found', { kind: 'refused', rejection: { reason: 'not_found' } }],
      ['unusable', { kind: 'refused', rejection: { reason: 'invalid_contract', definition: r.person1, issues: [] } }],
      ['ran and succeeded', { kind: 'executed', outcome: 'succeeded' }],
      ['ran and stopped', { kind: 'executed', outcome: 'failed' }],
    ]
    const insertExecution = (tx: typeof root.sql, outcome: string) => tx<{ id: string }[]>`
      INSERT INTO orbit.executions (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps)
      VALUES (${r.ws}, ${r.workflow}, ${r.run.workflow.revision}, 'Badges', ${r.member.id}, ${outcome}, ${tx.json(r.run.composition as never)}, ${tx.json(r.run.composition.map((s) => ({ stepId: s.id, outcome: { kind: 'succeeded' } })) as never)})
      RETURNING id`
    const attempt = (testCase: string, seen: Seen, verdict: string, observed: unknown, met: readonly boolean[] | null) => record(r, async (run, tx) => {
      const execution = seen.kind === 'executed' ? (await insertExecution(tx, seen.outcome))[0]!.id : null
      await result(tx, run, r, { testCase, verdict, observed, met: met ?? undefined, execution })
    })
    let checked = 0
    for (const testCase of [r.c.ada, r.c.nameless, r.c.long, multi]) {
      const expectation = await expectationOf(testCase)
      for (const [label, seen] of seens) {
        const j = judge(expectation, seen)
        const where = `${JSON.stringify(expectation)} / ${label}`
        expect(await attempt(testCase, seen, j.verdict, j.observed, j.met), where).toBe('accepted')
        for (const other of ['passed', 'failed', 'not_run'].filter((v) => v !== j.verdict)) {
          expect(await attempt(testCase, seen, other, j.observed, j.met), `${where}: ${other}`).not.toBe('accepted')
        }
        // Each flag, turned around, contradicts what was observed: refused whenever the evidence kept can show it.
        const kept = j.observed.kind === 'refused' && j.observed.reason === 'invalid_value' ? j.observed : null
        for (const [i, flag] of (j.met ?? []).entries()) {
          const flipped = j.met!.map((m, k) => (k === i ? !m : m))
          const e = (expectation as Extract<Expectation, { reason: 'invalid_value' }>).issues[i]!
          const isKept = !!kept && kept.issues.some((a) => a.problem === e.problem && JSON.stringify(a.path) === JSON.stringify(e.path))
          // Turned to "didn't occur": refutable when it's among the reasons kept. Turned to "occurred": refutable
          // unless the boundary's reasons were cut (it may be among the rest). judge() decides on all of them.
          const provable = flag ? isKept : !kept || kept.total === kept.issues.length
          if (!provable) continue
          for (const verdict of ['passed', 'failed']) expect(await attempt(testCase, seen, verdict, j.observed, flipped), `${where}: flag ${i}`).not.toBe('accepted')
        }
        checked++
      }
    }
    // Written for another version: couldn't run, and only that.
    const mismatch: Seen = { kind: 'input_mismatch', expected: r.person1, actual: r.person2 }
    const j = judge(SUCCEEDS, mismatch)
    expect(await attempt(r.c.v2, mismatch, j.verdict, j.observed, j.met)).toBe('accepted')
    for (const other of ['passed', 'failed']) expect(await attempt(r.c.v2, mismatch, other, j.observed, j.met)).not.toBe('accepted')
    expect(checked).toBe(44)
    expect(OBSERVED_ISSUES_BYTES).toBe(8 * 1024)
  }, 120_000)

  it('migration 024 is additive: on a database at 023 with data, it adds Test runs and changes nothing else', async () => {
    const old = await startTestDatabase({ upTo: '023_test_cases.sql' })
    try {
      const db = old.sql
      await standInForSaveHistory(db)
      const w = await world(db)
      await suite(w)
      const manual = await startExecution(db, w.member.id, w.ws, w.workflow, { definition: w.person1, value: ADA, source: 'manual' })
      if (!manual.ok) throw new Error('no run')
      const NEW = ['test_runs', 'test_results']
      const ADDED_CONSTRAINTS = ['test_cases_workflow_identity', 'executions_workflow_identity', 'executions_from_tests_are_results']
      const ADDED_TRIGGERS = ['executions_from_tests_are_results']
      const facts = async () => {
        const tables = (await db<{ t: string }[]>`SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND c.relname <> 'schema_migrations' AND NOT (c.relname = ANY(${NEW})) ORDER BY 1`).map((r) => r.t)
        const rows: Record<string, unknown> = {}
        for (const table of tables) rows[table] = (await db.unsafe(`SELECT to_jsonb(x)::text AS r FROM orbit.${table} x ORDER BY 1`)).map((r) => r.r)
        return {
          rows,
          columns: await db`SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped AND NOT (c.relname = ANY(${NEW})) ORDER BY 1, 2`,
          constraints: await db`SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND NOT (c.relname = ANY(${NEW})) AND NOT (k.conname = ANY(${ADDED_CONSTRAINTS})) ORDER BY 1, 2`,
          acl: await db`SELECT c.relname, c.relacl::text AS acl FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND NOT (c.relname = ANY(${NEW})) ORDER BY 1`,
          triggers: await db`SELECT c.relname, t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND NOT t.tgisinternal AND NOT (c.relname = ANY(${NEW})) AND NOT (t.tgname = ANY(${ADDED_TRIGGERS})) ORDER BY 1, 2`,
        }
      }
      const before = await facts()
      expect(await migrate(db, { upTo: '024_test_runs.sql' })).toEqual(['024_test_runs.sql'])
      expect(await migrate(db, { upTo: '024_test_runs.sql' })).toEqual([])
      expect(await facts()).toEqual(before)
      await standInForSaveHistory(db)
      // And exactly what it adds to the two existing tables.
      expect(await db`SELECT k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k WHERE k.conname = ANY(${ADDED_CONSTRAINTS}) ORDER BY 1`).toEqual([
        { conname: 'executions_from_tests_are_results', def: 'TRIGGER DEFERRABLE INITIALLY DEFERRED' },
        { conname: 'executions_workflow_identity', def: 'UNIQUE (workspace_id, workflow_id, id)' },
        { conname: 'test_cases_workflow_identity', def: 'UNIQUE (workspace_id, workflow_id, id)' },
      ])
      // Running a Workflow by hand works exactly as before; Test runs work on the data already there.
      expect((await startExecution(db, w.member.id, w.ws, w.workflow, { definition: w.person1, value: ADA, source: 'manual' })).ok).toBe(true)
      expect((await w.run()).ok).toBe(true)
    } finally {
      await old.close()
    }
  }, 60_000)
})
