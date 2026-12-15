<script setup lang="ts">
// A new Test case for a Workflow (TestCaseEditor). It starts with what the Workflow's Input expects now
// (if it does) and an empty object, and expects success until the person says otherwise. Saved, it
// opens at its own address. Writing it has the page's full attention (#97: FocusedContext).
import type { TestCaseDetail, TestSuite } from '~~/server/utils/testCases'
import TestCaseEditor from '~/testCases/TestCaseEditor.vue'
import { testCasePath, testSuiteKey, testSuitePath } from '~/workflows/library'
import { useWorkflowPlace } from '~/workflows/place'
import FocusedContext from '~/workflows/FocusedContext.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => `New Test case · ${w?.draft.name ?? 'Workflow'}`)
// Whether the asking person may write Test cases here: the suite's answer (mayEditWorkflowDraft).
const { data: suite } = useFetch<TestSuite>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests`, {
  key: () => testSuiteKey(ws.value.id, id.value),
  getCachedData: () => undefined,
})
function onSaved(testCase: TestCaseDetail) {
  clearNuxtData(testSuiteKey(ws.value.id, id.value))
  navigateTo(testCasePath(ws.value.id, id.value, testCase.id), { replace: true })
}
</script>

<template>
  <main class="px-4 pt-6 pb-24 sm:px-6 sm:pt-8 lg:max-w-7xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <FocusedContext :back="testSuitePath(ws.id, id)" back-label="Back to its Test suite" :trail="[workflow!.draft.name, 'Test suite']" title="New Test case" />
      <div v-if="!suite" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Opening…</div>
      <p v-else-if="!suite.mayEdit" class="mt-8 max-w-xl text-sm text-slate-600" data-test-case-forbidden>Only those who may change this Workflow can write its Test cases.</p>
      <TestCaseEditor v-else :workflow="workflow!" :workspace-id="ws.id" :test-case="null" :may-edit="true" @saved="onSaved" />
    </WorkflowPlaceStates>
  </main>
</template>
