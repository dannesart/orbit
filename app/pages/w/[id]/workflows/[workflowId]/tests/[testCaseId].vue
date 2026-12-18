<script setup lang="ts">
// One Test case, at its own address (TestCaseEditor): its current revision, as saved now. Every member
// may look; whoever may change the Workflow may save its next revision. Working on it has the page's full
// attention (#97): its Workflow's header, places, Run and Designer step aside for quiet context and the way
// back to its Test suite (FocusedContext).
import type { TestCaseDetail } from '~~/server/utils/testCases'
import type { TestCaseResult } from '~~/server/utils/testRuns'
import { statusOf } from '~/definitions/library'
import type { ResultsHistory } from '~/testRuns/runner'
import { testResultsKey } from '~/testRuns/words'
import TestCaseEditor from '~/testCases/TestCaseEditor.vue'
import { testSuiteKey, testSuitePath } from '~/workflows/library'
import { useWorkflowPlace } from '~/workflows/place'
import FocusedContext from '~/workflows/FocusedContext.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const route = useRoute()
const caseId = computed(() => String(route.params.testCaseId))
const caseName = shallowRef<string | null>(null)
const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => `${caseName.value ?? 'Test case'} · ${w?.draft.name ?? 'Workflow'}`)
const { data: testCase, error, refresh } = useFetch<TestCaseDetail>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests/${caseId.value}`, {
  key: () => `test-case:${ws.value.id}:${caseId.value}`,
  getCachedData: () => undefined,
})
watchEffect(() => { caseName.value = testCase.value?.current.name ?? null })
const caseMissing = computed(() => statusOf(error.value) === 404)
// How it has fared (M9.3.3), read with it: the page opens once both have answered, so nothing moves as
// they arrive. Read again after a save (what's current changes) and after each run.
const { data: results, error: resultsError, refresh: refreshResults } = useFetch<{ results: TestCaseResult[] }>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests/${caseId.value}/results`, {
  key: () => testResultsKey(ws.value.id, id.value, caseId.value),
  getCachedData: () => undefined,
})
const history = computed<ResultsHistory>(() => ({ results: results.value?.results ?? null, failed: !results.value && !!resultsError.value, refresh: () => refreshResults() }))
const opened = computed(() => !!testCase.value && (!!results.value || !!resultsError.value))
function onSaved(saved: TestCaseDetail) {
  testCase.value = saved
  clearNuxtData(testSuiteKey(ws.value.id, id.value))
  void refreshResults()
}
</script>

<template>
  <main class="px-4 pt-6 pb-24 sm:px-6 sm:pt-8 lg:max-w-7xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <FocusedContext :back="testSuitePath(ws.id, id)" back-label="Back to its Test suite" :trail="[workflow!.draft.name, 'Test suite']" :title="testCase?.current.name ?? 'Test case'" />
      <section v-if="caseMissing" class="mt-8 max-w-xl card p-8" data-test-case-missing>
        <h2 class="text-xl font-semibold tracking-tight text-slate-900">This Test case can’t be found</h2>
        <p class="mt-2 text-slate-500">It isn’t one of {{ workflow!.draft.name }}’s Test cases.</p>
      </section>
      <div v-else-if="!testCase && error" class="mt-8 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-test-case-failed>
        <p class="font-medium text-slate-900">We couldn’t open this Test case</p>
        <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching it.</p>
        <button type="button" class="link mt-3 text-sm" @click="refresh()">Try again</button>
      </div>
      <div v-else-if="!opened" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Opening the Test case…</div>
      <TestCaseEditor v-else :key="testCase!.id" :workflow="workflow!" :workspace-id="ws.id" :test-case="testCase!" :may-edit="testCase!.mayEdit" :history="history" @saved="onSaved" />
    </WorkflowPlaceStates>
  </main>
</template>
