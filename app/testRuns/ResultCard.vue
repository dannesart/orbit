<!--
  One Test result at a glance: its verdict and one line of why, and, when it's no longer the Test case's
  current answer, why not. What was expected and what happened open on demand (ResultEvidence), apart.
  The place around it says what it's a result of: a Test case's name in a run, a moment in a history.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { TestResultView } from '~~/server/utils/testRuns'
import ResultEvidence from './ResultEvidence.vue'
import VerdictBadge from './VerdictBadge.vue'
import { verdictWhy } from './words'

const props = withDefaults(defineProps<{
  result: Pick<TestResultView, 'verdict' | 'observed' | 'met' | 'executionId'> & { testCase: Pick<TestResultView['testCase'], 'expectation'> }
  label: (ref: DefinitionRef) => string
  workspaceId: string
  /** Why it's no longer the current answer (changedSinceWords), or null: it is, or it isn't asked. */
  changedSince?: string | null
  /** Its evidence shown from the start. */
  open?: boolean
}>(), { changedSince: null, open: false })
const shown = ref(props.open)
const evidenceId = useId()
const why = computed(() => verdictWhy(props.result, props.label))
</script>

<template>
  <article class="min-w-0" :data-result-verdict="result.verdict">
    <div class="flex min-w-0 items-start gap-3">
      <!-- One width for every verdict where there's room, so what's beside it lines up from result to result -->
      <span class="mt-0.5 shrink-0 sm:w-[7.5rem]"><VerdictBadge :mark="result.verdict" :earlier="!!changedSince" /></span>
      <div class="min-w-0 flex-1">
        <slot name="title" />
        <p class="text-sm text-slate-700 [overflow-wrap:anywhere]" data-result-why>{{ why }}</p>
        <p v-if="changedSince" class="mt-0.5 text-xs text-amber-800" data-result-changed>{{ changedSince }}: this result is from before.</p>
        <slot name="meta" />
        <button type="button" class="link mt-1.5 text-left text-sm" :aria-expanded="shown" :aria-controls="evidenceId" data-result-toggle @click="shown = !shown">
          {{ shown ? 'Hide what was expected and what happened' : 'Show what was expected and what happened' }}
        </button>
      </div>
    </div>
    <ResultEvidence v-if="shown" :id="evidenceId" class="mt-3" :result="result" :label="label" :workspace-id="workspaceId" />
  </article>
</template>
