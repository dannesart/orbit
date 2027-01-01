import { type KnowledgeContent, normaliseContent, parseKnowledgeContent, sameKnowledge } from '#shared/features/knowledge'
import { identityForHost } from '../assistant/config'
import { LIVE_CONNECTION, assistantWorkspaceAuthority } from './assistant-authority'
import { SQL_MAY_USE_ASSISTANT_CAPABILITY, type Standing, mayEditKnowledge } from './authority'
import type { Db, Queryable } from './db'
import { KNOWLEDGE_LOCK, type KnowledgeDocumentDetail, currentRevision, parseBasedOn, raced, readDocument, writeRevision } from './knowledge'
import { type Replacement, applyReplacements } from './knowledgeReplacements'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Knowledge suggestions (Mission 10.4.2a, migration 027; docs/domain/knowledge.md, assistant-authority.md):
 * revisions of existing Knowledge documents that a person's connected assistant prepared, waiting for that person
 * to review in Orbit. A suggestion is not a revision: nothing that reads Knowledge reads it. It's private: only
 * its person sees it, saves from it (saveKnowledgeSuggestion) or dismisses it, and only in the deployment where it
 * was made (`issuer`, everywhere below). It's kept exactly as made; what's changed is changed at review.
 *
 * Making one (an assistant, Suggest Knowledge changes): every authority condition at that moment, in one
 * transaction (assistantWorkspaceAuthority: a live connection, membership, the workspace's policy, Read Knowledge's
 * included, the person's consent, and their own authority to write Knowledge here): checked first, and again
 * inside the statement that writes. It names the exact revision it was prepared from, which must be the current
 * one, and holds the whole revision proposed. One waits per assistant, person and document. Another takes its
 * place only by naming it (`replaces`), so an earlier request, arriving late, can't replace a newer suggestion.
 * Safe to retry: the same suggestion, already waiting, is answered as it is.
 *
 * Saving from one (its person): an ordinary revision, theirs, of what they chose, with the assistant recorded as
 * where it came from. In one transaction with the suggestion's removal: both or neither. Only from the document's
 * current revision: one that has moved on makes the suggestion outdated, to read and dismiss.
 *
 * Turns, always taken in this order: the document (KNOWLEDGE_LOCK), then the person's suggestions in the workspace.
 */

export const KNOWLEDGE_SUGGESTIONS_WAITING_MAX = 20
export const KNOWLEDGE_REASON_MAX = 500
/** The advisory lock everything about one person's suggestions in one workspace takes turns on (027's check too): this, then person:workspace. */
export const KNOWLEDGE_SUGGESTIONS_LOCK = 'orbit.knowledge-suggestions:'
const CAPABILITY = 'suggest_knowledge_changes' as const

/** One waiting suggestion, without what it says. */
export interface KnowledgeSuggestionSummary {
  id: string
  /** The assistant that made it, as Orbit names it (e.g. "Claude"). */
  suggestedBy: string
  suggestedAt: string
  /** The revision it was prepared from. */
  baseRevision: number
}

/** One waiting suggestion, to review. */
export interface KnowledgeSuggestionDetail extends KnowledgeSuggestionSummary {
  documentId: string
  /** Why, in the assistant's words. */
  reason: string
  /** What the revision it was prepared from says, and what's proposed: both whole. */
  base: KnowledgeContent
  proposed: KnowledgeContent
  /** The document's current revision: later than `baseRevision`, the suggestion is outdated. */
  currentRevision: number
  /** Whether the person may write Knowledge here now. When not, it's still theirs to read and dismiss. */
  mayEdit: boolean
  /** Their other suggestions waiting for this document, from other assistants, newest first. */
  others: KnowledgeSuggestionSummary[]
}

/** Who suggests: the assistant behind a person's live connection (the MCP gate's principal). */
export interface SuggestingAssistant {
  issuer: string
  grantId: string
  userId: string
}

export interface KnowledgeSuggestionInput {
  documentId?: unknown
  baseRevision?: unknown
  reason?: unknown
  title?: unknown
  description?: unknown
  /** The content: whole, or as replacements in the base revision's; neither, when only the title or description changes. */
  content?: unknown
  replacements?: readonly Replacement[]
  /** The assistant's own waiting suggestion this one takes the place of. */
  replaces?: unknown
}

export type SuggestKnowledgeResult =
  /** Waiting for the person (`alreadyWaiting`: exactly this one already was; nothing was made). */
  | { ok: true; suggestion: { id: string; title: string; baseRevision: number }; alreadyWaiting: boolean; replaced: string | null; waiting: number }
  /** The assistant may not suggest in this workspace now, or it doesn't exist (the same answer for both). */
  | { ok: false; reason: 'not_available' }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'invalid'; problems: string[] }
  /** The document has moved on since `baseRevision`. */
  | { ok: false; reason: 'outdated'; current: number }
  | { ok: false; reason: 'unchanged' }
  /** Another one from this assistant waits for this document, and the request didn't name it. */
  | { ok: false; reason: 'one_waiting'; waiting: { id: string; baseRevision: number } }
  /** What it would replace isn't waiting any more: `waiting`, the one that is instead, or none. */
  | { ok: false; reason: 'replaces_gone'; waiting: { id: string; baseRevision: number } | null }
  | { ok: false; reason: 'too_many'; waiting: number }

