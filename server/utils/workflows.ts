import {
  type WorkflowDraftContent, type WorkflowGraph, parseDraftContent, parseWorkflowDescription, parseWorkflowName, sameDraft, STALE_DRAFT_WORDS, appliedMeanwhileWords,
} from '#shared/features/workflows'
import { onlySampleDiffers, parseSaveComment } from '#shared/features/workflowSaves'
import { authoredProblems } from '#shared/features/exampleData'
import { randomUUID } from 'node:crypto'
import { FIRST_INPUT_POSITION, startDefinitions, withInput } from '#shared/features/workflowGraph'
import { SQL_MAY, type Standing, mayCreateWorkflows, mayEditWorkflowDraft } from './authority'
import { workspaceVersions } from './definitions'
import type { Db, Queryable } from './db'
import { type AppliedMeanwhile, appliedByOthersSince, keepSave } from './workflowSaves'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Workflows made in a workspace (migration 012), as Orbit's model has them (shared/features/workflows.ts):
 * a permanent identity, and one draft, made together. A draft is saved by revision: each save says
 * which revision it started from, and only a save from the latest one that changes something makes
 * the next. Each of those is kept in the draft's Save history (migration 028, workflowSaves.ts), in the
 * same transaction, unless only its Input's sample changed. The revision is internal: it finds
 * conflicts, and is never shown to people as a version of anything. Nothing here publishes or runs anything.
 *
 * Who may: every member may look at every Workflow and make new ones; a Workflow's draft may be
 * changed by its maker (while they belong here), the owner and stewards. Checked here before writing,
 * with the actor's standing locked until commit, and again inside the statement that writes
 * (authority.ts). The database holds the integrity (one workspace, the draft made with its Workflow,
 * revisions in sequence, identities and times its own).
 */

/** A Workflow's draft, as saved: its own identity, its (internal) revision, what it holds, and when that was saved. */
export interface WorkflowDraftView extends WorkflowDraftContent {
  id: string
  revision: number
  updatedAt: string
}

/** One Workflow in the workspace's Library. */
export interface WorkflowSummary {
  id: string
  name: string
  description: string
  /** How many steps its draft has. */
  steps: number
  revision: number
  createdAt: string
  updatedAt: string
}

export interface WorkflowLibrary {
  workflows: WorkflowSummary[]
  /** Whether the asking person may make Workflows here (mayCreateWorkflows: every member). */
  mayCreate: boolean
}

export interface WorkflowDetail {
  id: string
  createdAt: string
  /** Who made it: you, or their name while they still belong here (null otherwise, or when they gave none). */
  createdBy: { you: boolean; name: string | null }
  draft: WorkflowDraftView
  /** Whether the asking person may change its draft (mayEditWorkflowDraft). */
  mayEdit: boolean
}

/** A graph as JSON is stored: exactly its plain data. */
const stored = (graph: WorkflowGraph) => JSON.parse(JSON.stringify(graph))

export type WorkflowProblem = { reason: 'invalid_workflow'; problems: string[] }

export type CreateWorkflowResult =
  | { ok: true; workflow: WorkflowDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & WorkflowProblem)

/**
 * Makes a Workflow and its draft (revision 1: the name and description given, and a graph holding only
 * an unconfigured Input: every journey begins somewhere, and choosing what it starts with comes next),
 * together, in the workspace, for any of its members. The database issues the identity, the revision
 * and the times. Outsiders learn nothing ('not_found', as if the workspace didn't exist).
 */
