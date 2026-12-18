// Test runs as truly concurrent PostgreSQL transactions (npm run test:concurrency; not part of npm test).
// A run reads everything it challenges in one snapshot and records it whole; a Test case or the Workflow
// saved while it runs never changes what it ran, and its results name exactly the revisions that ran.
// The runner's standing is held (FOR SHARE) until the run is recorded, as for any run. A controlling
// session ("X") holds row locks to pause a run at a chosen point, and pg_stat_activity proves who waits
// for whom, so each scenario is reproducible rather than timing-dependent.
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createDefinition } from '../../server/utils/definitions'
import { createTestCase, saveTestCase } from '../../server/utils/testCases'
import { runTests, testStatus } from '../../server/utils/testRuns'
import { createWorkflow, saveWorkflowDraft } from '../../server/utils/workflows'
import { type Session, startPostgres } from './postgres'

let pg: Awaited<ReturnType<typeof startPostgres>>
let A: Session // running (as orbit_app)
let B: Session // saving or removing meanwhile (as orbit_app)
let R: Session // removing someone (superuser)
let X: Session // controlling: holds row locks to pause the run (superuser)
beforeAll(async () => {
  pg = await startPostgres()
  ;[A, B] = await Promise.all([pg.session('run'), pg.session('save')])
  R = await pg.session('remove', { superuser: true })
  X = await pg.session('control', { superuser: true })
})
afterAll(() => pg?.stop())

let k = 0
/** A workspace (owner O, member M who made the Workflow): Input (Note v1) → Console, and two Test cases. */
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email) VALUES (${name + k}, ${`${name}${k}@example.com`}) RETURNING id`)[0]!
  const [O, M] = [await user('owner'), await user('member')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O.id}, ${O.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O.id}, ${w!.id}, 'admin'), (${M.id}, ${w!.id}, 'member')`
    return w!.id
  })
  const defined = await createDefinition(db, O.id, ws, 'Note', [{ name: 'text', type: 'string' }])
  if (!defined.ok) throw new Error('not defined')
  const note = { id: defined.definition.id, version: 1 }
  const made = await createWorkflow(db, M.id, ws, { name: 'Notes' })
  if (!made.ok) throw new Error('not made')
  const workflow = made.workflow.id
  const [start, consoleStep] = [randomUUID(), randomUUID()]
  const graph = (connected = true) => ({
    steps: [
      { id: start, kind: 'input', position: { x: 0, y: 0 }, definition: note },
      { id: consoleStep, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 200, y: 0 } },
    ],
    connections: connected ? [{ source: start, target: consoleStep }] : [],
  })
  const saved = await saveWorkflowDraft(db, M.id, ws, workflow, { basedOn: 1, name: 'Notes', description: '', graph: graph() })
  if (!saved.ok) throw new Error('not saved')
  const write = async (name: string, value: unknown) => {
    const r = await createTestCase(db, M.id, ws, workflow, { name, input: { definition: note, value }, expectation: { kind: 'succeeds' } })
    if (!r.ok) throw new Error('not written')
    return r.testCase.id
  }
  const first = await write('A note', { text: 'hello' })
  const second = await write('Another note', { text: 'again' })
  const counts = async () => (await db<{ runs: number; results: number; executions: number }[]>`
    SELECT (SELECT count(*)::int FROM orbit.test_runs WHERE workspace_id = ${ws}) AS runs,
      (SELECT count(*)::int FROM orbit.test_results WHERE workspace_id = ${ws}) AS results,
      (SELECT count(*)::int FROM orbit.executions WHERE workspace_id = ${ws}) AS executions`)[0]!
  const run = (s: Session) => runTests(s.sql, M.id, ws, workflow)
  return { O, M, ws, workflow, note, graph, first, second, counts, run }
}

afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting

describe('a Test case or the Workflow saved while the suite runs', () => {
  it('a Test case saved meanwhile: the run records the revision it read, whole; the new revision waits for the next run', async () => {
    const w = await world()
    // X holds the second Test case's identity: the run pauses when it records that result, after reading everything.
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.test_cases WHERE id = ${w.second} FOR UPDATE`
    const running = w.run(A)
    await pg.waitsFor(A, X)
    // Meanwhile, the first Test case gets revision 2, and commits.
    const saved = await saveTestCase(B.sql, w.M.id, w.ws, w.workflow, w.first, { basedOn: 1, name: 'A note, changed', input: { definition: w.note, value: { text: 'changed' } }, expectation: { kind: 'succeeds' } })
    expect(saved).toMatchObject({ ok: true, changed: true, testCase: { current: { revision: 2 } } })
    await X.sql`ROLLBACK`

    const result = await running
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.run.results.map((r) => [r.testCase.id, r.testCase.revision, r.testCase.name, r.verdict])).toEqual([
      [w.first, 1, 'A note', 'passed'], // what it read: revision 1, never revision 2
      [w.second, 1, 'Another note', 'passed'],
    ])
    expect(await w.counts()).toEqual({ runs: 1, results: 2, executions: 2 })
    const status = (await testStatus(pg.admin, w.M.id, w.ws, w.workflow))!
    expect(status.testCases.find((t) => t.id === w.first)!.latest!.current.testCase).toBe(false)
    expect(status.suite!.covers).toMatchObject({ changed: [w.first], whole: false })
  })

  it('the Workflow saved meanwhile: the run records the revision and composition it read, whole', async () => {
    const w = await world()
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.test_cases WHERE id = ${w.second} FOR UPDATE`
    const running = w.run(A)
    await pg.waitsFor(A, X)
    // Meanwhile, the Console is disconnected and saved: nothing would run now.
    const saved = await saveWorkflowDraft(B.sql, w.M.id, w.ws, w.workflow, { basedOn: 2, name: 'Notes', description: '', graph: w.graph(false) })
    expect(saved.ok).toBe(true)
    await X.sql`ROLLBACK`

    const result = await running
    if (!result.ok) throw new Error(JSON.stringify(result))
    expect(result.run.workflow.revision).toBe(2)
    expect(result.run.composition).toHaveLength(2)
    expect(result.run.outcome).toBe('passed')
    const status = (await testStatus(pg.admin, w.M.id, w.ws, w.workflow))!
    expect(status.now).toMatchObject({ runnable: false })
    expect(status.suite!.covers.composition).toBe(false)
  })
})

