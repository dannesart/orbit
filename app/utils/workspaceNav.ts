/** The places inside a workspace, in the order the navigation shows them. */
export type Place = 'home' | 'workflows' | 'definitions' | 'people' | 'settings'

export interface PlaceLink {
  key: Place
  label: string
  to: string
}

/**
 * Home, the workspace's Workflows and the Definitions they use, People and its settings. Settings is named for what you can
 * do there: "Settings" for the owner and stewards, "About" for members (it's read-only for them).
 */
export function workspacePlaces(workspaceId: string, canManage: boolean): PlaceLink[] {
  const base = `/w/${workspaceId}`
  return [
    { key: 'home', label: 'Home', to: base },
    { key: 'workflows', label: 'Workflows', to: `${base}/workflows` },
    { key: 'definitions', label: 'Definitions', to: `${base}/definitions` },
    { key: 'people', label: 'People', to: `${base}/people` },
    { key: 'settings', label: canManage ? 'Settings' : 'About', to: `${base}/settings` },
  ]
}

/** Which place a path inside the workspace is; anything else in it counts as Home. */
export function placeOf(path: string, workspaceId: string): Place {
  const rest = path.replace(/[?#].*$/, '').replace(/\/+$/, '').slice(`/w/${workspaceId}`.length)
  // Each Library and everything in it: a Workflow or a Definition, or a new one.
  if (rest === '/workflows' || rest.startsWith('/workflows/')) return 'workflows'
  if (rest === '/definitions' || rest.startsWith('/definitions/')) return 'definitions'
  if (rest === '/people') return 'people'
  if (rest === '/settings') return 'settings'
  return 'home'
}
