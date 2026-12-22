// The Workflows Library's places and states, apart from its pages so they can be tested without a
// browser, as app/definitions/library.ts is for Definitions. What a workspace's Workflows are, and
// who may make or change them, is always the server's answer (server/utils/workflows.ts).
import type { WorkflowLibrary } from '~~/server/utils/workflows'

export const workflowsPath = (workspaceId: string) => `/w/${workspaceId}/workflows`
export const newWorkflowPath = (workspaceId: string) => `/w/${workspaceId}/workflows/new`
/** A Workflow's overview: its home (identity, the journey as saved, its runs). */
export const workflowPath = (workspaceId: string, workflowId: string) => `/w/${workspaceId}/workflows/${workflowId}`
/** Its Designer, where its composition is built and changed; with `mapping`, a Transform step's Mapping open in Mapping Studio. */
export const designerPath = (workspaceId: string, workflowId: string, mapping?: string) =>
  `/w/${workspaceId}/workflows/${workflowId}/designer${mapping ? `?mapping=${encodeURIComponent(mapping)}` : ''}`
/** The key the Library's list is fetched (and refreshed) under. */
export const workflowsKey = (workspaceId: string) => `workflows:${workspaceId}`
/** A Workflow's own places, beside its Overview: its Test suite (and each Test case in it), and its runs. */
export const testSuitePath = (workspaceId: string, workflowId: string) => `/w/${workspaceId}/workflows/${workflowId}/tests`
export const newTestCasePath = (workspaceId: string, workflowId: string) => `/w/${workspaceId}/workflows/${workflowId}/tests/new`
export const testCasePath = (workspaceId: string, workflowId: string, testCaseId: string) => `/w/${workspaceId}/workflows/${workflowId}/tests/${testCaseId}`
/** One of the person's own Test case suggestions, reviewed in the Test case editor (the address an assistant gives them). */
export const testSuggestionPath = (workspaceId: string, workflowId: string, suggestionId: string) => `/w/${workspaceId}/workflows/${workflowId}/tests/suggestions/${suggestionId}`
export const workflowRunsPath = (workspaceId: string, workflowId: string) => `/w/${workspaceId}/workflows/${workflowId}/executions`
/** A Workflow's places, as its header names them. */
export type WorkflowPlace = 'overview' | 'tests' | 'executions'
export const WORKFLOW_PLACES: readonly WorkflowPlace[] = ['overview', 'tests', 'executions']
export const workflowPlacePath = (workspaceId: string, workflowId: string, place: WorkflowPlace) =>
  place === 'tests' ? testSuitePath(workspaceId, workflowId) : place === 'executions' ? workflowRunsPath(workspaceId, workflowId) : workflowPath(workspaceId, workflowId)
/** The place a `from` names (an address's query), or the Overview: never anything else. */
export const workflowPlaceOf = (from: unknown): WorkflowPlace => (WORKFLOW_PLACES as readonly unknown[]).includes(from) ? from as WorkflowPlace : 'overview'
/** Editing a Workflow's name and description, by itself, from one of its places (and back to it). */
export const workflowDetailsPath = (workspaceId: string, workflowId: string, from: WorkflowPlace) =>
  `/w/${workspaceId}/workflows/${workflowId}/details${from === 'overview' ? '' : `?from=${from}`}`
/** A Workflow's Test suite, as asked for: fresh each time (a save elsewhere makes it stale). */
export const testSuiteKey = (workspaceId: string, workflowId: string) => `test-suite:${workspaceId}:${workflowId}`
/** The person's own suggestions waiting in a Workflow, as asked for: fresh each time. */
export const testSuggestionsKey = (workspaceId: string, workflowId: string) => `test-suggestions:${workspaceId}:${workflowId}`

/**
 * What the Library shows: still loading, the request failed, there are none, or the list. An empty
 * list is only ever the server's answer, never what a failed or unfinished request looks like.
 */
export type WorkflowsState = 'loading' | 'failed' | 'empty' | 'listed'
export function workflowsState(pending: boolean, error: unknown, data: WorkflowLibrary | null | undefined): WorkflowsState {
  if (error) return 'failed'
  if (!data) return pending ? 'loading' : 'failed'
  return data.workflows.length ? 'listed' : 'empty'
}

/** The Workflows whose name or description contains the search, ignoring case and surrounding spaces; all for an empty one. */
export function searchWorkflows<W extends { name: string; description: string }>(workflows: readonly W[], query: string): W[] {
  const q = query.trim().toLocaleLowerCase()
  if (!q) return [...workflows]
  return workflows.filter((w) => w.name.toLocaleLowerCase().includes(q) || w.description.toLocaleLowerCase().includes(q))
}

/** Cards in a grid, or compact rows: remembered per browser, apart from the Definitions Library's choice. */
export type WorkflowsView = 'grid' | 'list'
export const WORKFLOWS_VIEW_KEY = 'orbit:workflows-view'
export const workflowsViewOf = (stored: unknown): WorkflowsView => (stored === 'list' ? 'list' : 'grid')
