<!--
  A Test case's verdict (or a run's outcome), at a glance: a small mark and its word, always both, so
  neither colour nor shape carries it alone. A result that's no longer the Test case's current answer
  (earlier) keeps its verdict, outlined and dashed: it says what happened then, never what would now.
-->
<script setup lang="ts">
import { MARK_WORDS, type Mark } from './words'

const props = withDefaults(defineProps<{ mark: Mark; earlier?: boolean; size?: 'sm' | 'md'; words?: string }>(), { earlier: false, size: 'sm', words: undefined })
const TONE: Record<Mark, string> = {
  passed: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  failed: 'border-red-200 bg-red-50 text-red-700',
  not_run: 'border-amber-200 bg-amber-50 text-amber-800',
  never: 'border-slate-200 bg-white text-slate-500',
}
const said = computed(() => props.words ?? MARK_WORDS[props.mark])
</script>

<template>
  <span
    class="inline-flex shrink-0 items-center gap-1.5 rounded-full border font-medium whitespace-nowrap"
    :class="[TONE[mark], earlier ? 'border-dashed !bg-white' : '', size === 'md' ? 'px-3 py-1 text-sm' : 'px-2.5 py-0.5 text-xs']"
    :data-verdict="mark"
    :data-earlier="earlier ? '' : undefined"
  >
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" :class="size === 'md' ? 'size-4' : 'size-3.5'" aria-hidden="true">
      <path v-if="mark === 'passed'" d="m3.5 8.5 3 3 6-7" />
      <path v-else-if="mark === 'failed'" d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      <path v-else-if="mark === 'not_run'" d="M6 4.5v7M10 4.5v7" />
      <circle v-else cx="8" cy="8" r="4.5" />
    </svg>
    {{ said }}
  </span>
</template>
