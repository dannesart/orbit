<!--
  The whole suite at a glance, beside its Test case count (suiteStatus): a compact status that opens the
  suite's last run. While the suite runs it says so, in the same place, until the result is shown. It
  never claims an outcome for a suite its last run doesn't cover: "Changed since last run", with what
  changed for those who ask (its title, and screen readers); each Test case also says it.
-->
<script setup lang="ts">
import type { TestStatus } from '~~/server/utils/testRuns'
import { type SuiteMark, suiteRunningWords, suiteStatus } from './words'

const props = withDefaults(defineProps<{ suite: TestStatus['suite']; runPath: string | null; testCases: number; running?: boolean }>(), { running: false })
const said = computed(() => suiteStatus(props.suite))
const CHIP = 'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap'
const TONE: Record<SuiteMark, string> = {
  passed: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
  failed: 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100',
  incomplete: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
  changed: 'border-dashed border-amber-300 bg-white text-amber-800 hover:bg-amber-50',
  never: 'border-slate-200 bg-white text-slate-500',
}
</script>

<template>
  <span v-if="running" :class="[CHIP, 'border-slate-200 bg-white text-slate-600']" data-suite-status="running">
    <Spinner />
    {{ suiteRunningWords(testCases) }}
  </span>
  <NuxtLink
    v-else-if="suite && runPath"
    :to="runPath"
    :class="[CHIP, TONE[said.mark], 'transition focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-1 focus-visible:outline-none']"
    :title="said.detail ?? undefined"
    :data-suite-status="said.mark"
  >
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-3.5" aria-hidden="true">
      <path v-if="said.mark === 'passed'" d="m3.5 8.5 3 3 6-7" />
      <path v-else-if="said.mark === 'failed'" d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      <path v-else-if="said.mark === 'incomplete'" d="M6 4.5v7M10 4.5v7" />
      <path v-else d="M12.75 8a4.75 4.75 0 1 1-1.4-3.36M12.75 2.75v2.5h-2.5" />
    </svg>
    {{ said.words }}<span class="sr-only"><template v-if="said.detail">. {{ said.detail }}</template> Opens the suite’s last run.</span>
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="-mr-0.5 size-3 opacity-60" aria-hidden="true">
      <path d="m6 4 4 4-4 4" />
    </svg>
  </NuxtLink>
  <span v-else :class="[CHIP, TONE.never]" data-suite-status="never">
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" class="size-3.5" aria-hidden="true"><circle cx="8" cy="8" r="4.5" /></svg>
    Not run yet
  </span>
</template>