export type SaveSuggestionResult =
  | { ok: true; document: KnowledgeDocumentDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | { ok: false; reason: 'invalid_document'; problems: string[] }
  | { ok: false; reason: 'unchanged' }
  | { ok: false; reason: 'stale'; latest: number }
  /** It isn't waiting any more. `others`: the person's that are, for this document. */
  | { ok: false; reason: 'suggestion_gone'; others: KnowledgeSuggestionSummary[] }

interface Row { id: string; assistant: string; createdAt: Date; baseRevision: number }
const summary = (r: Row): KnowledgeSuggestionSummary =>
  ({ id: r.id, suggestedBy: identityForHost(r.assistant).name, suggestedAt: r.createdAt.toISOString(), baseRevision: r.baseRevision })

/** The person's suggestions waiting for one document, newest first. */
const waitingFor = (db: Queryable, userId: string, workspaceId: string, documentId: string, issuer: string) => db<Row[]>`
  SELECT id, assistant, created_at AS "createdAt", base_revision AS "baseRevision" FROM orbit.knowledge_suggestions
   WHERE user_id = ${userId} AND workspace_id = ${workspaceId} AND issuer = ${issuer} AND document_id = ${documentId}
   ORDER BY created_at DESC, id`

const takeTurn = (tx: Queryable, key: string) => tx`SELECT pg_advisory_xact_lock(hashtext(${key}))`

/** Why, as kept: trimmed, with line feeds only. */
export function parseReason(input: unknown): { reason: string } | { error: string } {
  const reason = typeof input === 'string' ? normaliseContent(input).trim() : ''
  if (!reason) return { error: 'Say in a sentence or two why you suggest this.' }
  if ([...reason].length > KNOWLEDGE_REASON_MAX) return { error: `Keep the reason to ${KNOWLEDGE_REASON_MAX} characters.` }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(reason)) return { error: 'Keep the reason to plain text.' }
  return { reason }
}

/**
 * One of the person's own suggestions, to review. When it isn't waiting (saved from, dismissed, replaced, never theirs,
 * or another deployment's), `others` says which of theirs are, for this document. Null for anyone not a member, or a
 * document that isn't here: nothing is confirmed.
 */
