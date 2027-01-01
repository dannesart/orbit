// The Knowledge Library's places, states and words, apart from its pages so they can be tested without
// a browser, as app/workflows/library.ts is for Workflows. What a workspace's Knowledge is, and who may
// write it, is always the server's answer (server/utils/knowledge.ts).
import type { KnowledgeAuthor, KnowledgeLibrary } from '~~/server/utils/knowledge'

export const knowledgePath = (workspaceId: string) => `/w/${workspaceId}/knowledge`
export const newDocumentPath = (workspaceId: string) => `/w/${workspaceId}/knowledge/new`
export const documentPath = (workspaceId: string, documentId: string) => `/w/${workspaceId}/knowledge/${documentId}`
export const editDocumentPath = (workspaceId: string, documentId: string) => `${documentPath(workspaceId, documentId)}/edit`
/** One revision on the document's own page (the current one has no `?revision`). */
export const revisionPath = (workspaceId: string, documentId: string, revision: number) => `${documentPath(workspaceId, documentId)}?revision=${revision}`
/** Two revisions compared, on the document's own page: both named, so the address always means the same two. */
export const comparisonPath = (workspaceId: string, documentId: string, revision: number, compare: number) =>
  `${documentPath(workspaceId, documentId)}?revision=${revision}&compare=${compare}`
/** One of the person's own suggestions for a document, to review: the address their assistant gives them too. */
export const suggestionPath = (workspaceId: string, documentId: string, suggestionId: string) => `${documentPath(workspaceId, documentId)}/suggestions/${suggestionId}`
/** The key the Library's list is fetched (and refreshed) under. */
export const knowledgeKey = (workspaceId: string) => `knowledge:${workspaceId}`
/** The key one document is fetched under (its current revision, or the one asked for). */
export const documentKey = (workspaceId: string, documentId: string, revision: number | null = null) =>
  `knowledge:${workspaceId}:${documentId}:${revision ?? 'current'}`

/** The key a comparison is fetched under, the same whichever revision is named first. */
export const comparisonKey = (workspaceId: string, documentId: string, a: number, b: number) =>
  `knowledge:${workspaceId}:${documentId}:${Math.min(a, b)}-${Math.max(a, b)}`

/** The revision asked for in the address (?revision=2, ?compare=1), or null: none asked for, or not a revision number. */
export function askedRevision(query: unknown): number | null {
  const text = Array.isArray(query) ? query[0] : query
  return typeof text === 'string' && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null
}

/**
 * What the Library shows: still loading, the request failed, there are none, or the list. An empty
 * list is only ever the server's answer, never what a failed or unfinished request looks like.
 */
export type KnowledgeState = 'loading' | 'failed' | 'empty' | 'listed'
export function knowledgeState(pending: boolean, error: unknown, data: KnowledgeLibrary | null | undefined): KnowledgeState {
  if (error) return 'failed'
  if (!data) return pending ? 'loading' : 'failed'
  return data.total ? 'listed' : 'empty'
}

/** Cards in a grid, or compact rows: remembered per browser, apart from the other Libraries' choices. */
export type KnowledgeView = 'grid' | 'list'
export const KNOWLEDGE_VIEW_KEY = 'orbit:knowledge-view'
export const knowledgeViewOf = (stored: unknown): KnowledgeView => (stored === 'list' ? 'list' : 'grid')

/** "1 document", "3 documents". */
export const documentCount = (n: number) => (n === 1 ? '1 document' : `${n} documents`)

/** Who saved something, for people: "you", their name, or someone no longer here. */
export const authorWords = (a: KnowledgeAuthor) => (a.you ? 'you' : a.name ?? 'a former member')

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' })
/** "11 Dec 2026", the same on the server and in every browser. */
export const dayOf = (iso: string) => DAY.format(new Date(iso))
/** "11 Dec 2026, 21:30 UTC". */
export const momentOf = (iso: string) => `${DAY.format(new Date(iso))}, ${TIME.format(new Date(iso))} UTC`

/** Who saved a revision, and whose suggestion it came from, if any: "Alex", "Alex, from a suggestion by Claude". */
export const savedByWords = (by: KnowledgeAuthor, suggestedBy: string | null | undefined) =>
  `${authorWords(by)}${suggestedBy ? `, from a suggestion by ${suggestedBy}` : ''}`

/** "Revision 3 · Updated 11 Dec 2026 by Alex, from a suggestion by Claude". */
export function revisionLine(revision: number, at: string, by: KnowledgeAuthor, suggestedBy: string | null = null): string {
  return `Revision ${revision} · ${revision === 1 ? 'Written' : 'Updated'} ${dayOf(at)} by ${savedByWords(by, suggestedBy)}`
}

/** "Compare revision 2 with revision 4": earlier first, as the comparison shows them, whichever is being read. */
export const compareWords = (one: number, other: number) => `Compare revision ${Math.min(one, other)} with revision ${Math.max(one, other)}`

/** Which of a document's changes the person is taken to: by their places (each change's top and bottom, from the window's top). */
export function changeToShow(places: readonly { top: number; bottom: number }[], direction: 'next' | 'previous', at: number | null, line: number): number | null {
  if (!places.length) return null
  const step = direction === 'next' ? 1 : -1
  if (at !== null) return Math.min(places.length - 1, Math.max(0, at + step))
  // They've scrolled away (or not begun): the first they haven't passed, or the last they have.
  const found = direction === 'next' ? places.findIndex((p) => p.bottom > line) : places.findLastIndex((p) => p.top < line)
  return found >= 0 ? found : direction === 'next' ? places.length - 1 : 0
}

/** "14 changes", "1 change". */
export const changeCount = (n: number) => (n === 1 ? '1 change' : `${n} changes`)
