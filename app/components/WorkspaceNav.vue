<!--
  The workspace navigation: Home, Workflows, Definitions, People and Settings (About for members),
  as Orbit's place navigation (PlaceNav: the rail from lg up, the bottom pill below). It lives in the
  workspace layout (pages/w/[id].vue), so it stays mounted between pages.
-->
<script setup lang="ts">
const props = defineProps<{ variant: 'rail' | 'pill'; workspaceId: string; canManage: boolean }>()
const route = useRoute()

const places = computed(() => workspacePlaces(props.workspaceId, props.canManage).map((p) => ({
  ...p,
  icon: p.key === 'settings' && !props.canManage ? 'about' as const : p.key,
})))
const current = computed(() => placeOf(route.path, props.workspaceId))
</script>

<template>
  <PlaceNav :variant="variant" label="Workspace" :places="places" :current="current" />
</template>
