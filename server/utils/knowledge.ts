import {
  KNOWLEDGE_SEARCH_MAX, type KnowledgeAppearance, type KnowledgeContent, knowledgeAppearanceOf, parseKnowledgeAppearance, parseKnowledgeContent, sameKnowledge, staleKnowledgeWords,
} from '#shared/features/knowledge'
import { identityForHost } from '../assistant/config'
import { SQL_MAY, type Standing, mayEditKnowledge } from './authority'
import type { Db, Queryable } from './db'
import { type KnowledgeContentComparison, compareKnowledge } from '#shared/features/knowledgeComparison'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Knowledge documents made in a workspace (migration 017; docs/domain/knowledge.md): a permanent
 * identity, and immutable revisions numbered from 1. The current revision is the latest. Each save says
 * which revision it was edited from, and only a save from the current one that changes something makes
 * the next: a stale save is refused, never merged or written over someone else's.
 *
 * Who may: every member may discover and read every document and every revision; the owner and
 * stewards may make documents and save revisions (mayEditKnowledge). Writing one grants nothing more.
 * Checked here before writing, with the actor's standing locked until commit, and again inside the
 * statement that writes (authority.ts). The database holds the integrity: one workspace, the first
 * revision made with its document, revisions in sequence, each changing something, none ever changed.
 */

/** Who saved something: you, or their name while they still belong here (null otherwise, or when they gave none). */
export interface KnowledgeAuthor {
  you: boolean
  name: string | null
}

/** One revision, as saved. */
export interface KnowledgeRevisionView extends KnowledgeContent {
  revision: number
  author: KnowledgeAuthor
  createdAt: string
  /** The assistant whose suggestion its author saved it from, as Orbit names it (e.g. "Claude"); null when there was none. */
  suggestedBy: string | null
}

/** A revision in a document's history: who saved it and when, without its content. */
export interface KnowledgeRevisionSummary {
  revision: number
  title: string
  author: KnowledgeAuthor
  createdAt: string
  /** As KnowledgeRevisionView's. */
  suggestedBy: string | null
}

/** One document in the workspace's Knowledge Library, as its current revision has it. */
export interface KnowledgeSummary {
  id: string
  title: string
  description: string
  revision: number
  updatedAt: string
  updatedBy: KnowledgeAuthor
  /** Its icon and colour, or null: the neutral book (presentation only; never part of a revision). */
  appearance: KnowledgeAppearance
  /** While searching: a line of its content around the first match, when the content matched. */
  excerpt?: string
}

export interface KnowledgeLibrary {
  /** Every document, or those matching the search; alphabetical by current title. */
  documents: KnowledgeSummary[]
  /** How many documents the workspace has, whatever the search. */
  total: number
  /** Whether the asking person may make documents here (mayEditKnowledge). */
  mayEdit: boolean
}

export interface KnowledgeDocumentDetail {
  id: string
  createdAt: string
  createdBy: KnowledgeAuthor
  /** Its icon and colour, or null: the neutral book (presentation only; never part of a revision). */
  appearance: KnowledgeAppearance
  /** The latest saved revision. */
  current: KnowledgeRevisionView
  /** The revision asked for (the current one when none was); null when the one asked for doesn't exist. */
  shown: KnowledgeRevisionView | null
  /** Every revision, newest first. */
  revisions: KnowledgeRevisionSummary[]
  /** Whether the asking person may save new revisions (mayEditKnowledge). */
  mayEdit: boolean
}

export type KnowledgeProblem = { reason: 'invalid_document'; problems: string[] }

export type CreateKnowledgeResult =
  | { ok: true; document: KnowledgeDocumentDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & KnowledgeProblem)

export type SaveKnowledgeResult =
  /** Saved (`changed`: a new revision), or exactly what's current already (no new revision). */
  | { ok: true; changed: boolean; document: KnowledgeDocumentDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & KnowledgeProblem)
  | { ok: false; reason: 'invalid_base'; problems: string[] }
  /** Edited from an earlier revision than the current one (`latest`): refused; nothing saved, merged or written over. */
  | { ok: false; reason: 'stale'; latest: number; problems: string[] }

