import type { DefinitionRef } from '#shared/features/definitions'
import { type Expectation, type TestCaseContent, parseTestCaseContent, sameTestCase } from '#shared/features/testCases'
import { SQL_MAY, type Standing, mayEditWorkflowDraft } from './authority'
import type { Db, Queryable } from './db'
import { consumeSuggestion, holdSuggestion } from './testCaseSuggestions'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Test cases (migration 023; docs/domain/test-cases.md): a Workflow's Test suite is its Test cases, each
 * a permanent identity with immutable revisions numbered from 1. The current revision is the latest.
 * Each save says which revision it was edited from, and only a save from the current one that changes
 * something makes the next: a stale save is refused, never merged or written over someone else's.
 * Nothing here touches the Workflow's draft: its composition and revision never change.
 *
 * Who may: every member may see every Test case and its Input; whoever may change the Workflow's draft
 * (its maker while they belong, the owner and stewards: mayEditWorkflowDraft) may make Test cases and
 * save revisions. Checked here before writing, with the actor's standing locked until commit, and again
 * inside the statement that writes. The database holds the integrity: one workspace, an exact Definition
 * version that exists, the first revision made with its identity, revisions in sequence, each changing
 * something, none ever changed.
 */

/** Who saved something: you, or their name while they still belong to the workspace (null otherwise, or when they gave none). */
export interface TestCaseAuthor {
  you: boolean
  name: string | null
}

/** One revision, as saved: what it holds, who saved it and when. */
export interface TestCaseRevisionView extends TestCaseContent {
  revision: number
  author: TestCaseAuthor
  createdAt: string
}

/** One Test case in its Workflow's suite, as its current revision has it (its Value apart: see the detail). */
export interface TestCaseSummary {
  id: string
  name: string
  revision: number
  definition: DefinitionRef
  expectation: Expectation
  updatedAt: string
  updatedBy: TestCaseAuthor
}

export interface TestSuite {
  /** Every Test case of the Workflow, oldest first (the order they were made in). */
  testCases: TestCaseSummary[]
  /** Whether the asking person may make Test cases here (mayEditWorkflowDraft). */
  mayEdit: boolean
}

export interface TestCaseDetail {
  id: string
  workflowId: string
  createdAt: string
  createdBy: TestCaseAuthor
  /** The latest saved revision. */
  current: TestCaseRevisionView
  /** Whether the asking person may save new revisions (mayEditWorkflowDraft). */
  mayEdit: boolean
}

export type TestCaseProblem = { reason: 'invalid_test_case'; problems: string[] }

export type CreateTestCaseResult =
  | { ok: true; testCase: TestCaseDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & TestCaseProblem)
  /** Made from a suggestion that isn't waiting for the person any more (added already, or dismissed): nothing was made. */
  | { ok: false; reason: 'suggestion_gone'; problems: string[] }

export type SaveTestCaseResult =
  /** Saved (`changed`: a new revision), or exactly what's current already (no new revision). */
  | { ok: true; changed: boolean; testCase: TestCaseDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & TestCaseProblem)
  | { ok: false; reason: 'invalid_base'; problems: string[] }
  /** Edited from an earlier revision than the current one (`latest`): refused; nothing saved, merged or written over. */
  | { ok: false; reason: 'stale'; latest: number; problems: string[] }

const UNIQUE_VIOLATION = '23505'
const INTEGRITY = '23000'
/** The advisory lock saves of one Test case take turns on: this, then its id. */
export const TEST_CASE_LOCK = 'orbit.test-case:'
function raced(e: unknown): boolean {
  const { code, message } = (e ?? {}) as { code?: string; message?: string }
  return code === UNIQUE_VIOLATION || (code === INTEGRITY && /the next revision is/.test(message ?? ''))
}
export const staleTestCaseWords = (basedOn: number, latest: number) =>
  `Revision ${latest} of this Test case was saved while you were editing revision ${basedOn}. Nothing of yours was saved, and your changes are still here.`
const NOT_THIS_WORKSPACES = 'That Definition version isn’t one of this workspace’s.'
export const SUGGESTION_GONE_WORDS = 'This suggestion isn’t waiting any more: it was added to the suite or dismissed. Nothing was saved.'

const author = (row: { by: string; byMember: boolean; byName: string | null }, viewerId: string): TestCaseAuthor =>
  ({ you: row.by === viewerId, name: row.byMember ? row.byName : null })

/** The asking person's standing here (not locked), or null when they don't belong. */
async function standing(db: Queryable, userId: string, workspaceId: string): Promise<Standing | null> {
  if (!isOrbitId(workspaceId)) return null
  const [row] = await db<{ role: Role; owner: boolean }[]>`
    SELECT m.role, (w.owner_id = m.user_id) AS owner
    FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ${userId} AND w.id = ${workspaceId}`
  return row ? { userId, ...row } : null
}

