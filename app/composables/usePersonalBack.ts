import type { WorkspaceView } from '~~/server/utils/workspaces'

/**
 * Personal settings' way back: where it was opened from (`back`, validated by safeDestination and
 * never a page of the personal area itself: personalReturn), otherwise Orbit's arrival (`/`), named
 * after the workspace it returns to when it's one of theirs. Shared by the rail (pages/settings.vue)
 * and each page's top-left way back below lg (BackLink), under one key, so it's asked for once: a
 * second caller waits for the request already on its way (dedupe 'defer') rather than cancelling it.
 */
export function usePersonalBack() {
  const route = useRoute()
  // Only to name the way back: the list is the server's, so a remembered id never names anything else.
  const { data: workspaces } = useFetch<WorkspaceView[]>('/api/workspaces', { key: 'personal-back:workspaces', lazy: true, server: false, dedupe: 'defer' })
  return computed(() => {
    const to = personalReturn(route.query.back) ?? '/' // out of the personal area, never back into it
    const id = to.match(/^\/w\/([^/?#]+)/)?.[1]
    const workspace = id ? workspaces.value?.find((w) => w.id === id) : undefined
    return { to, label: workspace ? `Back to ${workspace.name}` : 'Back' }
  })
}