const UNIQUE_VIOLATION = '23505'
const INTEGRITY = '23000'
/** The advisory lock saves of one document take turns on: this, then its id. */
export const KNOWLEDGE_LOCK = 'orbit.knowledge-document:'
/** A save that lost a race for the next revision: a repeated revision number, or one the sequence trigger refused. */
export function raced(e: unknown): boolean {
  const { code, message } = (e ?? {}) as { code?: string; message?: string }
  return code === UNIQUE_VIOLATION || (code === INTEGRITY && /the next revision is/.test(message ?? ''))
}
/** Who saved something, as `viewerId` may see it: their name only while they still belong to the workspace. */
const author = (row: { by: string; byMember: boolean; byName: string | null }, viewerId: string): KnowledgeAuthor =>
  ({ you: row.by === viewerId, name: row.byMember ? row.byName : null })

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

/** The revision a save was edited from: a whole revision number. */
export function parseBasedOn(input: unknown): { revision: number } | { error: string } {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 1) return { error: 'Say which revision this was edited from.' }
  return { revision: input }
}

/** What a search looks for: its text, trimmed; null for none. Longer ones are cut to the longest Orbit runs. */
export function parseSearch(input: unknown): string | null {
  const text = typeof input === 'string' ? input.trim() : ''
  return text ? [...text].slice(0, KNOWLEDGE_SEARCH_MAX).join('') : null
}

/** A line of `content` around the first place it contains `query` (ignoring case), with its spaces collapsed. */
export function excerptOf(content: string, query: string, around = 80): string | null {
  const at = content.toLocaleLowerCase().indexOf(query.toLocaleLowerCase())
  if (at < 0) return null
  const start = Math.max(0, at - around)
  const end = Math.min(content.length, at + query.length + around)
  const text = content.slice(start, end).replace(/\s+/g, ' ').trim()
  return `${start > 0 ? '…' : ''}${text}${end < content.length ? '…' : ''}`
}

/**
 * The workspace's Knowledge, for one of its members: every document as its current revision has it,
 * alphabetical by title (then oldest first). With a search, only those whose current title,
 * description or content contains it, ignoring case: earlier revisions are never searched. Null for
 * anyone else.
 */
export async function listKnowledge(db: Db, userId: string, workspaceId: string, search: unknown = null): Promise<KnowledgeLibrary | null> {
  const query = parseSearch(search)
  return db.begin('isolation level repeatable read read only', async (tx) => {
    const actor = await standing(tx, userId, workspaceId)
    if (!actor) return null
    return { ...(await readKnowledgeLibrary(tx, actor.userId, workspaceId, query)), mayEdit: mayEditKnowledge(actor) }
  })
}

/**
 * Knowledge's one read of a workspace's documents, for whoever may read them there (checked by the
 * caller, in the same snapshot: listKnowledge for people, the Knowledge tools for assistants). Every
 * document as its current revision has it, alphabetical by title (then oldest first); with `query`,
 * only those whose current title, description or content contains it, ignoring case, each with an
 * excerpt where its content matched. Earlier revisions are never searched. `total` counts every
 * document, whatever the search.
 */
