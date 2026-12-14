<!--
  How a run or a step ended, as a small mark: done (a tick), didn't run or failed (a cross, or a pause
  for "didn't run"), not reached (an empty circle). Its words are always beside it; the mark only
  helps the eye.
-->
<script setup lang="ts">
import type { StepState } from './words'

const props = withDefaults(defineProps<{ outcome?: 'succeeded' | 'failed'; state?: StepState; size?: 'sm' | 'md' }>(), { outcome: undefined, state: undefined, size: 'md' })
const kind = computed<StepState>(() => props.state ?? (props.outcome === 'succeeded' ? 'succeeded' : 'failed'))
const tone: Record<StepState, string> = {
  succeeded: 'bg-emerald-50 text-emerald-600 ring-emerald-200',
  failed: 'bg-red-50 text-red-600 ring-red-200',
  refused: 'bg-amber-50 text-amber-700 ring-amber-200',
  not_reached: 'bg-white text-slate-300 ring-slate-200',
}
</script>

<template>
  <span class="grid shrink-0 place-items-center rounded-full ring-1" :class="[tone[kind], size === 'sm' ? 'size-6' : 'size-9']" aria-hidden="true">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" :class="size === 'sm' ? 'size-3.5' : 'size-4.5'">
      <path v-if="kind === 'succeeded'" d="m3.5 8.5 3 3 6-7" />
      <path v-else-if="kind === 'failed'" d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      <path v-else-if="kind === 'refused'" d="M6 4.5v7M10 4.5v7" />
      <circle v-else cx="8" cy="8" r="2" />
    </svg>
  </span>
</template>
