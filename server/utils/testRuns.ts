// Test runs (migration 024; docs/domain/test-runs.md): challenging a Workflow with its Test cases through
// the real execution boundary, and the record of how each fared. The judgement is shared
// (shared/features/testResults.ts); the boundary, freezing and recording are Executions' own
// (server/execution/run.ts, server/utils/executions.ts): one implementation, never a lookalike.
//
//   * A run challenges the Workflow as saved: its whole Test suite, or one Test case. Everything it
//     runs is read in one snapshot (repeatable read): the saved draft, frozen once, and the current
//     revision of each Test case it sets out to run. The runner's membership is locked (FOR SHARE) by
//     the transaction's first statement and held until commit, as for any run.
//   * Each Test case's Input enters through the boundary's one way in (acceptValue), exactly as a Value
//     given by hand would. A refused Input makes no Execution: the refusal's evidence is the Test
//     result. An accepted one runs as a genuine Execution, recorded as one, its Input supplied by a Test
//     case ('test_case'), and the result links it. A Test case written for another Definition version
//     than the Input expects now isn't judged: it couldn't run.
//   * The run, its results and its Executions are recorded in that one transaction: a run exists whole
//     or not at all (an interrupted run never happened anywhere; today's Features are pure).
//   * Nothing to challenge isn't recorded: a Workflow with nothing to run says why ('not_runnable'), a
//     suite with no Test cases has none to run ('empty_suite'), and a suite larger than one run takes
//     ('too_many') is never run in part.
//   * Any member of the workspace may run its Test cases, as they may run any of its Workflows: a run
//     changes nothing outside its own record (no Feature that runs today has effects outside Orbit).
//   * Nothing records a Value: results keep references, verdicts and the boundary's reasons only.
//
// Reading: a run as recorded; and how each Test case stands now: its latest result, and whether that
// result is still current (the Test case's revision then is its current one, and what ran then is what
// would run now, judged by the executable composition, never by cosmetic changes such as moving a
// step). Whether the latest suite run covers the whole current suite is said separately: a Test case
// added or changed since, or a different composition, means it doesn't.
import type { DefinitionRef } from '#shared/features/definitions'
import { sameDefinition } from '#shared/features/definitions'
import type { Expectation, ExpectedIssue } from '#shared/features/testCases'
import { type Observation, type RunOutcome, type Seen, type Verdict, judge, runOutcome } from '#shared/features/testResults'
import { type FrozenStep, acceptValue, runComposition, sameExecutable } from '../execution/run'
import type { Db, Queryable } from './db'
import { type Frozen, freezeWorkflow, recordExecution } from './executions'
import { isOrbitId, lockStanding } from './workspaces'

/**
 * How many Test cases one run takes at most. Provisional: to be set from measured resource use
 * (docs/domain/test-runs.md); a suite larger than this is refused whole, never run in part.
 */
export const TEST_RUN_MAX = 50
/** How many of a Test case's results its history shows, newest first. */
export const TEST_RESULTS_SHOWN = 50

/**
 * How much of an expected refusal's reasons a view shows at most (as jsonb text). A view of a run or a
 * history holds many results, and an expectation may hold up to 512 KiB of reasons: each result shows
 * the first of them within this bound, with how many there are, and whether each occurred (every one).
 */
export const EXPECTED_SHOWN_BYTES = 8 * 1024

export interface TestRunPerson { you: boolean; name: string | null }

/**
 * A Test case revision's expectation, as views show it: whole, except an expected refusal's reasons,
 * the first of which are shown (within EXPECTED_SHOWN_BYTES), with how many it has (`total`).
 */
export type ExpectationView =
  | { kind: 'succeeds' }
  | { kind: 'refused'; reason: 'too_large'; limit: 'text' | 'properties' }
  | { kind: 'refused'; reason: 'invalid_value'; issues: ExpectedIssue[]; total: number }

