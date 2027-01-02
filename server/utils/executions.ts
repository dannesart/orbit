// Executions (migration 020): running a Workflow as it's saved, and the record of each run. The domain:
// docs/domain/executions.md. The run itself is the execution boundary's (server/execution/run.ts): pure
// and in memory. This reads what it runs in one snapshot, freezes it, runs it, and records the
// composition and the evidence, in the same transaction: a run is recorded whole, or not at all.
//
//   * What runs is the Workflow's saved draft (never unsaved work in someone's Designer), from its
//     Input along its connections. Steps not on that path aren't part of the run.
//   * It starts with a Value supplied with the request to run it (today, by hand), for exactly the
//     Definition version the Input expects: a request made for another version (the Workflow changed
//     since) is refused ('stale_contract'), and so is a Value the boundary doesn't accept
//     ('rejected', with its structured reason). Either way nothing runs and nothing is recorded.
//     An Input's sample never supplies a Value: only what's sent does.
//   * A Transform step runs exactly the Mapping version it has applied; a draft never runs.
//   * The record keeps references, outcomes, kinds and locations, and how the Value was supplied:
//     never the information itself. The supplied Value and every step's input and output stay
//     unrecorded; what a Console showed goes back only to the person who ran it, in the answer.
//   * Any member of the workspace may run any of its Workflows and read every run: a run changes
//     nothing outside its own record (no Feature that runs today has effects outside Orbit). That's
//     right for today's Features, not a rule for later ones.
//   * Standing is checked once, at the start, and held: the runner's membership is locked (FOR SHARE)
//     by the transaction's first statement, so leaving or being removed waits until the run is
//     recorded; one committed while the run waited for that lock fails the attempt (a serialization
//     failure), nothing is recorded, and it starts again from a fresh snapshot, where it's seen.
//     Every later read sees the attempt's one snapshot; none of them is a fresh check.
import type { Data, DefinitionRef, Resolve } from '#shared/features/definitions'
import { refOf, sameDefinition } from '#shared/features/definitions'
import { mappingImplementationFor } from '#shared/features/featureImplementations'
import { EXECUTIONS_SHOWN } from '#shared/features/executions'
import type { MappingProperty } from '#shared/features/mappings'
import { type WorkflowGraph, pathFrom, stepTitle, workflowEntry } from '#shared/features/workflowGraph'
import { type AppliedMapping, type FrozenStep, type InputSource, type Rejection, type RunResult, type StepEvidence, acceptValue, runComposition } from '../execution/run'
import type { Standing } from './authority'
import type { Db, Queryable } from './db'
import { workspaceVersions } from './definitions'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/** How many runs the list shows, newest first (shared: its page says when it's the latest of more). */
export { EXECUTIONS_SHOWN }

export interface ExecutionPerson { you: boolean; name: string | null }

export interface ExecutionSummary {
  id: string
  workflow: { id: string; name: string }
  /** The saved draft's (internal) revision that ran: never a published version, and not for people. */
  revision: number
  /** The exact save that ran, recorded with the run; null for a run from before Save history. */
  save: { id: string; savedAt: string } | null
  outcome: 'succeeded' | 'failed'
  startedAt: string
  finishedAt: string
  startedBy: ExecutionPerson
  /** How many steps ran, and how many succeeded. */
  steps: { total: number; succeeded: number }
  /** Where it stopped, when it didn't succeed: the first step that didn't, by its title then. */
  stoppedAt: string | null
  /** How its Input's Value was supplied (by hand, or by a Test case: a Test run made it); null: it started from Example data. */
  inputSource: InputSource | null
}

/** One step as it ran: what it was (frozen), and what happened (evidence). */
export type ExecutionStep = FrozenStep & Omit<StepEvidence, 'stepId'>

export interface ExecutionView extends ExecutionSummary {
  /** The Workflow as it is now, and its latest save (it has been saved since when that isn't the one that ran); null if it's gone. */
  now: { revision: number; name: string; saveId: string } | null
  steps: ExecutionSummary['steps']
  run: ExecutionStep[]
  /** Every Definition version the record names, in words ("Person · v1"). */
  labels: Record<string, string>
}