export async function readKnowledgeLibrary(
  db: Queryable, viewerId: string, workspaceId: string, query: string | null,
): Promise<{ documents: KnowledgeSummary[]; total: number }> {
  const q = query ?? ''
  const rows = await db<{
    id: string; title: string; description: string; revision: number; updatedAt: Date
    by: string; byMember: boolean; byName: string | null; content: string | null; icon: string | null; color: string | null
  }[]>`
    SELECT d.id, d.icon, d.color, r.title, r.description, r.revision, r.created_at AS "updatedAt",
      r.created_by AS by, (cm.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName",
      CASE WHEN ${q}::text <> '' THEN r.content END AS content
    FROM orbit.knowledge_documents d
    JOIN LATERAL (
      SELECT * FROM orbit.knowledge_revisions x
      WHERE x.document_id = d.id AND x.workspace_id = d.workspace_id
      ORDER BY x.revision DESC LIMIT 1
    ) r ON true
    JOIN orbit.users u ON u.id = r.created_by
    LEFT JOIN orbit.memberships cm ON cm.user_id = r.created_by AND cm.workspace_id = d.workspace_id
    WHERE d.workspace_id = ${workspaceId}
      AND (${q}::text = '' OR strpos(lower(r.title), lower(${q}::text)) > 0 OR strpos(lower(r.description), lower(${q}::text)) > 0 OR strpos(lower(r.content), lower(${q}::text)) > 0)
    ORDER BY lower(r.title), d.created_at, d.id
  `
  const [counted] = await db<{ total: number }[]>`SELECT count(*)::int AS total FROM orbit.knowledge_documents WHERE workspace_id = ${workspaceId}`
  return {
    documents: rows.map((r) => {
      const summary: KnowledgeSummary = {
        id: r.id, title: r.title, description: r.description, revision: r.revision,
        updatedAt: r.updatedAt.toISOString(), updatedBy: author(r, viewerId), appearance: knowledgeAppearanceOf(r),
      }
      const excerpt = query && r.content !== null ? excerptOf(r.content, query) : null
      return excerpt ? { ...summary, excerpt } : summary
    }),
    total: counted?.total ?? 0,
  }
}

/** Every revision of each of `documentIds` (this workspace's only), newest first: who saved it and when, without its content. */
export async function readRevisionHistory(
  db: Queryable, viewerId: string, workspaceId: string, documentIds: readonly string[],
): Promise<Map<string, KnowledgeRevisionSummary[]>> {
  const history = new Map<string, KnowledgeRevisionSummary[]>(documentIds.map((id) => [id, []]))
  const ids = documentIds.filter(isOrbitId)
  if (!ids.length) return history
  const rows = await db<{ documentId: string; revision: number; title: string; createdAt: Date; by: string; byMember: boolean; byName: string | null; assistant: string | null }[]>`
    SELECT r.document_id AS "documentId", r.revision, r.title, r.created_at AS "createdAt", r.suggested_by AS assistant,
      r.created_by AS by, (cm.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName"
    FROM orbit.knowledge_revisions r
    JOIN orbit.users u ON u.id = r.created_by
    LEFT JOIN orbit.memberships cm ON cm.user_id = r.created_by AND cm.workspace_id = r.workspace_id
    WHERE r.workspace_id = ${workspaceId} AND r.document_id IN ${db(ids)}
    ORDER BY r.document_id, r.revision DESC
  `
  for (const r of rows) {
    history.get(r.documentId)?.push({ revision: r.revision, title: r.title, author: author(r, viewerId), createdAt: r.createdAt.toISOString(), suggestedBy: r.assistant && identityForHost(r.assistant).name })
  }
  return history
}

/** One document with its history, for a member of its workspace; null for anyone else, or a document that isn't here. */
export async function getKnowledgeDocument(
  db: Db, userId: string, workspaceId: string, documentId: string, revision: number | null = null,
): Promise<KnowledgeDocumentDetail | null> {
  if (!isOrbitId(documentId)) return null
  return db.begin('isolation level repeatable read read only', async (tx) => {
    const actor = await standing(tx, userId, workspaceId)
    if (!actor) return null
    return readDocument(tx, actor, workspaceId, documentId, revision)
  })
}

export async function readDocument(db: Queryable, actor: Standing, workspaceId: string, documentId: string, asked: number | null): Promise<KnowledgeDocumentDetail | null> {
  const read = await readKnowledgeDocument(db, actor.userId, workspaceId, documentId, asked)
  return read && { ...read, mayEdit: mayEditKnowledge(actor) }
}

/**
 * Knowledge's one read of a document, for whoever may read it (checked by the caller, in the same
 * snapshot): its current revision, exactly the revision asked for (`shown`: the current one when none
 * was asked for, null when the one asked for doesn't exist; never another in its place), and its whole
 * history. Null for a document that isn't this workspace's.
 */