/** One Test case's result in a run: the exact revision that ran, and how it fared. */
export interface TestResultView {
  position: number
  testCase: { id: string; revision: number; name: string; definition: DefinitionRef; expectation: ExpectationView }
  verdict: Verdict
  observed: Observation
  /** For an expected refusal for invalid_value that was judged: whether each expected reason occurred, in the expectation's order (all of them). */
  met: boolean[] | null
  /** The genuine Execution that ran its Input, when the boundary accepted it. */
  executionId: string | null
}

export interface TestRunView {
  id: string
  workflowId: string
  scope: 'suite' | 'case'
  /** The saved draft's (internal) revision challenged, and the Workflow's name then. */
  workflow: { revision: number; name: string }
  /** The exact save challenged, recorded with the run; null for a run from before Save history. */
  save: { id: string; savedAt: string } | null
  /** The frozen composition challenged (references only). */
  composition: FrozenStep[]
  startedAt: string
  startedBy: TestRunPerson
  /** How many Test cases it set out to run; it has exactly that many results. */
  intended: number
  outcome: RunOutcome
  counts: { passed: number; failed: number; notRun: number }
  results: TestResultView[]
}

export type RunTestsResult =
  | { ok: true; run: TestRunView }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'not_runnable'; problems: string[] }
  | { ok: false; reason: 'empty_suite' }
  | { ok: false; reason: 'too_many'; testCases: number; limit: number }

const ATTEMPTS = 3
const SERIALIZATION_FAILURE = '40001'

/**
 * Runs a Workflow's Test cases now (its whole suite, or only `testCaseId`), for any member of its
 * workspace, and records the run whole. See the top of this file.
 */
export async function runTests(db: Db, userId: string, workspaceId: string, workflowId: string, testCaseId?: string): Promise<RunTestsResult> {
  if (!isOrbitId(workflowId) || (testCaseId !== undefined && !isOrbitId(testCaseId))) return { ok: false, reason: 'not_found' }
  // A failed attempt committed nothing and ran nothing outside this process, so starting again is safe.
  for (let attempt = 1; ; attempt++) {
    try {
      return await runOnce(db, userId, workspaceId, workflowId, testCaseId)
    } catch (error) {
      if (attempt >= ATTEMPTS || (error as { code?: string }).code !== SERIALIZATION_FAILURE) throw error
    }
  }
}

interface CurrentCase { id: string; revision: number; definitionId: string; definitionVersion: number }

/** The current revision of each of the Workflow's Test cases (or of one), oldest Test case first: never its Value or expectation. */
function currentCases(tx: Queryable, workspaceId: string, workflowId: string, only: string | undefined) {
  return tx<CurrentCase[]>`
    SELECT t.id, r.revision, r.input_definition_id AS "definitionId", r.input_definition_version AS "definitionVersion"
    FROM orbit.test_cases t
    JOIN LATERAL (
      SELECT x.revision, x.input_definition_id, x.input_definition_version FROM orbit.test_case_revisions x
      WHERE x.test_case_id = t.id AND x.workspace_id = t.workspace_id ORDER BY x.revision DESC LIMIT 1
    ) r ON true
    WHERE t.workspace_id = ${workspaceId} AND t.workflow_id = ${workflowId} ${only ? tx`AND t.id = ${only}` : tx``}
    ORDER BY t.created_at, t.id`
}