export type StartExecutionResult =
  /** `shown` and `values` are for the person who ran it, now: never recorded. */
  | { ok: true; execution: ExecutionView; shown: { stepId: string; data: Data }[]; values: RunResult['values'] }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'not_runnable'; problems: string[] }
  /** The Value was supplied for another Definition version than the Input expects now (`expected`). */
  | { ok: false; reason: 'stale_contract'; expected: DefinitionRef; label: string }
  /** The boundary refused the Value (acceptValue): why, in its structured terms. */
  | { ok: false; reason: 'rejected'; rejection: Rejection }

/** What a request to run supplies: a Value, and the exact Definition version it's supplied as. */
export interface SuppliedValue { definition: DefinitionRef; value: unknown; source: InputSource }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A request's `input`, as sent: exactly `{ definition: { id, version }, value }`. The Value itself is the boundary's to judge. */
export function parseSupplied(input: unknown): { definition: DefinitionRef; value: unknown } | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null
  const i = input as Record<string, unknown>
  if (Object.keys(i).sort().join() !== 'definition,value') return null
  const d = i.definition as Record<string, unknown> | null
  if (typeof d !== 'object' || d === null || Array.isArray(d) || Object.keys(d).sort().join() !== 'id,version') return null
  if (typeof d.id !== 'string' || !UUID.test(d.id) || typeof d.version !== 'number' || !Number.isSafeInteger(d.version) || d.version < 1) return null
  return { definition: { id: d.id, version: d.version }, value: i.value }
}

const refKey = (r: DefinitionRef) => `${r.id}@${r.version}`

async function standing(db: Queryable, userId: string, workspaceId: string): Promise<Standing | null> {
  if (!isOrbitId(workspaceId)) return null
  const [row] = await db<{ role: Role; owner: boolean }[]>`
    SELECT m.role, (w.owner_id = m.user_id) AS owner
    FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ${userId} AND w.id = ${workspaceId}`
  return row ? { userId, ...row } : null
}

/** Every Definition version a composition and its evidence name. */
function refsIn(run: readonly ExecutionStep[]): DefinitionRef[] {
  return run.flatMap((s) => [s.example, s.expects, s.mapping?.input, s.mapping?.output, s.input, s.output, ...(s.outcome.kind === 'not_attempted' && s.outcome.reason === 'contract_mismatch' ? [s.outcome.expected, s.outcome.actual] : [])])
    .filter((r): r is DefinitionRef => !!r)
}

interface ExecutionRow {
  id: string; workflowId: string; workflowName: string; revision: number; outcome: 'succeeded' | 'failed'
  startedAt: Date; finishedAt: Date; startedBy: string; byMember: boolean; byName: string | null
  composition: FrozenStep[]; steps: StepEvidence[]; saveId: string | null; savedAt: Date | null
}

const SELECT_EXECUTION = (db: Queryable) => db`
  SELECT e.id, e.workflow_id AS "workflowId", e.workflow_name AS "workflowName", e.workflow_revision AS revision, e.outcome,
    e.started_at AS "startedAt", e.finished_at AS "finishedAt", e.started_by AS "startedBy",
    (m.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName", e.composition, e.steps,
    e.save_id AS "saveId", s.saved_at AS "savedAt"
  FROM orbit.executions e
  LEFT JOIN orbit.workflow_saves s ON s.id = e.save_id
  JOIN orbit.users u ON u.id = e.started_by
  LEFT JOIN orbit.memberships m ON m.user_id = e.started_by AND m.workspace_id = e.workspace_id`

function summaryOf(row: ExecutionRow, viewerId: string): ExecutionSummary {
  const stopped = row.steps.findIndex((s) => s.outcome.kind !== 'succeeded')
  return {
    id: row.id,
    workflow: { id: row.workflowId, name: row.workflowName },
    revision: row.revision,
    save: row.saveId && row.savedAt ? { id: row.saveId, savedAt: row.savedAt.toISOString() } : null,
    outcome: row.outcome,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt.toISOString(),
    startedBy: { you: row.startedBy === viewerId, name: row.byMember ? row.byName : null },
    steps: { total: row.steps.length, succeeded: row.steps.filter((s) => s.outcome.kind === 'succeeded').length },
    stoppedAt: stopped >= 0 ? row.composition[stopped]?.title ?? null : null,
    inputSource: row.composition.find((s) => s.kind === 'input')?.source ?? null,
  }
}

