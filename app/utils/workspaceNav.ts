/** The places inside a workspace, in the order the navigation shows them. */
export type Place = 'home' | 'workflows' | 'executions' | 'definitions' | 'features' | 'knowledge' | 'people' | 'settings'

export interface PlaceLink {
  key: Place
  label: string
  to: string
}

/**
 * Home, the workspace's Workflows and their Executions (runs), the Definitions and Features they use, its Knowledge, People and its settings. Settings is named for what you can
 * do there: "Settings" for the owner and stewards, "About" for members (it's read-only for them).
 */
export function workspacePlaces(workspaceId: string, canManage: boolean): PlaceLink[] {
  const base = `/w/${workspaceId}`
  return [
    { key: 'home', label: 'Home', to: base },
    { key: 'workflows', label: 'Workflows', to: `${base}/workflows` },
    { key: 'executions', label: 'Executions', to: `${base}/executions` },
    { key: 'definitions', label: 'Definitions', to: `${base}/definitions` },
    { key: 'features', label: 'Features', to: `${base}/features` },
    { key: 'knowledge', label: 'Knowledge', to: `${base}/knowledge` },
    { key: 'people', label: 'People', to: `${base}/people` },
    { key: 'settings', label: canManage ? 'Settings' : 'About', to: `${base}/settings` },
  ]
}

/**
 * How the desktop rail groups the places (no headings: the gap says it): what you build and run; what
 * it's built from and knows; who's here and how it's set up. The phone's pill keeps one row.
 */
export const WORKSPACE_PLACE_GROUPS: readonly (readonly Place[])[] = [
  ['home', 'workflows', 'executions'],
  ['definitions', 'features', 'knowledge'],
  ['people', 'settings'],
]

/** The way back from a page: where it leads, and its accessible name (also its tooltip and visible text). */
export interface WayBack {
  to: string
  label: string
}

/**
 * The way back from a page below one of the workspace's places (a new or opened Definition, a new
 * Workflow, a Workflow's Designer, a Feature, a Knowledge document): to that place's Library. The places themselves have none: the
 * navigation already leads between them. Derived from the address alone, so the server renders it.
 */
export function workspaceBack(path: string, workspaceId: string): WayBack | null {
  const base = `/w/${workspaceId}`
  const rest = path.replace(/[?#].*$/, '').replace(/\/+$/, '').slice(base.length)
  if (rest.startsWith('/workflows/')) return { to: `${base}/workflows`, label: 'Back to Workflows' }
  if (rest.startsWith('/executions/')) return { to: `${base}/executions`, label: 'Back to Executions' }
  if (rest.startsWith('/definitions/')) return { to: `${base}/definitions`, label: 'Back to Definitions' }
  if (rest.startsWith('/features/')) return { to: `${base}/features`, label: 'Back to Features' }
  if (rest.startsWith('/knowledge/')) return { to: `${base}/knowledge`, label: 'Back to Knowledge' }
  return null
}

/** Which place a path inside the workspace is; anything else in it counts as Home. */
export function placeOf(path: string, workspaceId: string): Place {
  const rest = path.replace(/[?#].*$/, '').replace(/\/+$/, '').slice(`/w/${workspaceId}`.length)
  // Each Library and everything in it: a Workflow, a Definition, a Feature or a Knowledge document, or a new one.
  if (rest === '/workflows' || rest.startsWith('/workflows/')) return 'workflows'
  if (rest === '/executions' || rest.startsWith('/executions/')) return 'executions'
  if (rest === '/definitions' || rest.startsWith('/definitions/')) return 'definitions'
  if (rest === '/features' || rest.startsWith('/features/')) return 'features'
  if (rest === '/knowledge' || rest.startsWith('/knowledge/')) return 'knowledge'
  if (rest === '/people') return 'people'
  if (rest === '/settings') return 'settings'
  return 'home'
}