async function runOnce(db: Db, userId: string, workspaceId: string, workflowId: string, only: string | undefined): Promise<RunTestsResult> {
  return db.begin('isolation level repeatable read', async (tx): Promise<RunTestsResult> => {
    const actor = await lockStanding(tx, userId, workspaceId) // held until the run is recorded
    if (!actor) return { ok: false, reason: 'not_found' }
    const frozen = await freezeWorkflow(tx, workspaceId, workflowId, 'test_case')
    if (!frozen.ok) return frozen
    const cases = await currentCases(tx, workspaceId, workflowId, only)
    if (only && !cases.length) return { ok: false, reason: 'not_found' }
    if (!cases.length) return { ok: false, reason: 'empty_suite' }
    if (cases.length > TEST_RUN_MAX) return { ok: false, reason: 'too_many', testCases: cases.length, limit: TEST_RUN_MAX }

    const json = (value: unknown) => tx.json(JSON.parse(JSON.stringify(value)))
    const [run] = await tx<{ id: string }[]>`
      INSERT INTO orbit.test_runs (workspace_id, workflow_id, scope, workflow_revision, workflow_name, composition, intended, started_by)
      SELECT m.workspace_id, ${workflowId}, ${only ? 'case' : 'suite'}, ${frozen.revision}, ${frozen.name}, ${json(frozen.composition)}, ${cases.length}, m.user_id
      FROM orbit.memberships m WHERE m.user_id = ${userId} AND m.workspace_id = ${workspaceId}
      RETURNING id`
    if (!run) return { ok: false, reason: 'not_found' }

    // Each Test case's expectation and Value, read VALUES_READ_AT_ONCE at a time from the exact revisions
    // read above (in the same snapshot): few round trips, and only a few held in memory at once. What's
    // kept of each is bounded (testResults.ts), whatever the Value or the boundary's reasons were.
    const results: Record<string, unknown>[] = []
    let inputs = new Map<string, Input>()
    for (const [i, c] of cases.entries()) {
      if (i % VALUES_READ_AT_ONCE === 0) inputs = await inputsOf(tx, workspaceId, cases.slice(i, i + VALUES_READ_AT_ONCE), frozen.expects)
      const input = inputs.get(c.id)
      if (!input) throw new Error('Every revision read in this snapshot has its expectation.')
      const { seen, executionId } = await challenge(tx, userId, workspaceId, workflowId, frozen, c, input)
      const judged = judge(input.expectation, seen)
      results.push({ position: i + 1, test_case_id: c.id, test_case_revision: c.revision, verdict: judged.verdict, observed: judged.observed, expected_met: judged.met, execution_id: executionId })
    }
    // One statement for every result; each is held to its run, revision and observation by the database (024).
    await tx`
      INSERT INTO orbit.test_results (test_run_id, workspace_id, workflow_id, position, test_case_id, test_case_revision, verdict, observed, expected_met, execution_id)
      SELECT ${run.id}, ${workspaceId}, ${workflowId}, r.position, r.test_case_id, r.test_case_revision, r.verdict, r.observed, r.expected_met, r.execution_id
      FROM jsonb_to_recordset(${json(results)}) AS r(position int, test_case_id uuid, test_case_revision int, verdict text, observed jsonb, expected_met jsonb, execution_id uuid)
      ORDER BY r.position`
    return { ok: true, run: (await readRun(tx, workspaceId, workflowId, run.id, userId))! }
  })
}

/** How many Test cases' expectations and Values a run reads in one round trip (measured: docs/domain/test-runs.md). */
const VALUES_READ_AT_ONCE = 10

const fits = (c: CurrentCase, expects: DefinitionRef) => sameDefinition({ id: c.definitionId, version: c.definitionVersion }, expects)

/** A Test case revision's expectation, and its Value when it's judged (null when it's written for another version). */
interface Input { expectation: Expectation; value: unknown }

/** The expectations of these exact Test case revisions, and the Values of those that fit what the Input expects, by Test case. */
async function inputsOf(tx: Queryable, workspaceId: string, cases: readonly CurrentCase[], expects: DefinitionRef): Promise<Map<string, Input>> {
  const rows = await tx<{ id: string; expectation: Expectation; value: unknown }[]>`
    SELECT r.test_case_id AS id, r.expectation,
      CASE WHEN r.input_definition_id = ${expects.id} AND r.input_definition_version = ${expects.version} THEN r.input_value END AS value
    FROM orbit.test_case_revisions r
    JOIN unnest(${cases.map((c) => c.id)}::uuid[], ${cases.map((c) => c.revision)}::int[]) AS x(id, revision)
      ON r.test_case_id = x.id AND r.revision = x.revision
    WHERE r.workspace_id = ${workspaceId}`
  return new Map(rows.map((r) => [r.id, { expectation: r.expectation, value: r.value }]))
}

/**
 * One Test case through the boundary, against the frozen Workflow: not judged when written for another
 * Definition version; otherwise its Value (read in the run's snapshot from its exact revision, and never
 * kept anywhere else) is accepted or refused by acceptValue, and an accepted one runs and is recorded as
 * a genuine Execution.
 */