async function viewOf(db: Queryable, workspaceId: string, row: ExecutionRow, viewerId: string): Promise<ExecutionView> {
  const run: ExecutionStep[] = row.composition.map((step, i) => {
    const { stepId: _id, ...evidence } = row.steps[i]!
    return { ...step, ...evidence }
  })
  const { label } = await workspaceVersions(db, workspaceId, refsIn(run))
  const labels = Object.fromEntries(refsIn(run).map((r) => [refKey(r), label(r)]))
  const [now] = await db<{ revision: number; name: string; saveId: string }[]>`
    SELECT d.revision, d.name, (SELECT s.id FROM orbit.workflow_saves s WHERE s.draft_id = d.id ORDER BY s.draft_revision DESC LIMIT 1) AS "saveId"
    FROM orbit.workflow_drafts d WHERE d.workflow_id = ${row.workflowId} AND d.workspace_id = ${workspaceId}`
  return { ...summaryOf(row, viewerId), now: now ?? null, run, labels }
}

/**
 * Runs a Workflow's saved draft now, for any member of its workspace, and records what happened.
 * Everything it runs is read in one snapshot (repeatable read), with the runner's membership locked
 * from the first statement until commit, and the record is written in the same transaction. Outsiders, other workspaces' Workflows and unknown ids are 'not_found'; a Workflow with
 * nothing to run ('not_runnable') is said as such and nothing is recorded.
 */
export async function startExecution(db: Db, userId: string, workspaceId: string, workflowId: string, supplied: SuppliedValue): Promise<StartExecutionResult> {
  if (!isOrbitId(workflowId)) return { ok: false, reason: 'not_found' }
  // A failed attempt committed nothing and ran nothing outside this process, so starting again is safe.
  for (let attempt = 1; ; attempt++) {
    try {
      return await runOnce(db, userId, workspaceId, workflowId, supplied)
    } catch (error) {
      if (attempt >= ATTEMPTS || (error as { code?: string }).code !== SERIALIZATION_FAILURE) throw error
    }
  }
}

const ATTEMPTS = 3
const SERIALIZATION_FAILURE = '40001'

async function runOnce(db: Db, userId: string, workspaceId: string, workflowId: string, supplied: SuppliedValue): Promise<StartExecutionResult> {
  return db.begin('isolation level repeatable read', async (tx): Promise<StartExecutionResult> => {
    const actor = await lockStanding(tx, userId, workspaceId) // held until the run is recorded
    if (!actor) return { ok: false, reason: 'not_found' }
    const frozen = await freezeWorkflow(tx, workspaceId, workflowId, supplied.source)
    if (!frozen.ok) return frozen
    // Supplied for what the Input expects now, or refused: never judged against another version.
    if (!sameDefinition(supplied.definition, frozen.expects)) return { ok: false, reason: 'stale_contract', expected: refOf(frozen.expects), label: frozen.label(frozen.expects) }
    // The boundary accepts the Value, or says why not; a refused Value never starts a run.
    const accepted = acceptValue(frozen.expects, supplied.value, frozen.resolve)
    if (!accepted.ok) return { ok: false, reason: 'rejected', rejection: accepted.rejection }
    const result = runComposition(frozen.composition, { resolve: frozen.resolve, start: accepted.value, properties: frozen.properties })
    // Recorded as theirs, in their workspace: the same snapshot, the membership still locked (not a fresh check).
    const id = await recordExecution(tx, userId, workspaceId, workflowId, frozen, result)
    if (!id) return { ok: false, reason: 'not_found' }
    const [row] = await tx<ExecutionRow[]>`${SELECT_EXECUTION(tx)} WHERE e.id = ${id}`
    return { ok: true, execution: await viewOf(tx, workspaceId, row!, userId), shown: result.shown.map((s) => ({ stepId: s.stepId, data: s.data })), values: result.values }
  })
}

