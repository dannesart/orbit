<!--
  Personal settings: the signed-in account's own area, independent of any workspace. People belong to
  workspaces, but workspaces don't own people, so it needs no membership and works the same for
  someone with one workspace, many, or none. Every page of it (Profile at /settings, Assistants at
  /settings/assistants) renders inside this frame, which keeps the header and Orbit's place
  navigation (PlaceNav, as in a workspace: the rail from lg up, the bottom pill below) mounted
  between them, so the moon glides. No workspace selector: this area belongs to the account.

  Assistants is offered only when assistant connections are available in this deployment. That's
  decided during server rendering, from the same request the catalogue uses (useAssistantConnections),
  so the navigation never gains or loses a place after the page is shown.

  The way back is where Personal settings was opened from (`back`, validated by safeDestination and
  never a page of the personal area itself: personalReturn), otherwise Orbit's arrival (`/`). It's the
  navigation's own first item (PlaceNav's `back`), named after the workspace it returns to when it's
  one of theirs; the places carry `back` along, so moving between them keeps it. Leaving with unsaved
  changes asks first, as any leaving does (the page's own guard). Planned, not offered yet:
  Preferences (personalNav.ts).
-->
<script setup lang="ts">
import type { WorkspaceView } from '~~/server/utils/workspaces'
import { statusOf } from '~/definitions/library'

const route = useRoute()
const { error } = await useAssistantConnections()
const back = computed(() => personalReturn(route.query.back) ?? undefined) // never one nested in another
const places = computed(() => personalPlaces({ back: back.value, assistants: statusOf(error.value) !== 404 }).map((p) => ({
  ...p,
  icon: p.key,
})))
const current = computed(() => personalPlaceOf(route.path))

// Only to name the way back: the list is the server's, so a remembered id never names anything else.
const { data: workspaces } = useFetch<WorkspaceView[]>('/api/workspaces', { lazy: true, server: false })
const way = computed(() => {
  const to = back.value ?? '/' // out of the personal area, never back into it
  const id = to.match(/^\/w\/([^/?#]+)/)?.[1]
  const workspace = id ? workspaces.value?.find((w) => w.id === id) : undefined
  return { to, label: workspace ? `Back to ${workspace.name}` : 'Back' }
})

// As in a workspace: pages may reach under a phone's safe areas, so the bottom pill can clear them itself.
useHead({ meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' }] })
</script>

<template>
  <div class="min-h-dvh">
    <!-- Orbit and the person, with no workspace in between: this area belongs to the account. -->
    <header class="relative z-20 border-b border-slate-200/70 bg-white/70 backdrop-blur">
      <div class="orbit-frame flex h-16 items-center justify-between gap-4">
        <div class="flex min-w-0 items-center gap-3">
          <OrbitMark />
          <span class="text-slate-300" aria-hidden="true">/</span>
          <span class="truncate text-sm font-medium text-slate-700">Personal settings</span>
        </div>
        <IdentityMenu class="shrink-0" />
      </div>
    </header>
    <div class="workspace-stage relative">
      <PlaceNav variant="rail" label="Personal settings" :places="places" :current="current" :back="way" />
      <NuxtPage />
      <PlaceNav variant="pill" label="Personal settings" :places="places" :current="current" :back="way" />
    </div>
  </div>
</template>