async function challenge(tx: Queryable, userId: string, workspaceId: string, workflowId: string, frozen: Extract<Frozen, { ok: true }>, c: CurrentCase, input: Input): Promise<{ seen: Seen; executionId: string | null }> {
  const writtenFor = { id: c.definitionId, version: c.definitionVersion }
  if (!fits(c, frozen.expects)) return { seen: { kind: 'input_mismatch', expected: frozen.expects, actual: writtenFor }, executionId: null }
  const accepted = acceptValue(frozen.expects, input.value, frozen.resolve)
  if (!accepted.ok) return { seen: { kind: 'refused', rejection: accepted.rejection }, executionId: null }
  const result = runComposition(frozen.composition, { resolve: frozen.resolve, start: accepted.value, properties: frozen.properties })
  const executionId = await recordExecution(tx, userId, workspaceId, workflowId, frozen, result)
  if (!executionId) throw new Error('The runner’s membership is locked, so their run is always recorded.')
  return { seen: { kind: 'executed', outcome: result.outcome }, executionId }
}

interface RunRow {
  id: string; workflowId: string; scope: 'suite' | 'case'; revision: number; workflowName: string; composition: FrozenStep[]
  intended: number; startedAt: Date; startedBy: string; byMember: boolean; byName: string | null; saveId: string | null; savedAt: Date | null
}
const SELECT_RUN = (db: Queryable) => db`
  SELECT r.id, r.workflow_id AS "workflowId", r.scope, r.workflow_revision AS revision, r.workflow_name AS "workflowName", r.composition,
    r.intended, r.started_at AS "startedAt", r.started_by AS "startedBy", (m.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName",
    r.save_id AS "saveId", s.saved_at AS "savedAt"
  FROM orbit.test_runs r
  LEFT JOIN orbit.workflow_saves s ON s.id = r.save_id
  JOIN orbit.users u ON u.id = r.started_by
  LEFT JOIN orbit.memberships m ON m.user_id = r.started_by AND m.workspace_id = r.workspace_id`

/**
 * A revision's expectation (`v`), as views show it (ExpectationView): an expected refusal's reasons only
 * up to EXPECTED_SHOWN_BYTES, cut in the database, so a view never reads more of them than it shows.
 */
const EXPECTATION_SHOWN = (db: Queryable) => db`
  CASE WHEN v.expectation ->> 'reason' = 'invalid_value' THEN jsonb_build_object(
    'kind', 'refused', 'reason', 'invalid_value', 'total', jsonb_array_length(v.expectation -> 'issues'),
    'issues', (SELECT coalesce(jsonb_agg(s.issue ORDER BY s.n), '[]'::jsonb) FROM (
      SELECT i.issue, i.n, sum(octet_length(i.issue::text) + 2) OVER (ORDER BY i.n) AS upto
      FROM jsonb_array_elements(v.expectation -> 'issues') WITH ORDINALITY AS i(issue, n)) s
      WHERE s.upto <= ${EXPECTED_SHOWN_BYTES}))
  ELSE v.expectation END`

interface ResultRow {
  position: number; testCaseId: string; testCaseRevision: number; name: string; definitionId: string; definitionVersion: number
  expectation: ExpectationView; verdict: Verdict; observed: Observation; met: boolean[] | null; executionId: string | null
}
const resultOf = (r: ResultRow): TestResultView => ({
  position: r.position,
  testCase: { id: r.testCaseId, revision: r.testCaseRevision, name: r.name, definition: { id: r.definitionId, version: r.definitionVersion }, expectation: r.expectation },
  verdict: r.verdict, observed: r.observed, met: r.met, executionId: r.executionId,
})