export async function readKnowledgeDocument(
  db: Queryable, viewerId: string, workspaceId: string, documentId: string, asked: number | null,
): Promise<Omit<KnowledgeDocumentDetail, 'mayEdit'> | null> {
  if (!isOrbitId(documentId)) return null
  const [doc] = await db<{ id: string; createdAt: Date; by: string; byMember: boolean; byName: string | null; icon: string | null; color: string | null }[]>`
    SELECT d.id, d.icon, d.color, d.created_at AS "createdAt", d.created_by AS by, (cm.user_id IS NOT NULL) AS "byMember", u.display_name AS "byName"
    FROM orbit.knowledge_documents d
    JOIN orbit.users u ON u.id = d.created_by
    LEFT JOIN orbit.memberships cm ON cm.user_id = d.created_by AND cm.workspace_id = d.workspace_id
    WHERE d.id = ${documentId} AND d.workspace_id = ${workspaceId}
  `
  if (!doc) return null
  const history = (await readRevisionHistory(db, viewerId, workspaceId, [documentId])).get(documentId)!
  const latest = history[0]!.revision
  const wanted = asked ?? latest
  const contents = await db<{ revision: number; title: string; description: string; content: string }[]>`
    SELECT revision, title, description, content FROM orbit.knowledge_revisions
    WHERE document_id = ${documentId} AND workspace_id = ${workspaceId} AND revision IN (${latest}, ${wanted})
  `
  const view = (n: number): KnowledgeRevisionView | null => {
    const h = history.find((r) => r.revision === n)
    const c = contents.find((r) => r.revision === n)
    return h && c ? { revision: n, title: c.title, description: c.description, content: c.content, author: h.author, createdAt: h.createdAt, suggestedBy: h.suggestedBy } : null
  }
  return {
    id: doc.id,
    createdAt: doc.createdAt.toISOString(),
    createdBy: author(doc, viewerId),
    appearance: knowledgeAppearanceOf(doc),
    current: view(latest)!,
    shown: view(wanted),
    revisions: history,
  }
}

/** Two revisions of a document, the earlier compared with the later (knowledgeComparison.ts). */
export interface KnowledgeComparison extends KnowledgeContentComparison {
  documentId: string
  earlier: number
  later: number
}

/**
 * What changed between two revisions of a document, for a member of its workspace: always from the earlier
 * to the later, whichever is named first. Null for anyone else, a document that isn't here, or unless both
 * revisions exist and differ in number: never another revision in place of one asked for. It only reads.
 */
export async function compareKnowledgeRevisions(
  db: Db, userId: string, workspaceId: string, documentId: string, one: number, other: number,
): Promise<KnowledgeComparison | null> {
  if (!isOrbitId(documentId) || one === other) return null
  const rows: (KnowledgeContent & { revision: number })[] = await db.begin('isolation level repeatable read read only', async (tx) => {
    if (!(await standing(tx, userId, workspaceId))) return [] as (KnowledgeContent & { revision: number })[]
    return tx<(KnowledgeContent & { revision: number })[]>`
      SELECT revision, title, description, content FROM orbit.knowledge_revisions
      WHERE document_id = ${documentId} AND workspace_id = ${workspaceId} AND revision IN (${one}, ${other})
      ORDER BY revision
    `
  })
  const [earlier, later] = rows
  if (!earlier || !later) return null
  // Compared once the database is done with: it's the longer part.
  return { documentId, earlier: earlier.revision, later: later.revision, ...compareKnowledge(earlier, later) }
}

/**
 * Makes a document with its first revision, together, for the owner or a steward, with its appearance
 * when one is given (none: the neutral book). The database issues
 * the identity, the revision and the times. Outsiders learn nothing ('not_found').
 */