describe('a member removed while they run the suite', () => {
  it('running first: their standing is held, the removal waits until the run is recorded', async () => {
    const w = await world()
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.test_cases WHERE id = ${w.second} FOR UPDATE`
    const running = w.run(A)
    await pg.waitsFor(A, X)
    const removing = R.sql`DELETE FROM orbit.memberships WHERE user_id = ${w.M.id} AND workspace_id = ${w.ws}`.execute()
    await pg.waitsFor(R, A) // the standing is held by the run
    await X.sql`ROLLBACK`
    expect((await running).ok).toBe(true)
    await removing
    expect(await w.counts()).toEqual({ runs: 1, results: 2, executions: 2 })
  })

  it('removal first: the run waits for it, then starts again from a fresh snapshot, finds they no longer belong, and records nothing', async () => {
    const w = await world()
    await R.sql`BEGIN`
    await R.sql`DELETE FROM orbit.memberships WHERE user_id = ${w.M.id} AND workspace_id = ${w.ws}`
    const running = w.run(A)
    await pg.waitsFor(A, R)
    await R.sql`COMMIT`
    expect(await running).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.counts()).toEqual({ runs: 0, results: 0, executions: 0 })
  })
})

describe('two runs of the suite at once', () => {
  it('both are recorded whole and apart, each with its own Executions', async () => {
    const w = await world()
    const [a, b] = await Promise.all([w.run(A), w.run(B)])
    expect(a.ok && b.ok).toBe(true)
    expect(await w.counts()).toEqual({ runs: 2, results: 4, executions: 4 })
  })
})

describe('a result belongs to the transaction that recorded its run: by its identity, never by its time', () => {
  const message = async (p: Promise<unknown>) => p.then(() => 'accepted', (e: Error) => e.message)
  // (Times are sent as text: a parameter read as a timestamp would pass through a JavaScript Date and lose its microseconds.)
  /** B (orbit_app) begins a transaction and reads its start time; X (superuser) then records rows stamped with exactly that time, in its own transaction, with its triggers set aside (as only a superuser could). */
  async function sameTime(forge: (now: string) => Promise<string>) {
    await B.sql`BEGIN`
    const [started] = await B.sql<{ now: string }[]>`SELECT now()::text AS now`
    const now = started!.now
    await X.sql`BEGIN`
    await X.sql`SET LOCAL session_replication_role = replica`
    const id = await forge(now)
    await X.sql`COMMIT`
    return { id, now }
  }

  it('a run recorded by another transaction, stamped with this one’s very start time, takes no results', async () => {
    const w = await world()
    const first = await w.run(A)
    if (!first.ok) throw new Error('no run')
    const forged = await sameTime(async (now) => (await X.sql<{ id: string }[]>`
      INSERT INTO orbit.test_runs (workspace_id, workflow_id, scope, workflow_revision, workflow_name, composition, intended, started_by, started_at)
      VALUES (${w.ws}, ${w.workflow}, 'case', ${first.run.workflow.revision}, 'Notes', ${X.sql.json(first.run.composition as never)}, 1, ${w.M.id}, ${now}::text::timestamptz)
      RETURNING id`)[0]!.id)
    const [stamped] = await B.sql<{ same: boolean }[]>`SELECT started_at = now() AS same FROM orbit.test_runs WHERE id = ${forged.id}`
    expect(stamped!.same).toBe(true) // the times are equal
    const added = await message(B.sql`
      INSERT INTO orbit.test_results (test_run_id, workspace_id, workflow_id, position, test_case_id, test_case_revision, verdict, observed, expected_met, execution_id)
      VALUES (${forged.id}, ${w.ws}, ${w.workflow}, 1, ${w.first}, 1, 'failed', ${B.sql.json({ kind: 'refused', reason: 'invalid_value', issues: [], total: 1 } as never)}, NULL, NULL)`.execute())
    await B.sql`ROLLBACK`
    expect(added).toMatch(/is recorded: results can't be added to it/) // the transaction isn't
  })

  it('an Execution recorded by another transaction, stamped with this one’s very start time, isn’t this run’s to link', async () => {
    const w = await world()
    const first = await w.run(A)
    if (!first.ok) throw new Error('no run')
    const composition = first.run.composition
    const steps = composition.map((s) => ({ stepId: s.id, outcome: { kind: 'succeeded' } }))
    const forged = await sameTime(async (now) => (await X.sql<{ id: string }[]>`
      INSERT INTO orbit.executions (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps, started_at, finished_at)
      VALUES (${w.ws}, ${w.workflow}, ${first.run.workflow.revision}, 'Notes', ${w.M.id}, 'succeeded', ${X.sql.json(composition as never)}, ${X.sql.json(steps as never)}, ${now}::text::timestamptz, ${now}::text::timestamptz)
      RETURNING id`)[0]!.id)
    // B records its own run (stamped now: the same time as the forged Execution), then tries to link it.
    const [run] = await B.sql<{ id: string; same: boolean }[]>`
      INSERT INTO orbit.test_runs (workspace_id, workflow_id, scope, workflow_revision, workflow_name, composition, intended, started_by)
      VALUES (${w.ws}, ${w.workflow}, 'case', ${first.run.workflow.revision}, 'Notes', ${B.sql.json(composition as never)}, 1, ${w.M.id})
      RETURNING id, started_at = ${forged.now}::text::timestamptz AS same`
    expect(run!.same).toBe(true)
    const linked = await message(B.sql`
      INSERT INTO orbit.test_results (test_run_id, workspace_id, workflow_id, position, test_case_id, test_case_revision, verdict, observed, expected_met, execution_id)
      VALUES (${run!.id}, ${w.ws}, ${w.workflow}, 1, ${w.first}, 1, 'passed', ${B.sql.json({ kind: 'executed', outcome: 'succeeded' } as never)}, NULL, ${forged.id})`.execute())
    await B.sql`ROLLBACK`
    expect(linked).toMatch(/isn't one this test run made of what it challenged/)
  })
})