async function readRun(db: Queryable, workspaceId: string, workflowId: string, runId: string, viewerId: string): Promise<TestRunView | null> {
  const [run] = await db<RunRow[]>`${SELECT_RUN(db)} WHERE r.id = ${runId} AND r.workspace_id = ${workspaceId} AND r.workflow_id = ${workflowId}`
  if (!run) return null
  const rows = await db<ResultRow[]>`
    SELECT x.position, x.test_case_id AS "testCaseId", x.test_case_revision AS "testCaseRevision", v.name,
      v.input_definition_id AS "definitionId", v.input_definition_version AS "definitionVersion", ${EXPECTATION_SHOWN(db)} AS expectation,
      x.verdict, x.observed, x.expected_met AS met, x.execution_id AS "executionId"
    FROM orbit.test_results x
    JOIN orbit.test_case_revisions v ON v.test_case_id = x.test_case_id AND v.revision = x.test_case_revision
    WHERE x.test_run_id = ${runId} AND x.workspace_id = ${workspaceId}
    ORDER BY x.position`
  const results = rows.map(resultOf)
  const count = (v: Verdict) => results.filter((r) => r.verdict === v).length
  return {
    id: run.id, workflowId: run.workflowId, scope: run.scope, workflow: { revision: run.revision, name: run.workflowName }, composition: run.composition,
    save: run.saveId && run.savedAt ? { id: run.saveId, savedAt: run.savedAt.toISOString() } : null,
    startedAt: run.startedAt.toISOString(), startedBy: { you: run.startedBy === viewerId, name: run.byMember ? run.byName : null },
    intended: run.intended, outcome: runOutcome(results.map((r) => r.verdict)),
    counts: { passed: count('passed'), failed: count('failed'), notRun: count('not_run') }, results,
  }
}

/** Whether the asking person belongs to the workspace (not locked: reading only). */
async function isMember(db: Queryable, userId: string, workspaceId: string): Promise<boolean> {
  if (!isOrbitId(workspaceId)) return false
  const [row] = await db<{ ok: boolean }[]>`SELECT true AS ok FROM orbit.memberships WHERE user_id = ${userId} AND workspace_id = ${workspaceId}`
  return !!row
}

/** One Test run, as recorded, for any member of its workspace; null for anyone else, another Workflow's, or an unknown id. */
export async function getTestRun(db: Db, userId: string, workspaceId: string, workflowId: string, runId: string): Promise<TestRunView | null> {
  return db.begin('isolation level repeatable read read only', (tx) => readTestRun(tx, userId, workspaceId, workflowId, runId))
}

/** getTestRun, in the caller's snapshot: what people's pages show is exactly what assistants read. */
export async function readTestRun(tx: Queryable, userId: string, workspaceId: string, workflowId: string, runId: string): Promise<TestRunView | null> {
  if (!isOrbitId(workflowId) || !isOrbitId(runId)) return null
  if (!(await isMember(tx, userId, workspaceId))) return null
  return readRun(tx, workspaceId, workflowId, runId, userId)
}

/** Whether a result still says something about the Test case and the Workflow as they are now. */
export interface Currentness {
  /** The revision that ran is the Test case's current one. */
  testCase: boolean
  /** What ran then is what would run now (the executable composition; cosmetic changes don't count). */
  composition: boolean
}

/** A Test case's latest result, and whether it's still current. */
export interface LatestResult {
  runId: string
  scope: 'suite' | 'case'
  startedAt: string
  workflowRevision: number
  testCaseRevision: number
  verdict: Verdict
  current: Currentness
}

/** Whether a suite run covers the whole suite as it is now. */
export interface SuiteCoverage {
  /** What ran then is what would run now. */
  composition: boolean
  /** Test cases the suite has now that the run didn't run (made since). */
  missing: string[]
  /** Test cases the run ran at an earlier revision than their current one. */
  changed: string[]
  /** All of the above: the run challenged exactly the suite and the Workflow as they are now. */
  whole: boolean
}

export interface TestStatus {
  /** What would run now: the saved draft revision, or why nothing would. */
  now: { runnable: true; revision: number } | { runnable: false; problems: string[] }
  /** Each Test case, oldest first, with its current revision and its latest result (null: it has never run). */
  testCases: { id: string; revision: number; latest: LatestResult | null }[]
  /** The latest run of the whole suite, its outcome and how its results came out, and whether it covers the suite as it is now (null: never run). */
  suite: { runId: string; startedAt: string; outcome: RunOutcome; intended: number; counts: { passed: number; failed: number; notRun: number }; covers: SuiteCoverage } | null
}