export async function createKnowledgeDocument(
  db: Db, actorId: string, workspaceId: string, input: { title?: unknown; description?: unknown; content?: unknown; appearance?: unknown },
): Promise<CreateKnowledgeResult> {
  const parsed = parseKnowledgeContent(input)
  if (!parsed.ok) return { ok: false, reason: 'invalid_document', problems: parsed.problems }
  const chosen = parseKnowledgeAppearance(input.appearance)
  if (!chosen.ok) return { ok: false, reason: 'invalid_document', problems: chosen.problems }
  const { title, description, content } = parsed.value
  return db.begin(async (tx): Promise<CreateKnowledgeResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    if (!mayEditKnowledge(actor)) return { ok: false, reason: 'forbidden' }
    // Its appearance only when one is chosen: without one, exactly the document every one was before (no icon, no colour).
    const look = chosen.value
    const [made] = look
      ? await tx<{ id: string }[]>`
        INSERT INTO orbit.knowledge_documents (workspace_id, created_by, icon, color)
        SELECT w.id, m.user_id, ${look.icon}, ${look.color}
        FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
        WHERE w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.editKnowledge)}
        RETURNING id`
      : await tx<{ id: string }[]>`
        INSERT INTO orbit.knowledge_documents (workspace_id, created_by)
        SELECT w.id, m.user_id
        FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
        WHERE w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.editKnowledge)}
        RETURNING id`
    if (!made) return { ok: false, reason: 'forbidden' }
    await tx`
      INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, description, content, created_by)
      VALUES (${made.id}, ${workspaceId}, 1, ${title}, ${description}, ${content}, ${actorId})
    `
    return { ok: true, document: (await readDocument(tx, actor, workspaceId, made.id, null))! }
  })
}

export type SetAppearanceResult =
  | { ok: true; changed: boolean; document: KnowledgeDocumentDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & KnowledgeProblem)

/**
 * Sets a document's appearance: an icon and a colour, or none (the neutral book). Presentation only:
 * no revision is made, and its content and history are exactly as they were. For the owner and
 * stewards, as revisions are (checked with the actor's standing locked, and again in the statement
 * that writes); setting what it already has changes nothing. Outsiders, other workspaces' documents
 * and unknown ids are 'not_found'; members, 'forbidden'.
 */
export async function setKnowledgeAppearance(
  db: Db, actorId: string, workspaceId: string, documentId: string, input: { appearance?: unknown },
): Promise<SetAppearanceResult> {
  if (!('appearance' in input)) return { ok: false, reason: 'invalid_document', problems: ['Say which appearance it has: an icon and a colour, or none.'] }
  const look = parseKnowledgeAppearance(input.appearance)
  if (!look.ok) return { ok: false, reason: 'invalid_document', problems: look.problems }
  if (!isOrbitId(documentId)) return { ok: false, reason: 'not_found' }
  return db.begin(async (tx): Promise<SetAppearanceResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    const [doc] = await tx<{ icon: string | null; color: string | null }[]>`
      SELECT icon, color FROM orbit.knowledge_documents WHERE id = ${documentId} AND workspace_id = ${workspaceId}`
    if (!doc) return { ok: false, reason: 'not_found' }
    if (!mayEditKnowledge(actor)) return { ok: false, reason: 'forbidden' }
    const icon = look.value?.icon ?? null
    const color = look.value?.color ?? null
    const changed = doc.icon !== icon || doc.color !== color
    if (changed) {
      const [updated] = await tx<{ id: string }[]>`
        UPDATE orbit.knowledge_documents d SET icon = ${icon}, color = ${color}
        FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
        WHERE d.id = ${documentId} AND d.workspace_id = w.id AND w.id = ${workspaceId} AND m.user_id = ${actorId}
          AND ${tx.unsafe(SQL_MAY.editKnowledge)}
        RETURNING d.id`
      if (!updated) return { ok: false, reason: 'forbidden' }
    }
    return { ok: true, changed, document: (await readDocument(tx, actor, workspaceId, documentId, null))! }
  })
}

/** The document's current revision (this workspace's), or undefined when it isn't here. */
export async function currentRevision(db: Queryable, workspaceId: string, documentId: string): Promise<(KnowledgeContent & { revision: number }) | undefined> {
  const [current] = await db<(KnowledgeContent & { revision: number })[]>`
    SELECT r.revision, r.title, r.description, r.content
    FROM orbit.knowledge_documents d
    JOIN orbit.knowledge_revisions r ON r.document_id = d.id AND r.workspace_id = d.workspace_id
    WHERE d.id = ${documentId} AND d.workspace_id = ${workspaceId}
    ORDER BY r.revision DESC LIMIT 1
  `
  return current
}

/**
 * Writes a document's next revision as `actorId`'s, if they may write Knowledge here (checked in the statement
 * itself): the one way a revision after the first is made. `assistant`: whose suggestion it's saved from (its
 * verified web address; knowledgeSuggestions.ts), or null. Whether it was written.
 */