/** A Workflow's saved draft, frozen for running: exactly what would run now, as the caller's snapshot sees it. */
export type Frozen =
  | {
    ok: true
    /** The saved draft's revision and name. */
    revision: number
    name: string
    /** The exact Definition version its Input expects. */
    expects: DefinitionRef
    /** Each step on its path, in order, with exactly what it is (references only). */
    composition: FrozenStep[]
    /** Exactly this workspace's Definition versions, and their names in words. */
    resolve: Resolve
    label: (ref: DefinitionRef) => string
    /** An applied Mapping version's properties (immutable), by its identity. */
    properties: (mapping: AppliedMapping) => readonly MappingProperty[] | null
  }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'not_runnable'; problems: string[] }

/** One Transform step's applied Mapping version, with its contracts and (immutable) properties. */
export interface AppliedMappingRow { stepId: string; mappingId: string; version: number; inputId: string; inputVersion: number; outputId: string; outputVersion: number; properties: MappingProperty[] }

/**
 * Each Transform step's applied Mapping version in a Workflow, in the caller's transaction: what runs
 * (freezeWorkflow), never a draft. Reads only; checks no one's standing (the caller does).
 */
export async function readAppliedMappings(tx: Queryable, workspaceId: string, workflowId: string): Promise<AppliedMappingRow[]> {
  if (!isOrbitId(workflowId)) return []
  return tx<AppliedMappingRow[]>`
    SELECT c.step_id AS "stepId", c.applied_mapping_id AS "mappingId", c.applied_version AS version,
      mp.input_definition_id AS "inputId", mp.input_version AS "inputVersion",
      mp.output_definition_id AS "outputId", mp.output_version AS "outputVersion", v.properties
    FROM orbit.transform_configurations c
    JOIN orbit.mappings mp ON mp.id = c.applied_mapping_id AND mp.workspace_id = c.workspace_id
    JOIN orbit.mapping_versions v ON v.mapping_id = c.applied_mapping_id AND v.version = c.applied_version
    WHERE c.workspace_id = ${workspaceId} AND c.workflow_id = ${workflowId}`
}

/**
 * Freezes a Workflow's saved draft for running, in the caller's transaction (one snapshot): its path
 * from its Input along its connections, each step with exactly what it is: its Feature version, the
 * Mapping version a Transform step has applied (never its draft), and how its Input's Value is
 * supplied (`source`). Not this workspace's, or unknown: 'not_found'. Nothing to run: 'not_runnable',
 * with why. Reads only; checks no one's standing (the caller does).
 */
export async function freezeWorkflow(tx: Queryable, workspaceId: string, workflowId: string, source: InputSource): Promise<Frozen> {
  if (!isOrbitId(workflowId)) return { ok: false, reason: 'not_found' }
  const [draft] = await tx<{ revision: number; name: string; graph: WorkflowGraph }[]>`
    SELECT d.revision, d.name, d.graph
    FROM orbit.workflows wf JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
    WHERE wf.id = ${workflowId} AND wf.workspace_id = ${workspaceId}`
  if (!draft) return { ok: false, reason: 'not_found' }

  // What runs: from its Input, along its connections, as saved.
  const entry = workflowEntry(draft.graph)
  const path = pathFrom(draft.graph)
  if (!entry || !path.length) return { ok: false, reason: 'not_runnable', problems: ['This Workflow has no Input to start from. Add one in the Designer and save it.'] }
  if (!entry.definition) return { ok: false, reason: 'not_runnable', problems: ['Its Input doesn’t say what it starts with yet. Choose a Definition in the Designer and save it.'] }
  if (path.length < 2) return { ok: false, reason: 'not_runnable', problems: ['Nothing is connected after its Input yet. Connect a step to it in the Designer and save it.'] }
  const expects = entry.definition

  // Each Transform step's applied Mapping version: what runs, never its draft.
  const applied = await readAppliedMappings(tx, workspaceId, workflowId)
  const appliedTo = new Map(applied.map((a) => [a.stepId, a]))

  // The frozen composition: each step on the path, with exactly what it was. The start is the Input
  // (Example data not yet turned into one runs as the Input it is: inputFromExample).
  const composition: FrozenStep[] = path.map((id) => {
    const step = draft.graph.steps.find((s) => s.id === id)!
    if (step.kind !== 'feature') return { id, kind: 'input', title: 'Input', expects: refOf(expects), source }
    const feature = { id: step.feature.id, version: step.feature.version }
    if (!mappingImplementationFor(feature)) return { id, kind: 'feature', title: stepTitle(step), feature }
    const a = appliedTo.get(id)
    const mapping: AppliedMapping | null = a ? { mappingId: a.mappingId, version: a.version, input: { id: a.inputId, version: a.inputVersion }, output: { id: a.outputId, version: a.outputVersion } } : null
    return { id, kind: 'feature', title: stepTitle(step), feature, mapping }
  })

  const refs = [expects, ...applied.flatMap((a) => [{ id: a.inputId, version: a.inputVersion }, { id: a.outputId, version: a.outputVersion }])]
  const { resolve, label } = await workspaceVersions(tx, workspaceId, refs)
  return {
    ok: true, revision: draft.revision, name: draft.name, expects: refOf(expects), composition, resolve, label,
    properties: (m) => applied.find((a) => a.mappingId === m.mappingId && a.version === m.version)?.properties ?? null,
  }
}

