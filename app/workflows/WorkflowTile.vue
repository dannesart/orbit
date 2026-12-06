<!--
  A Workflow's tile: the navigation's Workflows icon (one step handing on to the next) on a quiet
  neutral ground. Workflows have no icon or colour of their own; Orbit's pink stays for actions.
  Decorative: the name beside it says which Workflow.
-->
<script setup lang="ts">
withDefaults(defineProps<{ size?: 'sm' | 'md' }>(), { size: 'md' })
</script>

<template>
  <span
    aria-hidden="true"
    class="grid shrink-0 place-items-center bg-slate-100 text-slate-600 ring-1 ring-slate-200/80"
    :class="size === 'sm' ? 'size-8 rounded-lg' : 'size-10 rounded-xl'"
    data-workflow-tile
  >
    <WorkspaceNavIcon name="workflows" :class="size === 'sm' ? 'size-4' : 'size-5'" />
  </span>
</template>