export async function createWorkflow(
  db: Db, actorId: string, workspaceId: string, input: { name: unknown; description?: unknown },
): Promise<CreateWorkflowResult> {
  const name = parseWorkflowName(input.name)
  const description = parseWorkflowDescription(input.description)
  const problems = [name, description].flatMap((r) => ('error' in r ? [r.error] : []))
  if ('error' in name || 'error' in description) return { ok: false, reason: 'invalid_workflow', problems }
  return db.begin(async (tx): Promise<CreateWorkflowResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    if (!mayCreateWorkflows(actor)) return { ok: false, reason: 'forbidden' }
    const [made] = await tx<{ id: string }[]>`
      INSERT INTO orbit.workflows (workspace_id, created_by)
      SELECT w.id, m.user_id
      FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
      WHERE w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.createWorkflow)}
      RETURNING id
    `
    if (!made) return { ok: false, reason: 'forbidden' }
    const graph: WorkflowGraph = { steps: [{ id: randomUUID(), kind: 'input', position: { ...FIRST_INPUT_POSITION } }], connections: [] }
    await tx`
      INSERT INTO orbit.workflow_drafts (workflow_id, workspace_id, name, description, graph, updated_by)
      VALUES (${made.id}, ${workspaceId}, ${name.name}, ${description.description}, ${tx.json(stored(graph))}, ${actorId})
    `
    await keepSave(tx, workspaceId, made.id)
    return { ok: true, workflow: (await readWorkflow(tx, actor, workspaceId, made.id))! }
  })
}

export type SaveDraftResult =
  /**
   * Saved (`changed`: a new revision), or exactly what's saved already (no new revision).
   * `appliedMeanwhile`: Mapping versions others applied since this draft was opened, all of them kept.
   */
  | { ok: true; changed: boolean; workflow: WorkflowDetail; appliedMeanwhile: AppliedMeanwhile[] }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & WorkflowProblem)
  | { ok: false; reason: 'invalid_base'; problems: string[] }
  /** Its design was saved since (`latest`), or it would undo a Mapping someone else applied since: refused, never merged. */
  | { ok: false; reason: 'stale'; latest: number; problems: string[] }

/** The revision a save started from: a whole revision number. */
export function parseRevision(input: unknown): { revision: number } | { error: string } {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 1) return { error: 'Say which revision this draft started from.' }
  return { revision: input }
}

/**
 * Saves a Workflow's draft, from revision `basedOn`: all of it (name, description and graph), as
 * sent. Within one transaction, with the actor's standing locked and the draft locked (so saves of
 * one draft take turns), the server decides:
 *   - the name, description or graph was saved since: 'stale', with the latest. Nothing is saved,
 *     merged or moved onto the newer revision: the person decides what to do with their work.
 *   - only Mappings were applied since: those aren't in what's sent, and stay as they are, so it's
 *     saved, and what others applied is told. Except where it would remove or replace a step someone
 *     else just applied a Mapping to: that would silently discard their work, so it's 'stale' too.
 *   - exactly what's saved already: saved, unchanged. No new revision is made for nothing.
 *   - otherwise: revision latest + 1, recorded as theirs, at the database's time, and kept in its Save
 *     history with their `comment`, if any. When only its Input's sample changed, history has nothing to
 *     keep: there's no entry, and a comment would be about nothing, so one is refused.
 * Outsiders, other workspaces' Workflows and unknown ids are 'not_found'; members who may not change
 * this one, 'forbidden'.
 */