/** The Workflow (this workspace's), with who made it; null when it isn't here. */
async function workflowOf(db: Queryable, workspaceId: string, workflowId: string): Promise<{ createdBy: string } | null> {
  if (!isOrbitId(workflowId)) return null
  const [row] = await db<{ createdBy: string }[]>`
    SELECT created_by AS "createdBy" FROM orbit.workflows WHERE id = ${workflowId} AND workspace_id = ${workspaceId}`
  return row ?? null
}

/** Whether an exact Definition version is this workspace's. */
async function isThisWorkspaces(db: Queryable, workspaceId: string, definition: DefinitionRef): Promise<boolean> {
  const [row] = await db<{ found: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM orbit.definition_versions
      WHERE workspace_id = ${workspaceId} AND definition_id = ${definition.id} AND version = ${definition.version}) AS found`
  return !!row?.found
}

const asJsonb = (value: unknown) => JSON.stringify(value)

interface RevisionRow {
  testCaseId: string; revision: number; name: string; definitionId: string; definitionVersion: number
  value: unknown; expectation: Expectation; createdAt: Date; by: string; byMember: boolean; byName: string | null
}
/** The current revision of each of the Workflow's Test cases (or of one), with who saved it. */
async function currentRevisions(db: Queryable, workspaceId: string, workflowId: string, only: string | null, withValue: boolean): Promise<RevisionRow[]> {
  return db<RevisionRow[]>`
    SELECT r.test_case_id AS "testCaseId", r.revision, r.name, r.input_definition_id AS "definitionId",
      r.input_definition_version AS "definitionVersion", ${withValue ? db`r.input_value` : db`NULL::jsonb`} AS value, r.expectation,
      r.created_at AS "createdAt", r.created_by AS by, (cm.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName"
    FROM orbit.test_cases t
    JOIN LATERAL (
      SELECT * FROM orbit.test_case_revisions x WHERE x.test_case_id = t.id AND x.workspace_id = t.workspace_id
      ORDER BY x.revision DESC LIMIT 1
    ) r ON true
    JOIN orbit.users u ON u.id = r.created_by
    LEFT JOIN orbit.memberships cm ON cm.user_id = r.created_by AND cm.workspace_id = t.workspace_id
    WHERE t.workspace_id = ${workspaceId} AND t.workflow_id = ${workflowId} ${only ? db`AND t.id = ${only}` : db``}
    ORDER BY t.created_at, t.id`
}

/** A Workflow's Test suite, for a member of its workspace; null for anyone else, or a Workflow that isn't here. */
export async function listTestCases(db: Db, userId: string, workspaceId: string, workflowId: string): Promise<TestSuite | null> {
  return db.begin('isolation level repeatable read read only', (tx) => readTestSuite(tx, userId, workspaceId, workflowId))
}

/** listTestCases, in the caller's snapshot (its pages and assistants read the same): never a Test case's Value. */
export async function readTestSuite(tx: Queryable, userId: string, workspaceId: string, workflowId: string): Promise<TestSuite | null> {
  const actor = await standing(tx, userId, workspaceId)
  if (!actor) return null
  const workflow = await workflowOf(tx, workspaceId, workflowId)
  if (!workflow) return null
  const rows = await currentRevisions(tx, workspaceId, workflowId, null, false)
  return {
    testCases: rows.map((r) => ({
      id: r.testCaseId, name: r.name, revision: r.revision, definition: { id: r.definitionId, version: r.definitionVersion },
      expectation: r.expectation, updatedAt: r.createdAt.toISOString(), updatedBy: author(r, userId),
    })),
    mayEdit: mayEditWorkflowDraft(actor, workflow.createdBy),
  }
}

async function readTestCase(db: Queryable, actor: Standing, workspaceId: string, workflowId: string, testCaseId: string): Promise<TestCaseDetail | null> {
  if (!isOrbitId(testCaseId)) return null
  const workflow = await workflowOf(db, workspaceId, workflowId)
  if (!workflow) return null
  const [made] = await db<{ createdAt: Date; by: string; byMember: boolean; byName: string | null }[]>`
    SELECT t.created_at AS "createdAt", t.created_by AS by, (cm.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName"
    FROM orbit.test_cases t
    JOIN orbit.users u ON u.id = t.created_by
    LEFT JOIN orbit.memberships cm ON cm.user_id = t.created_by AND cm.workspace_id = t.workspace_id
    WHERE t.id = ${testCaseId} AND t.workspace_id = ${workspaceId} AND t.workflow_id = ${workflowId}`
  if (!made) return null
  const [r] = await currentRevisions(db, workspaceId, workflowId, testCaseId, true)
  if (!r) return null
  return {
    id: testCaseId,
    workflowId,
    createdAt: made.createdAt.toISOString(),
    createdBy: author(made, actor.userId),
    current: {
      revision: r.revision, name: r.name, input: { definition: { id: r.definitionId, version: r.definitionVersion }, value: r.value },
      expectation: r.expectation, author: author(r, actor.userId), createdAt: r.createdAt.toISOString(),
    },
    mayEdit: mayEditWorkflowDraft(actor, workflow.createdBy),
  }
}

/** One Test case, for a member of its workspace; null for anyone else, or one that isn't this Workflow's. */
export async function getTestCase(db: Db, userId: string, workspaceId: string, workflowId: string, testCaseId: string): Promise<TestCaseDetail | null> {
  if (!isOrbitId(testCaseId) || !isOrbitId(workflowId)) return null
  return db.begin('isolation level repeatable read read only', async (tx) => {
    const actor = await standing(tx, userId, workspaceId)
    if (!actor) return null
    return readTestCase(tx, actor, workspaceId, workflowId, testCaseId)
  })
}

/**
 * Makes a Test case for a Workflow with its first revision, together, for whoever may change the
 * Workflow's draft. The database issues the identity, the revision's time and checks everything it
 * holds. Outsiders, unknown Workflows and other workspaces' learn nothing ('not_found'); others,
 * 'forbidden'. The Workflow itself is never written.
 *
 * Adding one of the person's own suggestions to the suite (`suggestion`, its id): the Test case is made
 * from what they send (the suggestion as they've reviewed it, changed or not), as theirs, and the
 * suggestion is removed in the same transaction. It takes turns with any other add or dismissal of that
 * suggestion: one that isn't waiting any more makes nothing ('suggestion_gone'), so a second click or a
 * second tab never makes a second Test case. Anything refused keeps the suggestion waiting.
 */
export async function createTestCase(
  db: Db, actorId: string, workspaceId: string, workflowId: string, input: { name?: unknown; input?: unknown; expectation?: unknown; suggestion?: unknown },
): Promise<CreateTestCaseResult> {
  const parsed = parseTestCaseContent(input)
  if (!parsed.ok) return { ok: false, reason: 'invalid_test_case', problems: parsed.problems }
  if (!isOrbitId(workflowId)) return { ok: false, reason: 'not_found' }
  const suggestion = input.suggestion
  if (suggestion !== undefined && (typeof suggestion !== 'string' || !isOrbitId(suggestion))) return { ok: false, reason: 'suggestion_gone', problems: [SUGGESTION_GONE_WORDS] }
  const { name, input: given, expectation } = parsed.value
  return db.begin(async (tx): Promise<CreateTestCaseResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    const workflow = await workflowOf(tx, workspaceId, workflowId)
    if (!workflow) return { ok: false, reason: 'not_found' }
    if (!mayEditWorkflowDraft(actor, workflow.createdBy)) return { ok: false, reason: 'forbidden' }
    if (!(await isThisWorkspaces(tx, workspaceId, given.definition))) return { ok: false, reason: 'invalid_test_case', problems: [NOT_THIS_WORKSPACES] }
    if (suggestion !== undefined && !(await holdSuggestion(tx, actorId, workspaceId, workflowId, suggestion))) {
      return { ok: false, reason: 'suggestion_gone', problems: [SUGGESTION_GONE_WORDS] }
    }
    const [made] = await tx<{ id: string }[]>`
      INSERT INTO orbit.test_cases (workspace_id, workflow_id, created_by)
      SELECT w.id, wf.id, m.user_id
      FROM orbit.workflows wf
      JOIN orbit.workspaces w ON w.id = wf.workspace_id
      JOIN orbit.memberships m ON m.workspace_id = w.id
      WHERE wf.id = ${workflowId} AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.editWorkflowDraft)}
      RETURNING id`
    if (!made) return { ok: false, reason: 'forbidden' }
    await tx`
      INSERT INTO orbit.test_case_revisions (test_case_id, workspace_id, revision, name, input_definition_id, input_definition_version, input_value, expectation, created_by)
      VALUES (${made.id}, ${workspaceId}, 1, ${name}, ${given.definition.id}, ${given.definition.version}, ${asJsonb(given.value)}::text::jsonb, ${asJsonb(expectation)}::text::jsonb, ${actorId})`
    // Held since before the Test case was made, so it's still there: removed now, with it.
    if (suggestion !== undefined && !(await consumeSuggestion(tx, actorId, workspaceId, workflowId, suggestion))) throw new Error('A held suggestion was gone')
    return { ok: true, testCase: (await readTestCase(tx, actor, workspaceId, workflowId, made.id))! }
  })
}

/**
 * Saves a new revision of a Test case, edited from revision `basedOn`: its whole name, Input and
 * expectation, as sent. Within one transaction, with the actor's standing locked, the server decides:
 *   - edited from an earlier revision than the current one: 'stale', with the current revision.
 *     Nothing is saved, merged or written over: the person decides what to do with their work.
 *   - exactly what's current already: saved, unchanged. No revision is made for nothing.
 *   - otherwise: revision current + 1, recorded as theirs, at the database's time.
 * Saves of one Test case take turns (a transaction-scoped advisory lock on its identity): two saves from
 * the same revision at once make one next revision, and the other, once it's its turn, finds itself
 * 'stale'. Should anything still race past that, the database's own sequence refuses the second, and
 * it's answered as 'stale' too. Outsiders, unknown ids and other Workflows' are 'not_found'; others
 * who may not change the Workflow, 'forbidden'.
 */
export async function saveTestCase(
  db: Db, actorId: string, workspaceId: string, workflowId: string, testCaseId: string,
  input: { basedOn?: unknown; name?: unknown; input?: unknown; expectation?: unknown },
): Promise<SaveTestCaseResult> {
  const base = input.basedOn
  if (typeof base !== 'number' || !Number.isSafeInteger(base) || base < 1) return { ok: false, reason: 'invalid_base', problems: ['Say which revision this was edited from.'] }
  const parsed = parseTestCaseContent(input)
  if (!parsed.ok) return { ok: false, reason: 'invalid_test_case', problems: parsed.problems }
  if (!isOrbitId(testCaseId) || !isOrbitId(workflowId)) return { ok: false, reason: 'not_found' }
  const basedOn = base
  const { name, input: given, expectation } = parsed.value
  try {
    return await db.begin(async (tx): Promise<SaveTestCaseResult> => {
      const actor = await lockStanding(tx, actorId, workspaceId)
      if (!actor) return { ok: false, reason: 'not_found' }
      await tx`SELECT pg_advisory_xact_lock(hashtext(${TEST_CASE_LOCK + testCaseId}))`
      const workflow = await workflowOf(tx, workspaceId, workflowId)
      if (!workflow) return { ok: false, reason: 'not_found' }
      const [current] = await currentRevisions(tx, workspaceId, workflowId, testCaseId, true)
      if (!current) return { ok: false, reason: 'not_found' }
      if (!mayEditWorkflowDraft(actor, workflow.createdBy)) return { ok: false, reason: 'forbidden' }
      if (basedOn > current.revision) return { ok: false, reason: 'invalid_base', problems: [`This Test case has no revision ${basedOn} to edit from.`] }
      if (basedOn < current.revision) return { ok: false, reason: 'stale', latest: current.revision, problems: [staleTestCaseWords(basedOn, current.revision)] }
      const now: TestCaseContent = { name: current.name, input: { definition: { id: current.definitionId, version: current.definitionVersion }, value: current.value }, expectation: current.expectation }
      if (sameTestCase(now, parsed.value)) return { ok: true, changed: false, testCase: (await readTestCase(tx, actor, workspaceId, workflowId, testCaseId))! }
      if (!(await isThisWorkspaces(tx, workspaceId, given.definition))) return { ok: false, reason: 'invalid_test_case', problems: [NOT_THIS_WORKSPACES] }
      const [saved] = await tx<{ revision: number }[]>`
        INSERT INTO orbit.test_case_revisions (test_case_id, workspace_id, revision, name, input_definition_id, input_definition_version, input_value, expectation, created_by)
        SELECT t.id, t.workspace_id, ${basedOn + 1}, ${name}, ${given.definition.id}, ${given.definition.version}, ${asJsonb(given.value)}::text::jsonb, ${asJsonb(expectation)}::text::jsonb, m.user_id
        FROM orbit.test_cases t
        JOIN orbit.workflows wf ON wf.id = t.workflow_id AND wf.workspace_id = t.workspace_id
        JOIN orbit.workspaces w ON w.id = t.workspace_id
        JOIN orbit.memberships m ON m.workspace_id = w.id
        WHERE t.id = ${testCaseId} AND wf.id = ${workflowId} AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.editWorkflowDraft)}
        RETURNING revision`
      if (!saved) return { ok: false, reason: 'forbidden' }
      return { ok: true, changed: true, testCase: (await readTestCase(tx, actor, workspaceId, workflowId, testCaseId))! }
    })
  } catch (e) {
    // Another save of the same next revision landed first (the primary key, or the sequence): this one is stale.
    if (!raced(e)) throw e
    const [latest] = await db<{ revision: number }[]>`
      SELECT max(revision)::int AS revision FROM orbit.test_case_revisions WHERE test_case_id = ${testCaseId} AND workspace_id = ${workspaceId}`
    const now = latest?.revision ?? basedOn + 1
    return { ok: false, reason: 'stale', latest: now, problems: [staleTestCaseWords(basedOn, now)] }
  }
}
