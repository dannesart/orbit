<script setup lang="ts">
// One Test case, at its own address (TestCaseEditor): its current revision, as saved now. Every member
// may look; whoever may change the Workflow may save its next revision.
import type { TestCaseDetail } from '~~/server/utils/testCases'
import { statusOf } from '~/definitions/library'
import TestCaseEditor from '~/testCases/TestCaseEditor.vue'
import { testSuiteKey, testSuitePath } from '~/workflows/library'
import { useWorkflowPlace } from '~/workflows/place'
import WorkflowPlaceHeader from '~/workflows/WorkflowPlaceHeader.vue'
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
function onSaved(saved: TestCaseDetail) {
  testCase.value = saved
  clearNuxtData(testSuiteKey(ws.value.id, id.value))
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-7xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <BackLink :to="testSuitePath(ws.id, id)" label="Back to the Test suite" class="mb-4" />
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <WorkflowPlaceHeader :workflow="workflow!" :workspace-id="ws.id" current="tests" />
      <section v-if="caseMissing" class="mt-8 max-w-xl card p-8" data-test-case-missing>
        <h1 class="text-xl font-semibold tracking-tight text-slate-900">This Test case can’t be found</h1>
        <p class="mt-2 text-slate-500">It isn’t one of {{ workflow!.draft.name }}’s Test cases.</p>
      </section>
      <div v-else-if="!testCase && error" class="mt-8 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-test-case-failed>
        <p class="font-medium text-slate-900">We couldn’t open this Test case</p>
        <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching it.</p>
        <button type="button" class="link mt-3 text-sm" @click="refresh()">Try again</button>
      </div>
      <div v-else-if="!testCase" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Opening the Test case…</div>
      <TestCaseEditor v-else :key="testCase.id" :workflow="workflow!" :workspace-id="ws.id" :test-case="testCase" :may-edit="testCase.mayEdit" @saved="onSaved" />
    </WorkflowPlaceStates>
  </main>
</template>
