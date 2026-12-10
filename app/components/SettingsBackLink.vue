<!--
  The way back from the personal area: to where Personal settings was opened from (`back`, validated
  by safeDestination, and never a page of the personal area itself: personalReturn), named after its
  workspace when it's one of theirs; otherwise Orbit's arrival (`/`). The personal area's places
  carry `back` along, so it holds on every page of it.
-->
<script setup lang="ts">
import type { WorkspaceView } from '~~/server/utils/workspaces'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'

const route = useRoute()
const back = computed(() => personalReturn(route.query.back) ?? '/') // out of the personal area, never back into it
// Only to name the way back: the list is the server's, so a remembered id never names anything else.
const { data: workspaces } = useFetch<WorkspaceView[]>('/api/workspaces', { lazy: true, server: false })
const label = computed(() => {
  const id = back.value.match(/^\/w\/([^/?#]+)/)?.[1]
  const workspace = id ? workspaces.value?.find((w) => w.id === id) : undefined
  return workspace ? workspace.name : 'Back'
})
</script>

<template>
  <NuxtLink :to="back" class="back-link" data-settings-back>
    <DefinitionsIcon name="chevron" class="size-4 shrink-0 rotate-180" />
    {{ label }}
  </NuxtLink>
</template>
