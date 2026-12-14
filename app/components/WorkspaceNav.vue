<!--
  The workspace navigation: Home, Workflows, Definitions, Features, Knowledge, People and Settings (About for members),
  as Orbit's place navigation (PlaceNav: the rail from lg up, the bottom pill below). It lives in the
  workspace layout (pages/w/[id].vue), so it stays mounted between pages.

  The way back from a page below a place (workspaceBack) is the rail's first item. Below lg, where
  the rail becomes the bottom pill, those pages show it at their top left instead (BackLink, hidden
  from lg up), as every page does on a phone.
-->
<script setup lang="ts">
const props = defineProps<{ variant: 'rail' | 'pill'; workspaceId: string; canManage: boolean }>()
const route = useRoute()

const places = computed(() => workspacePlaces(props.workspaceId, props.canManage).map((p) => ({
  ...p,
  icon: p.key === 'settings' && !props.canManage ? 'about' as const : p.key,
})))
const current = computed(() => placeOf(route.path, props.workspaceId))
const back = computed(() => (props.variant === 'rail' ? workspaceBack(route.path, props.workspaceId) ?? undefined : undefined))
</script>

<template>
  <PlaceNav :variant="variant" label="Workspace" :places="places" :groups="WORKSPACE_PLACE_GROUPS" :current="current" :back="back" />
</template>
