<!--
  A Workflow's tile: the navigation's Workflows icon (one step handing on to the next) on a quiet
  neutral ground. Workflows have no icon or colour of their own; Orbit's pink stays for actions.
  Decorative: the name beside it says which Workflow.
-->
<script setup lang="ts">
const props = withDefaults(defineProps<{ size?: 'sm' | 'md' | 'lg' }>(), { size: 'md' })
const sizes = { sm: 'size-8 rounded-lg', md: 'size-10 rounded-xl', lg: 'size-12 rounded-2xl' } as const
const glyphs = { sm: 'size-4', md: 'size-5', lg: 'size-6' } as const
</script>

<template>
  <span
    aria-hidden="true"
    class="grid shrink-0 place-items-center bg-slate-100 text-slate-600 ring-1 ring-slate-200/80"
    :class="sizes[props.size]"
    data-workflow-tile
  >
    <WorkspaceNavIcon name="workflows" :class="glyphs[props.size]" />
  </span>
</template>