export async function saveWorkflowDraft(
  db: Db, actorId: string, workspaceId: string, workflowId: string,
  input: { basedOn: unknown; name: unknown; description: unknown; graph: unknown; comment?: unknown },
): Promise<SaveDraftResult> {
  const base = parseRevision(input.basedOn)
  if ('error' in base) return { ok: false, reason: 'invalid_base', problems: [base.error] }
  const content = parseDraftContent(input)
  if (!content.ok) return { ok: false, reason: 'invalid_workflow', problems: content.problems }
  const said = parseSaveComment(input.comment)
  if ('error' in said) return { ok: false, reason: 'invalid_workflow', problems: [said.error] }
  const comment = said.comment
  if (!isOrbitId(workflowId)) return { ok: false, reason: 'not_found' }
  const basedOn = base.revision
  // A graph from an older client may still start with Example data: accepted for now, and kept as the
  // Input it is (withInput, exactly as migration 022 turns it), so Example data is never written again.
  // Identities, places, connections and what's authored are kept; Mappings belong to Transform steps.
  const { name, description } = content.value
  let graph = withInput(content.value.graph)

  return db.begin(async (tx): Promise<SaveDraftResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    const [current] = await tx<{ createdBy: string; revision: number; designRevision: number; name: string; description: string; graph: WorkflowGraph }[]>`
      SELECT wf.created_by AS "createdBy", d.revision, d.design_revision AS "designRevision", d.name, d.description, d.graph
      FROM orbit.workflows wf JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
      WHERE wf.id = ${workflowId} AND wf.workspace_id = ${workspaceId}
      FOR UPDATE OF d
    `
    if (!current) return { ok: false, reason: 'not_found' }
    if (!mayEditWorkflowDraft(actor, current.createdBy)) return { ok: false, reason: 'forbidden' }
    if (basedOn > current.revision) return { ok: false, reason: 'invalid_base', problems: [`This draft has no revision ${basedOn} to start from.`] }
    if (basedOn < current.designRevision) return { ok: false, reason: 'stale', latest: current.revision, problems: [STALE_DRAFT_WORDS] }
    const appliedMeanwhile = basedOn < current.revision ? await appliedByOthersSince(tx, actorId, workspaceId, workflowId, basedOn) : []
    const keepsStep = (id: string) => {
      const [was, is] = [current.graph, graph].map((g) => g.steps.find((s) => s.id === id))
      return was?.kind === 'feature' && is?.kind === 'feature' && was.feature.id === is.feature.id && was.feature.version === is.feature.version
    }
    const undone = appliedMeanwhile.find((a) => !keepsStep(a.stepId))
    if (undone) return { ok: false, reason: 'stale', latest: current.revision, problems: [appliedMeanwhileWords(undone.by.name)] }
    // An Input (or Example data) names this workspace's own Definition versions, exactly, and a sample fits
    // them (unfinished is fine; something the contract doesn't have isn't). Another workspace's is never found.
    const examples = await startProblems(tx, workspaceId, graph)
    if (examples.length) return { ok: false, reason: 'invalid_workflow', problems: examples }
    const next = { name, description, graph }
    const unkept = onlySampleDiffers(current, next)
    if (comment !== null && unkept) return { ok: false, reason: 'invalid_workflow', problems: ['There’s nothing new in its Save history for a comment to be about.'] }
    if (sameDraft(current, next)) return { ok: true, changed: false, workflow: (await readWorkflow(tx, actor, workspaceId, workflowId))!, appliedMeanwhile }
    // Only the sample changed: everything else stays exactly as saved, in the order it's saved in.
    if (unkept) graph = { ...current.graph, steps: current.graph.steps.map((s) => (s.kind === 'input' ? graph.steps.find((x) => x.id === s.id)! : s)) }

    const [saved] = await tx<{ revision: number }[]>`
      UPDATE orbit.workflow_drafts d
      SET revision = d.revision + 1, name = ${name}, description = ${description}, graph = ${tx.json(stored(graph))}, updated_by = m.user_id
      FROM orbit.workflows wf
      JOIN orbit.workspaces w ON w.id = wf.workspace_id
      JOIN orbit.memberships m ON m.workspace_id = w.id
      WHERE d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id AND wf.id = ${workflowId} AND w.id = ${workspaceId}
        AND d.revision = ${current.revision} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.editWorkflowDraft)}
      RETURNING d.revision
    `
    if (!saved) return { ok: false, reason: 'forbidden' }
    if (!unkept) await keepSave(tx, workspaceId, workflowId, comment)
    return { ok: true, changed: true, workflow: (await readWorkflow(tx, actor, workspaceId, workflowId))!, appliedMeanwhile }
  })
}

/**
 * What can't be kept about a graph's Input (or Example data) in this workspace: a Definition version
 * that isn't this workspace's (or doesn't exist: the two are never told apart), or a sample (values)
 * authored for properties the version doesn't have, or of the wrong kind. Whether a sample is complete
 * and valid is never a reason to refuse a draft: a sample is illustrative, and never runs by itself.
 */
