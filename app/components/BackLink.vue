<!--
  The way back, at a page's top left: where there's no navigation rail to carry it (a page without
  one, or a workspace page below lg, where the rail is the bottom pill). The same accent arrow and the
  same words as the rail's way back (PlaceNav's `back`), its destination named, as text: touch has no
  tooltips. A plain link, so a page's own unsaved-change protection asks before it's followed.
-->
<script setup lang="ts">
defineProps<{ to: string; label: string }>()
</script>

<template>
  <NuxtLink :to="to" class="back-link" data-page-back>
    <WorkspaceNavIcon name="back" class="size-4 shrink-0" />
    {{ label }}
  </NuxtLink>
</template>