/**
 * How a Workflow's Test cases stand now, for any member of its workspace; null for anyone else or a
 * Workflow that isn't here. Read in one snapshot. A result is never rewritten: whether it's current is
 * said beside it, never by changing or hiding it.
 */
export async function testStatus(db: Db, userId: string, workspaceId: string, workflowId: string): Promise<TestStatus | null> {
  return db.begin('isolation level repeatable read read only', (tx) => readTestStatus(tx, userId, workspaceId, workflowId))
}

/** testStatus, in the caller's snapshot: what people's pages show is exactly what assistants read. */
export async function readTestStatus(tx: Queryable, userId: string, workspaceId: string, workflowId: string): Promise<TestStatus | null> {
  if (!isOrbitId(workflowId)) return null
  if (!(await isMember(tx, userId, workspaceId))) return null
  const frozen = await freezeWorkflow(tx, workspaceId, workflowId, 'test_case')
  if (!frozen.ok && frozen.reason === 'not_found') return null
  const nowComposition = frozen.ok ? frozen.composition : null
  const runsNow = new Map<string, boolean>()
  const sameAsNow = (runId: string, composition: FrozenStep[]) => {
    if (!runsNow.has(runId)) runsNow.set(runId, !!nowComposition && sameExecutable(composition, nowComposition))
    return runsNow.get(runId)!
  }
  const cases = await currentCases(tx, workspaceId, workflowId, undefined)
  const latest = await tx<{ testCaseId: string; testCaseRevision: number; verdict: Verdict; runId: string; scope: 'suite' | 'case'; startedAt: Date; workflowRevision: number; composition: FrozenStep[] }[]>`
    SELECT DISTINCT ON (x.test_case_id) x.test_case_id AS "testCaseId", x.test_case_revision AS "testCaseRevision", x.verdict,
      r.id AS "runId", r.scope, r.started_at AS "startedAt", r.workflow_revision AS "workflowRevision", r.composition
    FROM orbit.test_results x JOIN orbit.test_runs r ON r.id = x.test_run_id
    WHERE x.workspace_id = ${workspaceId} AND x.workflow_id = ${workflowId}
    ORDER BY x.test_case_id, r.started_at DESC, r.id DESC`
  const latestOf = new Map(latest.map((l) => [l.testCaseId, l]))
  const testCases = cases.map((c) => {
    const l = latestOf.get(c.id)
    return {
      id: c.id, revision: c.revision,
      latest: l
        ? { runId: l.runId, scope: l.scope, startedAt: l.startedAt.toISOString(), workflowRevision: l.workflowRevision, testCaseRevision: l.testCaseRevision, verdict: l.verdict,
            current: { testCase: l.testCaseRevision === c.revision, composition: sameAsNow(l.runId, l.composition) } }
        : null,
    }
  })

  const [suiteRun] = await tx<{ id: string; startedAt: Date; intended: number; composition: FrozenStep[] }[]>`
    SELECT r.id, r.started_at AS "startedAt", r.intended, r.composition FROM orbit.test_runs r
    WHERE r.workspace_id = ${workspaceId} AND r.workflow_id = ${workflowId} AND r.scope = 'suite'
    ORDER BY r.started_at DESC, r.id DESC LIMIT 1`
  let suite: TestStatus['suite'] = null
  if (suiteRun) {
    const ran = await tx<{ testCaseId: string; revision: number; verdict: Verdict }[]>`
      SELECT test_case_id AS "testCaseId", test_case_revision AS revision, verdict FROM orbit.test_results WHERE test_run_id = ${suiteRun.id} ORDER BY position`
    const ranAt = new Map(ran.map((r) => [r.testCaseId, r.revision]))
    const missing = cases.filter((c) => !ranAt.has(c.id)).map((c) => c.id)
    const changed = cases.filter((c) => ranAt.has(c.id) && ranAt.get(c.id) !== c.revision).map((c) => c.id)
    const composition = sameAsNow(suiteRun.id, suiteRun.composition)
    suite = {
      runId: suiteRun.id, startedAt: suiteRun.startedAt.toISOString(), outcome: runOutcome(ran.map((r) => r.verdict)), intended: suiteRun.intended,
      counts: { passed: ran.filter((r) => r.verdict === 'passed').length, failed: ran.filter((r) => r.verdict === 'failed').length, notRun: ran.filter((r) => r.verdict === 'not_run').length },
      covers: { composition, missing, changed, whole: composition && !missing.length && !changed.length },
    }
  }
  return { now: frozen.ok ? { runnable: true, revision: frozen.revision } : { runnable: false, problems: frozen.problems }, testCases, suite }
}

