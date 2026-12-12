<!--
  A Knowledge document's tile: the navigation's Knowledge icon (an open book) on a quiet neutral ground,
  as Workflows have theirs. Documents have no icon or colour of their own; Orbit's pink stays for
  actions. Decorative: the title beside it says which document.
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
    data-knowledge-tile
  >
    <WorkspaceNavIcon name="knowledge" :class="glyphs[props.size]" />
  </span>
</template>