async function startProblems(db: Queryable, workspaceId: string, graph: WorkflowGraph): Promise<string[]> {
  const refs = startDefinitions(graph)
  if (!refs.length) return []
  const { resolve } = await workspaceVersions(db, workspaceId, refs)
  const problems: string[] = []
  graph.steps.forEach((step, i) => {
    const where = `Step ${i + 1}`
    const named = step.kind === 'input' && step.definition ? { definition: step.definition, values: step.sample ?? {}, what: 'its Input’s' }
      : step.kind === 'example' && step.example ? { definition: step.example.definition, values: step.example.values, what: 'its example’s' } : null
    if (!named) return
    const version = resolve(named.definition)
    if (!version) return problems.push(`${where}: ${named.what} Definition version isn’t one of this workspace’s.`)
    problems.push(...authoredProblems(version.fields, named.values, resolve).map((p) => `${where}: ${p}`))
  })
  return [...new Set(problems)]
}

/** The asking person's standing here (not locked), or null when they don't belong. */
async function standing(db: Queryable, userId: string, workspaceId: string): Promise<Standing | null> {
  if (!isOrbitId(workspaceId)) return null
  const [row] = await db<{ role: Role; owner: boolean }[]>`
    SELECT m.role, (w.owner_id = m.user_id) AS owner
    FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ${userId} AND w.id = ${workspaceId}
  `
  return row ? { userId, ...row } : null
}

/**
 * The workspace's Workflows, for one of its members: alphabetical by name (then oldest first, so two
 * with one name keep their order), each as its draft has it. Null for anyone else.
 */
export async function listWorkflows(db: Queryable, userId: string, workspaceId: string): Promise<WorkflowLibrary | null> {
  const actor = await standing(db, userId, workspaceId)
  if (!actor) return null
  const rows = await db<{ id: string; name: string; description: string; steps: number; revision: number; createdAt: Date; updatedAt: Date }[]>`
    SELECT wf.id, d.name, d.description, jsonb_array_length(d.graph -> 'steps') AS steps, d.revision,
      wf.created_at AS "createdAt", d.updated_at AS "updatedAt"
    FROM orbit.workflows wf JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
    WHERE wf.workspace_id = ${workspaceId}
    ORDER BY lower(d.name), wf.created_at, wf.id
  `
  return {
    workflows: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString() })),
    mayCreate: mayCreateWorkflows(actor),
  }
}

/** One Workflow with its draft, for a member of its workspace; null for anyone else, or a Workflow that isn't here. */
export async function getWorkflow(db: Queryable, userId: string, workspaceId: string, workflowId: string): Promise<WorkflowDetail | null> {
  if (!isOrbitId(workflowId)) return null
  const actor = await standing(db, userId, workspaceId)
  if (!actor) return null
  return readWorkflow(db, actor, workspaceId, workflowId)
}

async function readWorkflow(db: Queryable, actor: Standing, workspaceId: string, workflowId: string): Promise<WorkflowDetail | null> {
  const [row] = await db<{
    id: string; createdAt: Date; createdBy: string; creatorName: string | null
    draftId: string; revision: number; name: string; description: string; graph: WorkflowGraph; updatedAt: Date
  }[]>`
    SELECT wf.id, wf.created_at AS "createdAt", wf.created_by AS "createdBy",
      CASE WHEN cm.user_id IS NOT NULL THEN cu.display_name END AS "creatorName",
      d.id AS "draftId", d.revision, d.name, d.description, d.graph, d.updated_at AS "updatedAt"
    FROM orbit.workflows wf
    JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
    JOIN orbit.users cu ON cu.id = wf.created_by
    LEFT JOIN orbit.memberships cm ON cm.user_id = wf.created_by AND cm.workspace_id = wf.workspace_id
    WHERE wf.id = ${workflowId} AND wf.workspace_id = ${workspaceId}
  `
  if (!row) return null
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    createdBy: { you: row.createdBy === actor.userId, name: row.creatorName },
    draft: { id: row.draftId, revision: row.revision, name: row.name, description: row.description, graph: row.graph, updatedAt: row.updatedAt.toISOString() },
    mayEdit: mayEditWorkflowDraft(actor, row.createdBy),
  }
}
