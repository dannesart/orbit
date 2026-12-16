<!--
  When someone is working on something, it has their full attention (#97): a Workflow's details, one
  of its Test cases. Its Workflow's header, its places, Run and Open Designer step aside; what stays is
  quiet context (where this belongs, and the way back, as in Mapping Studio) above the page's own title.
  A plain link back, so the page's own unsaved-work protection asks before it's followed.
-->
<script setup lang="ts">
defineProps<{
  back: string
  /** Where the way back leads, in words: its label and tooltip. */
  backLabel: string
  /** Where this belongs, outermost first: quiet. */
  trail: readonly string[]
  /** What's being worked on: the page's heading. */
  title: string
}>()
</script>

<template>
  <header class="min-w-0" data-focused-context>
    <nav aria-label="Where this belongs" class="-ml-2 flex min-w-0 items-center gap-1.5 text-sm text-slate-500">
      <NuxtLink :to="back" class="btn-icon btn-compact shrink-0 rounded-full text-accent-600 hover:bg-accent-50 hover:text-accent-700" :aria-label="backLabel" :title="backLabel" data-focused-back>
        <WorkspaceNavIcon name="back" class="size-5" />
      </NuxtLink>
      <template v-for="(part, i) in trail" :key="part">
        <span v-if="i" class="text-slate-300" aria-hidden="true">›</span>
        <span class="max-w-56 truncate" data-focused-trail>{{ part }}</span>
      </template>
    </nav>
    <h1 class="page-title mt-2 [overflow-wrap:anywhere]" data-focused-title>{{ title }}</h1>
  </header>
</template>