/** One result in a Test case's history: the run it was part of, and how it stands now. */
export interface TestCaseResult extends TestResultView {
  runId: string
  scope: 'suite' | 'case'
  startedAt: string
  startedBy: TestRunPerson
  workflowRevision: number
  current: Currentness
}

/**
 * A Test case's results, newest first (TEST_RESULTS_SHOWN of them), each with whether it's still
 * current, for any member of its workspace; null for anyone else, or a Test case that isn't this
 * Workflow's. Every earlier result stays exactly as it was recorded.
 */
export async function testCaseResults(db: Db, userId: string, workspaceId: string, workflowId: string, testCaseId: string): Promise<{ results: TestCaseResult[] } | null> {
  return db.begin('isolation level repeatable read read only', (tx) => readTestCaseResults(tx, userId, workspaceId, workflowId, testCaseId))
}

/** testCaseResults, in the caller's snapshot: what people's pages show is exactly what assistants read. */
export async function readTestCaseResults(tx: Queryable, userId: string, workspaceId: string, workflowId: string, testCaseId: string): Promise<{ results: TestCaseResult[] } | null> {
  if (!isOrbitId(workflowId) || !isOrbitId(testCaseId)) return null
  if (!(await isMember(tx, userId, workspaceId))) return null
  const [current] = await currentCases(tx, workspaceId, workflowId, testCaseId)
  if (!current) return null
  const frozen = await freezeWorkflow(tx, workspaceId, workflowId, 'test_case')
  const nowComposition = frozen.ok ? frozen.composition : null
  const rows = await tx<(ResultRow & { runId: string; scope: 'suite' | 'case'; revision: number; composition: FrozenStep[]; startedAt: Date; startedBy: string; byMember: boolean; byName: string | null })[]>`
    SELECT x.position, x.test_case_id AS "testCaseId", x.test_case_revision AS "testCaseRevision", v.name,
      v.input_definition_id AS "definitionId", v.input_definition_version AS "definitionVersion", ${EXPECTATION_SHOWN(tx)} AS expectation,
      x.verdict, x.observed, x.expected_met AS met, x.execution_id AS "executionId",
      r.id AS "runId", r.scope, r.workflow_revision AS revision, r.composition, r.started_at AS "startedAt", r.started_by AS "startedBy",
      (m.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName"
    FROM orbit.test_results x
    JOIN orbit.test_runs r ON r.id = x.test_run_id
    JOIN orbit.test_case_revisions v ON v.test_case_id = x.test_case_id AND v.revision = x.test_case_revision
    JOIN orbit.users u ON u.id = r.started_by
    LEFT JOIN orbit.memberships m ON m.user_id = r.started_by AND m.workspace_id = r.workspace_id
    WHERE x.workspace_id = ${workspaceId} AND x.workflow_id = ${workflowId} AND x.test_case_id = ${testCaseId}
    ORDER BY r.started_at DESC, r.id DESC
    LIMIT ${TEST_RESULTS_SHOWN}`
  return {
    results: rows.map((r) => ({
      ...resultOf(r), runId: r.runId, scope: r.scope, startedAt: r.startedAt.toISOString(),
      startedBy: { you: r.startedBy === userId, name: r.byMember ? r.byName : null }, workflowRevision: r.revision,
      current: { testCase: r.testCaseRevision === current.revision, composition: !!nowComposition && sameExecutable(r.composition, nowComposition) },
    })),
  }
}
