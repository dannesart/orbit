// The Definitions Library's places and states, apart from its pages so they can be tested without a
// browser. What a workspace's Definitions are, and who may make them, is always the server's answer
// (server/utils/definitions.ts); this only says what the page shows while it asks.
import type { DefinitionLibrary } from '~~/server/utils/definitions'

export const libraryPath = (workspaceId: string) => `/w/${workspaceId}/definitions`
export const newDefinitionPath = (workspaceId: string) => `/w/${workspaceId}/definitions/new`
export const definitionPath = (workspaceId: string, definitionId: string) => `/w/${workspaceId}/definitions/${definitionId}`
/** One published version of a Definition, on its own page (the latest has no `?version`). */
export const versionPath = (workspaceId: string, definitionId: string, version: number) => `${definitionPath(workspaceId, definitionId)}?version=${version}`
/** The version asked for in the address (?version=2), or null: none asked for, or not a version number. */
export function askedVersion(query: unknown): number | null {
  const text = Array.isArray(query) ? query[0] : query
  return typeof text === 'string' && /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null
}
/** The key the workspace's catalogue (every Definition with every version) is fetched under. */
export const catalogueKey = (workspaceId: string) => `definitions-catalogue:${workspaceId}`
/** The key the Library's list is fetched (and refreshed) under. */
export const libraryKey = (workspaceId: string) => `definitions:${workspaceId}`

/**
 * What the Library shows: still loading, the request failed, there are none, or the list. An empty
 * list is only ever the server's answer, never what a failed or unfinished request looks like.
 */
export type LibraryState = 'loading' | 'failed' | 'empty' | 'listed'
export function libraryState(pending: boolean, error: unknown, data: DefinitionLibrary | null | undefined): LibraryState {
  if (error) return 'failed'
  if (!data) return pending ? 'loading' : 'failed'
  return data.definitions.length ? 'listed' : 'empty'
}

/** "3 properties", "1 property". */
export const propertyCount = (n: number) => (n === 1 ? '1 property' : `${n} properties`)

/** The HTTP status of a failed request, from $fetch or useFetch, when there is one. */
export const statusOf = (error: unknown): number | undefined => {
  const e = error as { statusCode?: number; status?: number; response?: { status?: number } } | null | undefined
  return e?.statusCode ?? e?.status ?? e?.response?.status
}
