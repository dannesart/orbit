<!--
  When someone is working on something, it has their full attention (#97): a Workflow's details, one
  of its Test cases. Its Workflow's header, its places, Run and Open Designer step aside; what stays is
  quiet context (where this belongs) and the way back, as in Mapping Studio. The last part is the
  page's title. A plain link back, so the page's own unsaved-work protection asks before it's followed.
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
  <div class="flex min-w-0 items-center gap-2" data-focused-context>
    <NuxtLink :to="back" class="btn-icon btn-compact shrink-0 rounded-full text-accent-600 hover:bg-accent-50 hover:text-accent-700" :aria-label="backLabel" :title="backLabel" data-focused-back>
      <WorkspaceNavIcon name="back" class="size-5" />
    </NuxtLink>
    <p class="flex min-w-0 items-center gap-2 text-sm text-slate-500">
      <template v-for="part in trail" :key="part">
        <span class="max-w-48 truncate" data-focused-trail>{{ part }}</span>
        <span class="text-slate-300" aria-hidden="true">›</span>
      </template>
    </p>
    <h1 class="min-w-0 truncate text-sm font-semibold text-slate-900" data-focused-title>{{ title }}</h1>
  </div>
</template>