export async function writeRevision(
  tx: Queryable, actorId: string, workspaceId: string, documentId: string, revision: number, { title, description, content }: KnowledgeContent, assistant: string | null,
): Promise<boolean> {
  const [saved] = await tx<{ revision: number }[]>`
    INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, description, content, created_by, suggested_by)
    SELECT d.id, d.workspace_id, ${revision}, ${title}, ${description}, ${content}, m.user_id, ${assistant}::text
    FROM orbit.knowledge_documents d
    JOIN orbit.workspaces w ON w.id = d.workspace_id
    JOIN orbit.memberships m ON m.workspace_id = w.id
    WHERE d.id = ${documentId} AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.editKnowledge)}
    RETURNING revision
  `
  return !!saved
}

/**
 * Saves a new revision of a document, edited from revision `basedOn`: its whole title, description and
 * content, as sent. Within one transaction, with the actor's standing locked, the server decides:
 *   - edited from an earlier revision than the current one: 'stale', with the current revision.
 *     Nothing is saved, merged or written over: the person decides what to do with their work.
 *   - exactly what's current already: saved, unchanged. No revision is made for nothing.
 *   - otherwise: revision current + 1, recorded as theirs, at the database's time.
 * Saves of one document take turns (a transaction-scoped advisory lock on its identity, which needs no
 * privilege on the tables): two saves from the same revision at once make one next revision, and the
 * other, once it's its turn, finds itself 'stale'. Should anything still race past that, the database's
 * own sequence refuses the second, and it's answered as 'stale' too.
 * Outsiders, other workspaces' documents and unknown ids are 'not_found'; members, 'forbidden'.
 */
export async function saveKnowledgeRevision(
  db: Db, actorId: string, workspaceId: string, documentId: string,
  input: { basedOn?: unknown; title?: unknown; description?: unknown; content?: unknown },
): Promise<SaveKnowledgeResult> {
  const base = parseBasedOn(input.basedOn)
  if ('error' in base) return { ok: false, reason: 'invalid_base', problems: [base.error] }
  const parsed = parseKnowledgeContent(input)
  if (!parsed.ok) return { ok: false, reason: 'invalid_document', problems: parsed.problems }
  if (!isOrbitId(documentId)) return { ok: false, reason: 'not_found' }
  const basedOn = base.revision
  try {
    return await db.begin(async (tx): Promise<SaveKnowledgeResult> => {
      const actor = await lockStanding(tx, actorId, workspaceId)
      if (!actor) return { ok: false, reason: 'not_found' }
      await tx`SELECT pg_advisory_xact_lock(hashtext(${KNOWLEDGE_LOCK + documentId}))`
      const current = await currentRevision(tx, workspaceId, documentId)
      if (!current) return { ok: false, reason: 'not_found' }
      if (!mayEditKnowledge(actor)) return { ok: false, reason: 'forbidden' }
      if (basedOn > current.revision) return { ok: false, reason: 'invalid_base', problems: [`This document has no revision ${basedOn} to edit from.`] }
      if (basedOn < current.revision) return { ok: false, reason: 'stale', latest: current.revision, problems: [staleKnowledgeWords(basedOn, current.revision)] }
      if (sameKnowledge(current, parsed.value)) return { ok: true, changed: false, document: (await readDocument(tx, actor, workspaceId, documentId, null))! }
      if (!(await writeRevision(tx, actorId, workspaceId, documentId, basedOn + 1, parsed.value, null))) return { ok: false, reason: 'forbidden' }
      return { ok: true, changed: true, document: (await readDocument(tx, actor, workspaceId, documentId, null))! }
    })
  } catch (e) {
    // Another save of the same next revision landed first (the primary key, or the sequence): this one is stale.
    if (!raced(e)) throw e
    const [latest] = await db<{ revision: number }[]>`
      SELECT max(revision)::int AS revision FROM orbit.knowledge_revisions WHERE document_id = ${documentId} AND workspace_id = ${workspaceId}`
    const now = latest?.revision ?? basedOn + 1
    return { ok: false, reason: 'stale', latest: now, problems: [staleKnowledgeWords(basedOn, now)] }
  }
}