/**
 * Records a run of a frozen Workflow as the runner's, in their workspace, in the caller's transaction
 * (the same snapshot, their membership still locked: not a fresh check). Its composition and evidence
 * only: never a Value. The run's id, or null when the runner isn't a member.
 */
export async function recordExecution(tx: Queryable, userId: string, workspaceId: string, workflowId: string, frozen: Extract<Frozen, { ok: true }>, result: RunResult): Promise<string | null> {
  const json = (value: unknown) => tx.json(JSON.parse(JSON.stringify(value)))
  const [made] = await tx<{ id: string }[]>`
    INSERT INTO orbit.executions (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps)
    SELECT m.workspace_id, ${workflowId}, ${frozen.revision}, ${frozen.name}, m.user_id, ${result.outcome}, ${json(frozen.composition)}, ${json(result.steps)}
    FROM orbit.memberships m WHERE m.user_id = ${userId} AND m.workspace_id = ${workspaceId}
    RETURNING id`
  return made?.id ?? null
}

/**
 * This workspace's runs, newest first (EXECUTIONS_SHOWN of them), for any member; null for anyone else.
 * With `workflowId`, only that Workflow's runs (none, for a Workflow that isn't this workspace's).
 */
export async function listExecutions(db: Db, userId: string, workspaceId: string, workflowId?: string): Promise<{ executions: ExecutionSummary[] } | null> {
  return db.begin('isolation level repeatable read read only', (tx) => readExecutions(tx, userId, workspaceId, workflowId))
}

/** listExecutions, in the caller's snapshot: what people's pages show is exactly what assistants read. */
export async function readExecutions(tx: Queryable, userId: string, workspaceId: string, workflowId?: string): Promise<{ executions: ExecutionSummary[] } | null> {
  const actor = await standing(tx, userId, workspaceId)
  if (!actor) return null
  const only = workflowId ? tx`AND e.workflow_id = ${workflowId}` : tx``
  const rows = await tx<ExecutionRow[]>`${SELECT_EXECUTION(tx)} WHERE e.workspace_id = ${workspaceId} ${only} ORDER BY e.started_at DESC, e.id DESC LIMIT ${EXECUTIONS_SHOWN}`
  return { executions: rows.map((r) => summaryOf(r, userId)) }
}

/** One run, as recorded, for any member of its workspace; null for anyone else, another workspace's or an unknown id. */
export async function getExecution(db: Db, userId: string, workspaceId: string, executionId: string): Promise<ExecutionView | null> {
  return db.begin('isolation level repeatable read read only', (tx) => readExecution(tx, userId, workspaceId, executionId))
}

/** getExecution, in the caller's snapshot: what people's pages show is exactly what assistants read. */
export async function readExecution(tx: Queryable, userId: string, workspaceId: string, executionId: string): Promise<ExecutionView | null> {
  if (!isOrbitId(executionId)) return null
  const actor = await standing(tx, userId, workspaceId)
  if (!actor) return null
  const [row] = await tx<ExecutionRow[]>`${SELECT_EXECUTION(tx)} WHERE e.id = ${executionId} AND e.workspace_id = ${workspaceId}`
  return row ? viewOf(tx, workspaceId, row, userId) : null
}
