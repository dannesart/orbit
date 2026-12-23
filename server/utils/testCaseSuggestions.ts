import type { DefinitionRef } from '#shared/features/definitions'
import { utf8Bytes } from '#shared/features/exactJson'
import { type Expectation, parseTestCaseContent } from '#shared/features/testCases'
import type { WorkflowGraph } from '#shared/features/workflowGraph'
import { identityForHost } from '../assistant/config'
import { LIVE_CONNECTION, assistantWorkspaceAuthority } from './assistant-authority'
import { SQL_MAY, SQL_MAY_USE_ASSISTANT_CAPABILITY, type Standing, mayEditWorkflowDraft } from './authority'
import type { Db, Queryable } from './db'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Test case suggestions (Mission 10.2, migration 026; docs/domain/test-cases.md, assistant-authority.md):
 * Test cases a person's connected assistant prepared for a Workflow, waiting for that person to review in
 * Orbit. A suggestion is not a Test case: no suite, run or judgement reads it, so it can't be run, counted
 * or judged. It's private: only its person sees it, adds it to the suite (createTestCase with
 * `suggestion`: the Test case is theirs, made in the same transaction that removes the suggestion) or
 * dismisses it. It's kept exactly as made; the editor is where it's changed.
 *
 * Making one (an assistant, Suggest Test cases): every authority condition at that moment, in one
 * transaction (assistantWorkspaceAuthority: a live connection, membership, the workspace's policy, the
 * person's workspace access including Test case suggestions: its consent record), and the person may write this Workflow's Test
 * cases themselves (mayEditWorkflowDraft): checked first, and again inside the statement that writes.
 * Checked as a Test case revision is (parseTestCaseContent, an exact Definition version of this
 * workspace's), at most SUGGESTION_MAX_BYTES as compact JSON, at most SUGGESTIONS_WAITING_MAX waiting per
 * person and Workflow. Safe to retry: makers for one person and Workflow take turns, and an identical one
 * already waiting is answered as it is, never made twice. It records what the Workflow's Input started
 * with then, so a later change can be explained at review: the suggestion itself is never retargeted.
 */

export const SUGGESTION_MAX_BYTES = 64 * 1024
export const SUGGESTIONS_WAITING_MAX = 20
/** The advisory lock makers for one person and Workflow take turns on (with migration 026's check): this, then person:Workflow. */
export const SUGGESTIONS_LOCK = 'orbit.test-case-suggestions:'
/** The advisory lock adding or dismissing one suggestion takes turns on: this, then its id. */
export const SUGGESTION_LOCK = 'orbit.test-case-suggestion:'
const CAPABILITY = 'suggest_test_cases' as const

/** The Workflow's Input when the suggestion was made, and now, when they differ (never applied to the suggestion). */
export interface SuggestionInputChange {
  then: DefinitionRef | null
  now: DefinitionRef | null
}

/** One suggestion waiting for its person, as the suite lists it (its Value apart: see the detail). */
export interface TestCaseSuggestionSummary {
  id: string
  name: string
  /** The exact Definition version its Input gives, as suggested. */
  definition: DefinitionRef
  expectation: Expectation
  suggestedAt: string
  /** The assistant that suggested it, as Orbit names it (e.g. "Claude"). */
  suggestedBy: string
  /** The Workflow's Input has changed since it was suggested: what it was then and is now. Null when it hasn't. */
  inputChanged: SuggestionInputChange | null
}

export interface TestCaseSuggestionList {
  suggestions: TestCaseSuggestionSummary[]
}

export interface TestCaseSuggestionDetail extends TestCaseSuggestionSummary {
  workflowId: string
  /** The Value its Input gives, exactly as suggested. */
  value: unknown
  /** Whether the person may add it to the suite now (mayEditWorkflowDraft). */
  mayAdd: boolean
}

/** Who suggests: the assistant behind a person's live connection (the MCP gate's principal). */
export interface SuggestingAssistant {
  issuer: string
  grantId: string
  userId: string
}

export type SuggestTestCaseResult =
  /** Waiting for the person (`alreadyWaiting`: an identical one already was; nothing new was made). `waiting`: how many wait in this Workflow. */
  | { ok: true; suggestion: { id: string; name: string }; alreadyWaiting: boolean; waiting: number }
  /** The assistant may not suggest in this workspace now, or it doesn't exist (the same answer for both). */
  | { ok: false; reason: 'not_available' }
  /** The Workflow isn't in this workspace, or its person may not write its Test cases (the same answer for both). */
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'invalid_test_case'; problems: string[] }
  | { ok: false; reason: 'too_large' }
  | { ok: false; reason: 'too_many'; waiting: number }

const NOT_THIS_WORKSPACES = 'That Definition version isn’t one of this workspace’s.'
const UNIQUE_VIOLATION = '23505'
const asJsonb = (value: unknown) => JSON.stringify(value)
const refOf = (id: string | null, version: number | null): DefinitionRef | null => (id && version ? { id, version } : null)
const sameRef = (a: DefinitionRef | null, b: DefinitionRef | null) => (a?.id ?? null) === (b?.id ?? null) && (a?.version ?? null) === (b?.version ?? null)

/** What a Workflow's Input starts with, in its saved draft: an exact Definition version, or null while it has none. */
export function workflowInputOf(graph: WorkflowGraph): DefinitionRef | null {
  const step = graph.steps.find((s) => s.kind === 'input')
  return step?.kind === 'input' && step.definition ? { id: step.definition.id, version: step.definition.version } : null
}

/** The Workflow (this workspace's): who made it, and what its saved draft's Input starts with now. Null when it isn't here. */
async function workflowNow(db: Queryable, workspaceId: string, workflowId: string): Promise<{ createdBy: string; input: DefinitionRef | null } | null> {
  if (!isOrbitId(workflowId)) return null
  const [row] = await db<{ createdBy: string; graph: WorkflowGraph }[]>`
    SELECT wf.created_by AS "createdBy", d.graph
      FROM orbit.workflows wf
      JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
     WHERE wf.id = ${workflowId} AND wf.workspace_id = ${workspaceId}`
  return row ? { createdBy: row.createdBy, input: workflowInputOf(row.graph) } : null
}

/** The asking person's standing here (not locked), or null when they don't belong. */
async function standing(db: Queryable, userId: string, workspaceId: string): Promise<Standing | null> {
  if (!isOrbitId(workspaceId)) return null
  const [row] = await db<{ role: Role; owner: boolean }[]>`
    SELECT m.role, (w.owner_id = m.user_id) AS owner
      FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
     WHERE m.user_id = ${userId} AND w.id = ${workspaceId}`
  return row ? { userId, ...row } : null
}

interface SuggestionRow {
  id: string; name: string; definitionId: string; definitionVersion: number; value: unknown; expectation: Expectation
  thenId: string | null; thenVersion: number | null; createdAt: Date; clientHost: string
}
/** The person's suggestions waiting in a Workflow (or one of them), oldest first, with the assistant that made each. */
async function waiting(db: Queryable, userId: string, workspaceId: string, workflowId: string, only: string | null, withValue: boolean): Promise<SuggestionRow[]> {
  return db<SuggestionRow[]>`
    SELECT t.id, t.name, t.input_definition_id AS "definitionId", t.input_definition_version AS "definitionVersion",
      ${withValue ? db`t.input_value` : db`NULL::jsonb`} AS value, t.expectation,
      t.prepared_for_definition_id AS "thenId", t.prepared_for_definition_version AS "thenVersion",
      t.created_at AS "createdAt", c.client_host AS "clientHost"
      FROM orbit.test_case_suggestions t
      JOIN orbit.assistant_workspace_participations a ON a.id = t.participation_id
      JOIN orbit.assistant_connections c ON c.id = a.connection_id
     WHERE t.workspace_id = ${workspaceId} AND t.workflow_id = ${workflowId} AND t.user_id = ${userId}
       ${only ? db`AND t.id = ${only}` : db``}
     ORDER BY t.created_at, t.id`
}

function summary(r: SuggestionRow, inputNow: DefinitionRef | null): TestCaseSuggestionSummary {
  const then = refOf(r.thenId, r.thenVersion)
  return {
    id: r.id,
    name: r.name,
    definition: { id: r.definitionId, version: r.definitionVersion },
    expectation: r.expectation,
    suggestedAt: r.createdAt.toISOString(),
    suggestedBy: identityForHost(r.clientHost).name,
    inputChanged: sameRef(then, inputNow) ? null : { then, now: inputNow },
  }
}

/** The person's own suggestions waiting in a Workflow, oldest first; null for anyone not a member, or a Workflow that isn't here. Never their Values. */
export async function listTestCaseSuggestions(db: Db, userId: string, workspaceId: string, workflowId: string): Promise<TestCaseSuggestionList | null> {
  if (!isOrbitId(workflowId)) return null
  return db.begin('isolation level repeatable read read only', async (tx) => {
    if (!(await standing(tx, userId, workspaceId))) return null
    const workflow = await workflowNow(tx, workspaceId, workflowId)
    if (!workflow) return null
    return { suggestions: (await waiting(tx, userId, workspaceId, workflowId, null, false)).map((r) => summary(r, workflow.input)) }
  })
}

/** One of the person's own suggestions, with its Value; null for anyone else's, one no longer waiting, or a Workflow that isn't here. */
export async function getTestCaseSuggestion(db: Db, userId: string, workspaceId: string, workflowId: string, suggestionId: string): Promise<TestCaseSuggestionDetail | null> {
  if (!isOrbitId(workflowId) || !isOrbitId(suggestionId)) return null
  return db.begin('isolation level repeatable read read only', async (tx) => {
    const actor = await standing(tx, userId, workspaceId)
    if (!actor) return null
    const workflow = await workflowNow(tx, workspaceId, workflowId)
    if (!workflow) return null
    const [row] = await waiting(tx, userId, workspaceId, workflowId, suggestionId, true)
    if (!row) return null
    return { ...summary(row, workflow.input), workflowId, value: row.value, mayAdd: mayEditWorkflowDraft(actor, workflow.createdBy) }
  })
}

/**
 * The person dismisses one of their own suggestions: it's removed for good. Nothing in the suite changes.
 * One that isn't waiting any more (added, dismissed, or never theirs) is 'not_found'. Takes turns with
 * adding it to the suite, so the two never both happen.
 */
export async function dismissTestCaseSuggestion(db: Db, userId: string, workspaceId: string, workflowId: string, suggestionId: string): Promise<{ ok: true } | { ok: false; reason: 'not_found' }> {
  if (!isOrbitId(workflowId) || !isOrbitId(suggestionId)) return { ok: false, reason: 'not_found' }
  return db.begin(async (tx) => {
    if (!(await lockStanding(tx, userId, workspaceId))) return { ok: false, reason: 'not_found' } as const
    await tx`SELECT pg_advisory_xact_lock(hashtext(${SUGGESTION_LOCK + suggestionId}))`
    const [gone] = await tx`
      DELETE FROM orbit.test_case_suggestions
       WHERE id = ${suggestionId} AND workspace_id = ${workspaceId} AND workflow_id = ${workflowId} AND user_id = ${userId}
      RETURNING id`
    return gone ? { ok: true } as const : { ok: false, reason: 'not_found' } as const
  })
}

/**
 * Takes one of the person's suggestions to make a Test case from, inside the transaction that makes it
 * (createTestCase): waits its turn with any other add or dismissal of it, then says whether it's still
 * waiting for them. The caller removes it (consumeSuggestion) only once the Test case is made.
 */
export async function holdSuggestion(tx: Queryable, userId: string, workspaceId: string, workflowId: string, suggestionId: string): Promise<boolean> {
  if (!isOrbitId(suggestionId)) return false
  await tx`SELECT pg_advisory_xact_lock(hashtext(${SUGGESTION_LOCK + suggestionId}))`
  const [row] = await tx`
    SELECT id FROM orbit.test_case_suggestions
     WHERE id = ${suggestionId} AND workspace_id = ${workspaceId} AND workflow_id = ${workflowId} AND user_id = ${userId}`
  return !!row
}

/** Removes a held suggestion, in the transaction that made its Test case. */
export async function consumeSuggestion(tx: Queryable, userId: string, workspaceId: string, workflowId: string, suggestionId: string): Promise<boolean> {
  const [gone] = await tx`
    DELETE FROM orbit.test_case_suggestions
     WHERE id = ${suggestionId} AND workspace_id = ${workspaceId} AND workflow_id = ${workflowId} AND user_id = ${userId}
    RETURNING id`
  return !!gone
}

/**
 * The assistant behind `who` suggests a Test case for a Workflow, for its person to review (see above):
 * every condition now, in one transaction, the person's own authority over the Workflow's Test cases
 * included. An identical suggestion already waiting is answered as it is, so a retry makes nothing new.
 */
export async function suggestTestCase(
  db: Db, who: SuggestingAssistant, workspaceId: string, workflowId: string, input: { name?: unknown; input?: unknown; expectation?: unknown },
): Promise<SuggestTestCaseResult> {
  if (!isOrbitId(workspaceId)) return { ok: false, reason: 'not_available' }
  if (!isOrbitId(workflowId)) return { ok: false, reason: 'not_found' }
  const parsed = parseTestCaseContent(input)
  if (!parsed.ok) return { ok: false, reason: 'invalid_test_case', problems: parsed.problems }
  if (utf8Bytes(JSON.stringify(parsed.value)) > SUGGESTION_MAX_BYTES) return { ok: false, reason: 'too_large' }
  const { name, input: given, expectation } = parsed.value
  const same = (tx: Queryable) => tx<{ id: string }[]>`
    SELECT id FROM orbit.test_case_suggestions
     WHERE user_id = ${who.userId} AND workspace_id = ${workspaceId} AND workflow_id = ${workflowId}
       AND name = ${name} AND input_definition_id = ${given.definition.id} AND input_definition_version = ${given.definition.version}
       AND input_value = ${asJsonb(given.value)}::text::jsonb AND expectation = ${asJsonb(expectation)}::text::jsonb
     LIMIT 1`
  const count = async (tx: Queryable) => (await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM orbit.test_case_suggestions WHERE user_id = ${who.userId} AND workspace_id = ${workspaceId} AND workflow_id = ${workflowId}`)[0]!.n
  try {
    return await db.begin(async (tx): Promise<SuggestTestCaseResult> => {
      const actor = await lockStanding(tx, who.userId, workspaceId) // a removal or demotion waits, or is seen
      if (!actor) return { ok: false, reason: 'not_available' }
      const authority = await assistantWorkspaceAuthority(tx, { issuer: who.issuer, grantId: who.grantId, userId: who.userId, workspaceId, capability: CAPABILITY })
      if (!authority) return { ok: false, reason: 'not_available' }
      const workflow = await workflowNow(tx, workspaceId, workflowId)
      if (!workflow || !mayEditWorkflowDraft(actor, workflow.createdBy)) return { ok: false, reason: 'not_found' }
      const [exists] = await tx<{ found: boolean }[]>`
        SELECT EXISTS (SELECT 1 FROM orbit.definition_versions
          WHERE workspace_id = ${workspaceId} AND definition_id = ${given.definition.id} AND version = ${given.definition.version}) AS found`
      if (!exists?.found) return { ok: false, reason: 'invalid_test_case', problems: [NOT_THIS_WORKSPACES] }
      // Makers for this person and Workflow take turns from here to commit: each sees what the others made.
      await tx`SELECT pg_advisory_xact_lock(hashtext(${`${SUGGESTIONS_LOCK}${who.userId}:${workflowId}`}))`
      const [already] = await same(tx)
      const n = await count(tx)
      if (already) return { ok: true, suggestion: { id: already.id, name }, alreadyWaiting: true, waiting: n }
      if (n >= SUGGESTIONS_WAITING_MAX) return { ok: false, reason: 'too_many', waiting: n }
      const then = workflow.input
      const [made] = await tx<{ id: string }[]>`
        INSERT INTO orbit.test_case_suggestions (workspace_id, workflow_id, user_id, membership_id, participation_id, name,
          input_definition_id, input_definition_version, input_value, expectation, prepared_for_definition_id, prepared_for_definition_version)
        SELECT a.workspace_id, wf.id, a.user_id, a.membership_id, a.id, ${name}::text,
          ${given.definition.id}::uuid, ${given.definition.version}::int, ${asJsonb(given.value)}::text::jsonb, ${asJsonb(expectation)}::text::jsonb,
          ${then?.id ?? null}::uuid, ${then?.version ?? null}::int
          FROM orbit.assistant_workspace_participations a
          JOIN orbit.assistant_suggestion_consents s ON s.participation_id = a.id AND s.ended_at IS NULL
          JOIN orbit.assistant_connections c ON c.id = a.connection_id
          JOIN orbit.memberships m ON m.id = a.membership_id
          JOIN orbit.workspaces w ON w.id = m.workspace_id
          JOIN orbit.workspace_assistant_policies p ON p.workspace_id = a.workspace_id AND p.capability = ${CAPABILITY} AND p.disabled_at IS NULL
          JOIN orbit.workflows wf ON wf.workspace_id = a.workspace_id AND wf.id = ${workflowId}
         WHERE a.id = ${authority.participationId} AND a.workspace_id = ${workspaceId} AND a.user_id = ${who.userId} AND a.ended_at IS NULL
           AND c.issuer = ${who.issuer} AND c.grant_id = ${who.grantId} AND c.user_id = a.user_id AND ${tx.unsafe(LIVE_CONNECTION)}
           AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
           AND ${tx.unsafe(SQL_MAY_USE_ASSISTANT_CAPABILITY[CAPABILITY])} AND ${tx.unsafe(SQL_MAY.editWorkflowDraft)}
        RETURNING id`
      if (!made) return { ok: false, reason: 'not_available' }
      return { ok: true, suggestion: { id: made.id, name }, alreadyWaiting: false, waiting: n + 1 }
    })
  } catch (e) {
    // The database's own backstop found an identical one waiting (it can't, while makers take turns): answer it.
    if ((e as { code?: string })?.code !== UNIQUE_VIOLATION) throw e
    const [already] = await same(db)
    if (!already) throw e
    return { ok: true, suggestion: { id: already.id, name }, alreadyWaiting: true, waiting: await count(db) }
  }
}