export async function getKnowledgeSuggestion(
  db: Db, userId: string, workspaceId: string, documentId: string, suggestionId: string, issuer: string,
): Promise<{ suggestion: KnowledgeSuggestionDetail | null; others: KnowledgeSuggestionSummary[] } | null> {
  if (!isOrbitId(workspaceId) || !isOrbitId(documentId)) return null
  return db.begin('isolation level repeatable read read only', async (tx) => {
    const [actor] = await tx<{ role: Role; owner: boolean }[]>`
      SELECT m.role, (w.owner_id = m.user_id) AS owner FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = ${userId} AND w.id = ${workspaceId}`
    if (!actor) return null
    const [current] = await tx<{ revision: number }[]>`
      SELECT max(revision)::int AS revision FROM orbit.knowledge_revisions WHERE document_id = ${documentId} AND workspace_id = ${workspaceId} HAVING count(*) > 0`
    if (!current) return null
    const waiting = await waitingFor(tx, userId, workspaceId, documentId, issuer)
    const row = waiting.find((w) => w.id === suggestionId)
    const others = waiting.filter((w) => w !== row).map(summary)
    if (!row) return { suggestion: null, others }
    const [said] = await tx<(KnowledgeContent & { reason: string; base: KnowledgeContent })[]>`
      SELECT s.title, s.description, s.content, s.reason,
             json_build_object('title', r.title, 'description', r.description, 'content', r.content) AS base
        FROM orbit.knowledge_suggestions s
        JOIN orbit.knowledge_revisions r ON r.document_id = s.document_id AND r.revision = s.base_revision
       WHERE s.id = ${row.id}`
    const { reason, base, ...proposed } = said!
    return {
      suggestion: { ...summary(row), documentId, reason, base, proposed, currentRevision: current.revision, mayEdit: mayEditKnowledge({ userId, ...actor } satisfies Standing), others },
      others,
    }
  })
}

/** The person dismisses one of their own suggestions: it's removed for good, and nothing in Knowledge changes. */
export async function dismissKnowledgeSuggestion(
  db: Db, userId: string, workspaceId: string, documentId: string, suggestionId: string, issuer: string,
): Promise<{ ok: true } | { ok: false; reason: 'not_found' }> {
  if (!isOrbitId(documentId) || !isOrbitId(suggestionId)) return { ok: false, reason: 'not_found' }
  return db.begin(async (tx) => {
    if (!(await lockStanding(tx, userId, workspaceId))) return { ok: false, reason: 'not_found' } as const
    await takeTurn(tx, `${KNOWLEDGE_SUGGESTIONS_LOCK}${userId}:${workspaceId}`)
    const [gone] = await tx`
      DELETE FROM orbit.knowledge_suggestions
       WHERE id = ${suggestionId} AND user_id = ${userId} AND workspace_id = ${workspaceId} AND document_id = ${documentId} AND issuer = ${issuer}
      RETURNING id`
    return gone ? { ok: true } as const : { ok: false, reason: 'not_found' } as const
  })
}

/**
 * The person saves the document's next revision from one of their own suggestions: the whole text they ended up with,
 * whatever they kept, put back or wrote themselves. Everything is decided here, in one transaction: they belong and
 * may write Knowledge now, the suggestion still waits for them, the document is still at the revision it was
 * prepared from, and something changes. The revision is theirs, with the assistant recorded; the suggestion goes with it.
 */
export async function saveKnowledgeSuggestion(
  db: Db, actorId: string, workspaceId: string, documentId: string, suggestionId: string, issuer: string,
  input: { title?: unknown; description?: unknown; content?: unknown },
): Promise<SaveSuggestionResult> {
  if (!isOrbitId(documentId) || !isOrbitId(suggestionId)) return { ok: false, reason: 'not_found' }
  const parsed = parseKnowledgeContent(input)
  if (!parsed.ok) return { ok: false, reason: 'invalid_document', problems: parsed.problems }
  try {
    return await db.begin(async (tx): Promise<SaveSuggestionResult> => {
      const actor = await lockStanding(tx, actorId, workspaceId) // a removal or demotion waits, or is seen
      if (!actor) return { ok: false, reason: 'not_found' }
      await takeTurn(tx, KNOWLEDGE_LOCK + documentId)
      await takeTurn(tx, `${KNOWLEDGE_SUGGESTIONS_LOCK}${actorId}:${workspaceId}`)
      const current = await currentRevision(tx, workspaceId, documentId)
      if (!current) return { ok: false, reason: 'not_found' }
      const waiting = await waitingFor(tx, actorId, workspaceId, documentId, issuer)
      const suggestion = waiting.find((w) => w.id === suggestionId)
      if (!suggestion) return { ok: false, reason: 'suggestion_gone', others: waiting.map(summary) }
      if (!mayEditKnowledge(actor)) return { ok: false, reason: 'forbidden' }
      if (suggestion.baseRevision !== current.revision) return { ok: false, reason: 'stale', latest: current.revision }
      if (sameKnowledge(current, parsed.value)) return { ok: false, reason: 'unchanged' }
      if (!(await writeRevision(tx, actorId, workspaceId, documentId, current.revision + 1, parsed.value, suggestion.assistant))) return { ok: false, reason: 'forbidden' }
      await tx`DELETE FROM orbit.knowledge_suggestions WHERE id = ${suggestion.id}`
      return { ok: true, document: (await readDocument(tx, actor, workspaceId, documentId, null))! }
    })
  } catch (e) {
    // Saves take turns, so only the database's own sequence could find another first: then this one is outdated.
    if (!raced(e)) throw e
    return { ok: false, reason: 'stale', latest: (await currentRevision(db, workspaceId, documentId))!.revision }
  }
}

