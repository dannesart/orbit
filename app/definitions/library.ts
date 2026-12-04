// The Definitions Library's places and states, apart from its pages so they can be tested without a
// browser. What a workspace's Definitions are, and who may make them, is always the server's answer
// (server/utils/definitions.ts); this only says what the page shows while it asks.
import type { DefinitionLibrary } from '~~/server/utils/definitions'

export const libraryPath = (workspaceId: string) => `/w/${workspaceId}/definitions`
export const newDefinitionPath = (workspaceId: string) => `/w/${workspaceId}/definitions/new`
export const definitionPath = (workspaceId: string, definitionId: string) => `/w/${workspaceId}/definitions/${definitionId}`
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
