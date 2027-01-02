import type { WorkflowGraph } from '#shared/features/workflowGraph'
import { SAVES_SHOWN, type SavedMapping, changeWords, changesBetween } from '#shared/features/workflowSaves'
import type { Db, Queryable } from './db'
import { isOrbitId } from './workspaces'

/**
 * A Draft's Save history (migration 028; docs/domain/workflows.md, "Save history"): immutable checkpoints,
 * each holding one exact composition. What a checkpoint holds, who made it and when is the database's to
 * write, from the Draft itself: this only says "keep it", with the comment. The database refuses, at
 * commit, any change to a Draft's design or its applied Mappings that isn't kept.
 */

export interface SavePerson { you: boolean; name: string | null }

export interface WorkflowSaveView {
  id: string
  savedAt: string
  /** Who saved; null only where Save history starts for a Workflow that was there before it. */
  savedBy: SavePerson | null
  /** What they said about it, if anything: their words. */
  comment: string | null
  /** What it changed, worked out from the save before it: Orbit's words. */
  activity: string
}

export interface SaveHistory {
  /** Newest first: the first is the Draft as saved now. */
  saves: WorkflowSaveView[]
  /** There are earlier ones than these. */
  more: boolean
}

/** Keeps the Workflow's Draft as it is now, in this transaction. Its caller holds the Draft and has decided who may. */
export async function keepSave(tx: Queryable, workspaceId: string, workflowId: string, comment: string | null = null): Promise<void> {
  const kept = await tx`
    INSERT INTO orbit.workflow_saves (draft_id, comment)
    SELECT id, ${comment}::text FROM orbit.workflow_drafts WHERE workflow_id = ${workflowId} AND workspace_id = ${workspaceId}
    RETURNING id`
  if (!kept.length) throw new Error('There is no Draft to keep')
}

/** A Mapping version someone else applied to a step, as told to whoever saves after it. */
export interface AppliedMeanwhile { stepId: string; version: number; by: SavePerson }

/**
 * The Mapping versions other people applied after the Draft's revision `since`: each step's latest,
 * unless the asking person applied that one themselves. Read from the checkpoints, where every applied
 * version is kept.
 */
export async function appliedByOthersSince(tx: Queryable, viewerId: string, workspaceId: string, workflowId: string, since: number): Promise<AppliedMeanwhile[]> {
  const rows = await tx<{ mappings: SavedMapping[]; by: string | null; byName: string | null }[]>`
    SELECT s.mappings, s.saved_by AS by, CASE WHEN m.user_id IS NOT NULL THEN u.display_name END AS "byName"
    FROM orbit.workflow_drafts d
    JOIN orbit.workflow_saves s ON s.draft_id = d.id
    LEFT JOIN orbit.users u ON u.id = s.saved_by
    LEFT JOIN orbit.memberships m ON m.user_id = s.saved_by AND m.workspace_id = s.workspace_id
    WHERE d.workflow_id = ${workflowId} AND d.workspace_id = ${workspaceId}
      AND s.draft_revision >= (SELECT max(x.draft_revision) FROM orbit.workflow_saves x WHERE x.draft_id = d.id AND x.draft_revision <= ${since})
    ORDER BY s.draft_revision`
  const last = new Map<string, { by: string | null; told: AppliedMeanwhile }>()
  rows.slice(1).forEach((row, i) => {
    for (const now of row.mappings) {
      const then = rows[i]!.mappings.find((x) => x.stepId === now.stepId)
      if (then?.mappingId === now.mappingId && then.version === now.version) continue
      last.set(now.stepId, { by: row.by, told: { stepId: now.stepId, version: now.version, by: { you: false, name: row.byName } } })
    }
  })
  return [...last.values()].filter((x) => x.by !== viewerId).map((x) => x.told)
}

/** A Workflow's Save history, for any member of its workspace; null for anyone else, or a Workflow that isn't here. */
export async function listWorkflowSaves(db: Db, userId: string, workspaceId: string, workflowId: string): Promise<SaveHistory | null> {
  if (!isOrbitId(workspaceId) || !isOrbitId(workflowId)) return null
  const rows = await db<{
    id: string; savedAt: Date; by: string | null; byName: string | null; comment: string | null
    name: string; description: string; graph: WorkflowGraph; mappings: SavedMapping[]
  }[]>`
    SELECT s.id, s.saved_at AS "savedAt", s.saved_by AS by, CASE WHEN m.user_id IS NOT NULL THEN u.display_name END AS "byName", s.comment,
      s.name, s.description, s.graph, s.mappings
    FROM orbit.workflow_drafts d
    JOIN orbit.memberships viewer ON viewer.workspace_id = d.workspace_id AND viewer.user_id = ${userId}
    JOIN orbit.workflow_saves s ON s.draft_id = d.id
    LEFT JOIN orbit.users u ON u.id = s.saved_by
    LEFT JOIN orbit.memberships m ON m.user_id = s.saved_by AND m.workspace_id = s.workspace_id
    WHERE d.workflow_id = ${workflowId} AND d.workspace_id = ${workspaceId}
    ORDER BY s.draft_revision DESC
    LIMIT ${SAVES_SHOWN + 1}`
  if (!rows.length) return null // (every Draft has at least its first)
  return {
    saves: rows.slice(0, SAVES_SHOWN).map((r, i) => {
      const before = rows[i + 1]
      return {
        id: r.id,
        savedAt: r.savedAt.toISOString(),
        savedBy: r.by === null ? null : { you: r.by === userId, name: r.byName },
        comment: r.comment,
        activity: r.by === null ? 'History starts here' : before ? changeWords(changesBetween(before, r)) : 'Created the Workflow',
      }
    }),
    more: rows.length > SAVES_SHOWN,
  }
}
