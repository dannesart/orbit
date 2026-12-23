<script setup lang="ts">
// One of the person's own Test case suggestions (Mission 10.2), reviewed in the Test case editor, from the
// suite or from the address their assistant gave them: exactly what was suggested, everything editable as in
// any new Test case. Add to suite makes the Test case, as theirs, and removes the suggestion in the same
// step; Dismiss removes it for good; leaving keeps it waiting. Private: only its person can open it. Anyone
// else, and one that isn't waiting any more, finds that it isn't here.
import type { TestCaseDetail } from '~~/server/utils/testCases'
import type { TestCaseSuggestionDetail } from '~~/server/utils/testCaseSuggestions'
import { statusOf } from '~/definitions/library'
import TestCaseEditor from '~/testCases/TestCaseEditor.vue'
import { testCasePath, testSuggestionsKey, testSuiteKey, testSuitePath } from '~/workflows/library'
import { useWorkflowPlace } from '~/workflows/place'
import FocusedContext from '~/workflows/FocusedContext.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const route = useRoute()
const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => `Suggested Test case · ${w?.draft.name ?? 'Workflow'}`)
const suggestionId = computed(() => String(route.params.suggestionId))
const { data: suggestion, error, refresh } = useFetch<TestCaseSuggestionDetail>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests/suggestions/${suggestionId.value}`, {
  key: () => `test-suggestion:${ws.value.id}:${id.value}:${suggestionId.value}`,
  getCachedData: () => undefined,
})
const gone = computed(() => statusOf(error.value) === 404)
// Attention (the bell and Home) counts what's still waiting: asked again the moment this one is resolved here,
// or found already resolved (elsewhere, another tab), so neither keeps counting it.
const attention = useAttention()
if (import.meta.client) watch(gone, (isGone) => { if (isGone) void attention.refresh(ws.value.id, 'resolved') }, { immediate: true })
const retryingSuggestion = ref(false)
async function retrySuggestion() {
  retryingSuggestion.value = true
  await refresh()
  retryingSuggestion.value = false
}

function onSaved(testCase: TestCaseDetail) {
  void attention.refresh(ws.value.id, 'resolved')
  clearNuxtData(testSuiteKey(ws.value.id, id.value))
  clearNuxtData(testSuggestionsKey(ws.value.id, id.value))
  navigateTo(testCasePath(ws.value.id, id.value, testCase.id), { replace: true })
}
function onDismissed() {
  void attention.refresh(ws.value.id, 'resolved')
  clearNuxtData(testSuggestionsKey(ws.value.id, id.value))
  navigateTo(testSuitePath(ws.value.id, id.value), { replace: true })
}
</script>

<template>
  <main class="px-4 pt-6 pb-24 sm:px-6 sm:pt-8 lg:max-w-7xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <FocusedContext :back="testSuitePath(ws.id, id)" back-label="Back to its Test suite" :trail="[workflow!.draft.name, 'Test suite']" title="Suggested Test case" />
      <TestCaseEditor
        v-if="suggestion"
        :key="suggestion.id"
        :workflow="workflow!"
        :workspace-id="ws.id"
        :test-case="null"
        :may-edit="suggestion.mayAdd"
        :suggestion="suggestion"
        @saved="onSaved"
        @dismissed="onDismissed"
      />
      <div v-else-if="gone" class="mt-8 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" data-suggestion-gone>
        <p class="font-medium text-slate-900">This suggestion isn’t waiting any more</p>
        <p class="mt-1 text-sm text-pretty text-slate-500">It was added to the Test suite or dismissed. A suggestion is only ever shown to the person it was made for.</p>
        <NuxtLink :to="testSuitePath(ws.id, id)" class="link mt-3 inline-block text-sm">Back to the Test suite</NuxtLink>
      </div>
      <div v-else-if="error" class="mt-8 max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-suggestion-failed>
        <p class="font-medium text-slate-900">We couldn’t load this suggestion</p>
        <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
        <button type="button" :disabled="retryingSuggestion" class="link mt-3 text-sm" @click="retrySuggestion">{{ retryingSuggestion ? 'Trying again…' : 'Try again' }}</button>
      </div>
      <div v-else class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Opening…</div>
    </WorkflowPlaceStates>
  </main>
</template>
