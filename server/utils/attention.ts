import { type Standing, mayEditWorkflowDraft } from './authority'
import type { Db, Queryable } from './db'
import { isOrbitId } from './workspaces'

/**
 * Attention (Mission 11.1): what's waiting for the signed-in person in one workspace, the one they're in.
 * The domain: docs/domain/attention.md.
 *
 * Derived, never stored: every answer is worked out afresh from what Orbit already holds, so nothing is
 * marked read, nothing is kept as history, and something stops waiting exactly when what it's about is
 * resolved (a suggestion added to the suite or dismissed is gone). Looking at it changes nothing.
 *
 * One kind today: the person's own Test case suggestions, by Workflow. A kind is a source below: given the
 * person's standing in the workspace, it answers its items from one consistent view, and keeps its own
 * privacy and permissions, as the pages it points to do. A later kind is another source (and its words in
 * app/attention/words.ts), never a change to what's stored.
 */

/** A Workflow where some of the person's own Test case suggestions wait for them (test-cases.md). */
export interface TestCaseSuggestionsWaiting {
  kind: 'test_case_suggestions'
  workflow: { id: string; name: string }
  /** How many wait for them there. */
  count: number
  /** When the newest of them was made. */
  latestAt: string
  /**
   * Whether they may add them to the Workflow's Test suite now (they may write its Test cases). When not,
   * they're still theirs to look at and dismiss, as the suggestion's own page lets them.
   */
  canAdd: boolean
}

export type AttentionItem = TestCaseSuggestionsWaiting

/** What's waiting for one person in one workspace: newest first. */
export interface AttentionView {
  /** The workspace this is about, so an answer can never be taken for another's. */
  workspaceId: string
  items: AttentionItem[]
  /** Everything waiting, across kinds: the sum of the items' counts. */
  total: number
}

type Source = (db: Queryable, who: Standing, workspaceId: string) => Promise<AttentionItem[]>

/**
 * The person's own suggestions waiting in each Workflow: never anyone else's (they're private to their person),
 * only in this workspace, as its members see every Workflow. Each stays theirs to open and dismiss while they
 * belong here (a suggestion goes with its person's membership), so every one is counted; `canAdd` says whether
 * the suite would take it from them now.
 */
const testCaseSuggestions: Source = async (db, who, workspaceId) => {
  const rows = await db<{ id: string; name: string; createdBy: string; count: number; latestAt: Date }[]>`
    SELECT wf.id, d.name, wf.created_by AS "createdBy", count(*)::int AS count, max(t.created_at) AS "latestAt"
      FROM orbit.test_case_suggestions t
      JOIN orbit.workflows wf ON wf.id = t.workflow_id AND wf.workspace_id = t.workspace_id
      JOIN orbit.workflow_drafts d ON d.workflow_id = wf.id AND d.workspace_id = wf.workspace_id
     WHERE t.workspace_id = ${workspaceId} AND t.user_id = ${who.userId}
     GROUP BY wf.id, d.name, wf.created_by`
  return rows.map((r) => ({
    kind: 'test_case_suggestions' as const,
    workflow: { id: r.id, name: r.name },
    count: r.count,
    latestAt: r.latestAt.toISOString(),
    canAdd: mayEditWorkflowDraft(who, r.createdBy),
  }))
}

/** Every kind of Attention, in the order they're shown when they wait equally recently. */
const SOURCES: readonly Source[] = [testCaseSuggestions]

/**
 * What's waiting for `userId` in `workspaceId` now, from one read-only snapshot; null when they aren't a
 * member there (or there's no such workspace): nothing is confirmed, as everywhere else.
 */
export async function readAttention(db: Db, userId: string, workspaceId: string): Promise<AttentionView | null> {
  if (!isOrbitId(userId) || !isOrbitId(workspaceId)) return null
  return db.begin('isolation level repeatable read read only', async (tx) => {
    const [standing] = await tx<{ role: Standing['role']; owner: boolean }[]>`
      SELECT m.role, (w.owner_id = m.user_id) AS owner
        FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = ${userId} AND w.id = ${workspaceId}`
    if (!standing) return null
    const who: Standing = { userId, ...standing }
    const items: AttentionItem[] = []
    for (const source of SOURCES) items.push(...(await source(tx, who, workspaceId)))
    items.sort((a, b) => b.latestAt.localeCompare(a.latestAt)) // stable: equal times keep the sources' order
    return { workspaceId, items, total: items.reduce((sum, i) => sum + i.count, 0) }
  })
}