/** The assistant behind `who` suggests a revision of an existing document, for its person to review (see above). */
export async function suggestKnowledgeRevision(db: Db, who: SuggestingAssistant, workspaceId: string, input: KnowledgeSuggestionInput): Promise<SuggestKnowledgeResult> {
  if (!isOrbitId(workspaceId)) return { ok: false, reason: 'not_available' }
  const documentId = input.documentId
  const why = parseReason(input.reason)
  const base = parseBasedOn(input.baseRevision)
  return db.begin(async (tx): Promise<SuggestKnowledgeResult> => {
    const actor = await lockStanding(tx, who.userId, workspaceId) // a removal or demotion waits, or is seen
    if (!actor) return { ok: false, reason: 'not_available' }
    // Before anything about the request is answered: whether it may ask at all.
    const authority = await assistantWorkspaceAuthority(tx, { issuer: who.issuer, grantId: who.grantId, userId: who.userId, workspaceId, capability: CAPABILITY })
    if (!authority) return { ok: false, reason: 'not_available' }
    if (typeof documentId !== 'string' || !isOrbitId(documentId)) return { ok: false, reason: 'not_found' }
    // Saves of this document wait until this is done, so it's prepared from the current revision when it's made.
    await takeTurn(tx, KNOWLEDGE_LOCK + documentId)
    const current = await currentRevision(tx, workspaceId, documentId)
    if (!current) return { ok: false, reason: 'not_found' }
    if ('error' in base) return { ok: false, reason: 'invalid', problems: ['Name the exact revision you prepared this from (baseRevision).'] }
    if (base.revision > current.revision) return { ok: false, reason: 'invalid', problems: [`This document has no revision ${base.revision}. Its current one is ${current.revision}.`] }
    if (base.revision < current.revision) return { ok: false, reason: 'outdated', current: current.revision }
    if ('error' in why) return { ok: false, reason: 'invalid', problems: [why.error] }
    if (input.content !== undefined && input.replacements !== undefined) return { ok: false, reason: 'invalid', problems: ['Send replacements or the complete content, not both.'] }
    let content: unknown = input.content ?? current.content
    if (input.replacements !== undefined) {
      const applied = applyReplacements(current.content, input.replacements, current.revision)
      if (!applied.ok) return { ok: false, reason: 'invalid', problems: applied.problems }
      content = applied.content
    }
    const parsed = parseKnowledgeContent({ title: input.title ?? current.title, description: input.description ?? current.description, content })
    if (!parsed.ok) return { ok: false, reason: 'invalid', problems: parsed.problems }
    const proposed = parsed.value
    if (sameKnowledge(current, proposed)) return { ok: false, reason: 'unchanged' }

    // Everything about this person's suggestions here takes turns from now to commit.
    await takeTurn(tx, `${KNOWLEDGE_SUGGESTIONS_LOCK}${who.userId}:${workspaceId}`)
    const [mine] = await tx<(KnowledgeContent & { id: string; baseRevision: number; reason: string })[]>`
      SELECT s.id, s.base_revision AS "baseRevision", s.title, s.description, s.content, s.reason
        FROM orbit.knowledge_suggestions s
        JOIN orbit.assistant_connections c ON c.issuer = s.issuer AND c.client_host = s.assistant
       WHERE c.issuer = ${who.issuer} AND c.grant_id = ${who.grantId}
         AND s.user_id = ${who.userId} AND s.workspace_id = ${workspaceId} AND s.document_id = ${documentId}`
    const [{ n }] = await tx<[{ n: number }]>`
      SELECT count(*)::int AS n FROM orbit.knowledge_suggestions WHERE user_id = ${who.userId} AND workspace_id = ${workspaceId} AND issuer = ${who.issuer}`
    const answer = (id: string, alreadyWaiting: boolean, replaced: string | null, waiting: number) =>
      ({ ok: true, suggestion: { id, title: proposed.title, baseRevision: current.revision }, alreadyWaiting, replaced, waiting }) as const
    // The same one again: a retry, whatever it was to replace.
    if (mine && mine.baseRevision === current.revision && mine.reason === why.reason && sameKnowledge(mine, proposed)) return answer(mine.id, true, null, n)
    const waits = mine ? { id: mine.id, baseRevision: mine.baseRevision } : null
    if (input.replaces !== undefined && input.replaces !== mine?.id) return { ok: false, reason: 'replaces_gone', waiting: waits }
    if (waits && input.replaces === undefined) return { ok: false, reason: 'one_waiting', waiting: waits }
    if (!mine && n >= KNOWLEDGE_SUGGESTIONS_WAITING_MAX) return { ok: false, reason: 'too_many', waiting: n }
    if (mine) await tx`DELETE FROM orbit.knowledge_suggestions WHERE id = ${mine.id}`
    const [made] = await tx<{ id: string }[]>`
      INSERT INTO orbit.knowledge_suggestions (workspace_id, document_id, base_revision, user_id, membership_id, participation_id, title, description, content, reason)
      SELECT a.workspace_id, d.id, ${current.revision}::int, a.user_id, a.membership_id, a.id, ${proposed.title}::text, ${proposed.description}::text, ${proposed.content}::text, ${why.reason}::text
        FROM orbit.assistant_workspace_participations a
        JOIN orbit.assistant_knowledge_suggestion_consents s ON s.participation_id = a.id AND s.ended_at IS NULL
        JOIN orbit.assistant_connections c ON c.id = a.connection_id
        JOIN orbit.memberships m ON m.id = a.membership_id
        JOIN orbit.workspaces w ON w.id = m.workspace_id
        JOIN orbit.workspace_assistant_policies p ON p.workspace_id = a.workspace_id AND p.capability = ${CAPABILITY} AND p.disabled_at IS NULL
        JOIN orbit.workspace_assistant_policies r ON r.workspace_id = a.workspace_id AND r.capability = 'read_knowledge' AND r.disabled_at IS NULL
        JOIN orbit.knowledge_documents d ON d.workspace_id = a.workspace_id AND d.id = ${documentId}
       WHERE a.id = ${authority.participationId} AND a.workspace_id = ${workspaceId} AND a.user_id = ${who.userId} AND a.ended_at IS NULL
         AND c.issuer = ${who.issuer} AND c.grant_id = ${who.grantId} AND c.user_id = a.user_id AND ${tx.unsafe(LIVE_CONNECTION)}
         AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
         AND ${tx.unsafe(SQL_MAY_USE_ASSISTANT_CAPABILITY[CAPABILITY])}
      RETURNING id`
    // Something ended in between: nothing is made, and what it would have replaced stays (the transaction is undone).
    if (!made) throw new NoLongerAllowed()
    return answer(made.id, false, mine?.id ?? null, mine ? n : n + 1)
  }).catch((e): SuggestKnowledgeResult => {
    if (e instanceof NoLongerAllowed) return { ok: false, reason: 'not_available' }
    throw e
  })
}
class NoLongerAllowed extends Error {}
