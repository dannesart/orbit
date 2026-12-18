<!--
  One result's evidence, opened on demand: what the Test case expected (its revision's expectation, with
  whether each expected reason occurred) beside what actually happened (the boundary's answer, as
  recorded, and its Execution when it ran). Always two parts, never blended: an intention and evidence.
  Long lists show their first few, and the rest when asked.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { TestResultView } from '~~/server/utils/testRuns'
import { executionPath } from '~/executions/words'
import { actualView, expectedView } from './words'

const props = defineProps<{ result: Pick<TestResultView, 'observed' | 'met' | 'executionId'> & { testCase: Pick<TestResultView['testCase'], 'expectation'> }; label: (ref: DefinitionRef) => string; workspaceId: string }>()
const FIRST = 5
const expected = computed(() => expectedView(props.result.testCase.expectation, props.result.met))
const actual = computed(() => actualView(props.result.observed, props.label))
const allExpected = ref(false)
const allActual = ref(false)
</script>

<template>
  <!-- Side by side where it has room (its own width, not the window's: it also sits in narrow panels), stacked otherwise -->
  <div class="@container" data-result-evidence>
  <div class="grid gap-3 @xl:grid-cols-2">
    <section class="min-w-0 rounded-2xl bg-slate-50 px-4 py-3" data-result-expected>
      <h4 class="text-xs font-semibold text-slate-500">Expected</h4>
      <p class="mt-1 text-sm text-slate-800">{{ expected.says }}</p>
      <ul v-if="expected.reasons.length" class="mt-2 flex flex-col gap-1.5 text-sm [overflow-wrap:anywhere]" data-expected-reasons>
        <li v-for="(r, i) in allExpected ? expected.reasons : expected.reasons.slice(0, FIRST)" :key="i" class="flex items-start gap-2" :data-met="r.met === null ? 'unknown' : String(r.met)">
          <span class="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full" :class="r.met === true ? 'bg-emerald-100 text-emerald-700' : r.met === false ? 'bg-red-100 text-red-700' : 'bg-slate-200 text-slate-500'" aria-hidden="true">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" class="size-2.5">
              <path v-if="r.met === true" d="m3.5 8.5 3 3 6-7" />
              <path v-else-if="r.met === false" d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
              <path v-else d="M4.5 8h7" />
            </svg>
          </span>
          <span class="min-w-0 flex-1 text-slate-700">
            {{ r.words }}
            <span class="text-xs" :class="r.met === true ? 'text-emerald-700' : r.met === false ? 'text-red-700' : 'text-slate-500'">· {{ r.met === true ? 'occurred' : r.met === false ? 'didn’t occur' : 'not judged' }}</span>
          </span>
        </li>
      </ul>
      <button v-if="expected.reasons.length > FIRST" type="button" class="link mt-1.5 text-xs" :aria-expanded="allExpected" data-expected-all @click="allExpected = !allExpected">
        {{ allExpected ? 'Show fewer' : `Show all ${expected.reasons.length}` }}
      </button>
      <p v-if="expected.more" class="mt-1.5 text-xs text-slate-500" data-expected-more>
        And {{ expected.more.count }} more expected {{ expected.more.count === 1 ? 'reason' : 'reasons' }}<template v-if="expected.more.met !== null">, {{ expected.more.met }} of which occurred</template>. All of them are in the Test case.
      </p>
    </section>

    <section class="min-w-0 rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200/80" data-result-actual>
      <h4 class="text-xs font-semibold text-slate-500">What happened</h4>
      <p class="mt-1 text-sm text-slate-800">{{ actual.says }}</p>
      <ul v-if="actual.reasons.length" class="mt-2 list-disc pl-5 text-sm text-slate-700 [overflow-wrap:anywhere]" data-actual-reasons>
        <li v-for="(r, i) in allActual ? actual.reasons : actual.reasons.slice(0, FIRST)" :key="i">{{ r }}</li>
      </ul>
      <button v-if="actual.reasons.length > FIRST" type="button" class="link mt-1.5 text-xs" :aria-expanded="allActual" data-actual-all @click="allActual = !allActual">
        {{ allActual ? 'Show fewer' : `Show all ${actual.reasons.length}` }}
      </button>
      <p v-if="actual.more" class="mt-1.5 text-xs text-slate-500" data-actual-more>
        And {{ actual.more }} more {{ actual.more === 1 ? 'reason' : 'reasons' }}: Orbit keeps the first ones.
      </p>
      <NuxtLink v-if="result.executionId" :to="executionPath(workspaceId, result.executionId)" class="link mt-2 inline-block text-sm" data-result-execution>Open its Execution</NuxtLink>
    </section>
  </div>
  </div>
</template>
