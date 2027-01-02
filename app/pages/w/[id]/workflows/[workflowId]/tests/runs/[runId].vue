<script setup lang="ts">
// One Test run, at its own address (Mission 9.3.3): its record, as it was made and as it stays. What it set
// out to run, when and by whom, the save it challenged, its outcome, and each Test case's
// result in order: the verdict and why at a glance, and what was expected beside what happened on demand
// (a result that didn't pass shows it from the start). A record of then: whether a Test case or the
// Workflow has changed since is said where they're current (the Test suite, each Test case).
import type { DefinitionRef } from '#shared/features/definitions'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { TestRunView } from '~~/server/utils/testRuns'
import { definitionCatalogue } from '~/definitions/catalogue'
import { catalogueKey, statusOf } from '~/definitions/library'
import { momentOf, personWords } from '~/executions/words'
import ResultCard from '~/testRuns/ResultCard.vue'
import VerdictBadge from '~/testRuns/VerdictBadge.vue'
import { OUTCOME_WORDS, countsWords, outcomeMark, runTitle } from '~/testRuns/words'
import { testCasePath, testSuitePath } from '~/workflows/library'
import { useWorkflowPlace } from '~/workflows/place'
import FocusedContext from '~/workflows/FocusedContext.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const route = useRoute()
const runId = computed(() => String(route.params.runId))
const titled = shallowRef<string | null>(null)
const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => `${titled.value ?? 'Test run'} · ${w?.draft.name ?? 'Workflow'}`)
const { data: run, error, refresh } = useFetch<TestRunView>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests/runs/${runId.value}`, {
  key: () => `test-run:${ws.value.id}:${runId.value}`,
})
const title = computed(() => (run.value ? runTitle(run.value, run.value.results[0]?.testCase.name) : 'Test run'))
watchEffect(() => { titled.value = run.value ? title.value : null })
const runMissing = computed(() => statusOf(error.value) === 404)
const { data: catalogueAnswer } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${ws.value.id}/definitions/catalogue`, { key: catalogueKey(ws.value.id), lazy: true })
const catalogue = computed(() => (catalogueAnswer.value ? definitionCatalogue(ws.value.id, catalogueAnswer.value) : null))
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`
const retryingRun = ref(false)
async function retryRun() {
  retryingRun.value = true
  await refresh()
  retryingRun.value = false
}
</script>

<template>
  <main class="px-4 pt-6 pb-24 sm:px-6 sm:pt-8 lg:max-w-5xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <FocusedContext :back="testSuitePath(ws.id, id)" back-label="Back to its Test suite" :trail="[workflow!.draft.name, 'Test suite']" :title="title" />

      <section v-if="runMissing" class="mt-8 max-w-xl card p-8" data-test-run-missing>
        <h2 class="text-xl font-semibold tracking-tight text-slate-900">This run can’t be found</h2>
        <p class="mt-2 text-slate-500">It isn’t one of {{ workflow!.draft.name }}’s Test runs.</p>
      </section>
      <div v-else-if="!run && error" class="mt-8 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-test-run-failed>
        <p class="font-medium text-slate-900">We couldn’t open this run</p>
        <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching it.</p>
        <button type="button" :disabled="retryingRun" class="link mt-3 text-sm" @click="retryRun">{{ retryingRun ? 'Trying again…' : 'Try again' }}</button>
      </div>
      <div v-else-if="!run" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Opening the run…</div>

      <template v-else>
        <!-- The run as a whole: its outcome, counted; when, by whom, and what it challenged -->
        <section class="mt-6 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-3xl border border-slate-200/80 bg-white px-5 py-4 shadow-card" :data-outcome="run.outcome" data-test-run-summary>
          <VerdictBadge :mark="outcomeMark(run.outcome)" :words="OUTCOME_WORDS[run.outcome]" size="md" />
          <div class="min-w-0 flex-1">
            <p class="font-medium text-slate-900" data-test-run-counts>{{ countsWords(run.counts) }}</p>
            <p class="mt-0.5 text-sm text-slate-500">
              {{ momentOf(run.startedAt) }} · by {{ personWords(run.startedBy) }}<template v-if="run.save"> · challenged the Workflow as saved {{ momentOf(run.save.savedAt) }}</template><template v-if="run.workflow.name !== workflow!.draft.name">, when it was called {{ run.workflow.name }}</template>
            </p>
          </div>
        </section>
        <p v-if="run.outcome === 'incomplete'" class="mt-2 text-sm text-slate-600" data-test-run-incomplete>
          Incomplete: nothing failed, but not every Test case could run, so the suite didn’t pass.
        </p>

        <!-- Each Test case's result, in the order it ran -->
        <h2 class="mt-8 text-base font-semibold text-slate-900">Results</h2>
        <ol class="mt-3 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-card" data-test-run-results>
          <li v-for="r in run.results" :key="r.position" class="px-4 py-4 sm:px-5" :data-result="r.testCase.id">
            <ResultCard :result="r" :label="label" :workspace-id="ws.id" :open="r.verdict !== 'passed' || run.results.length === 1">
              <template #title>
                <p class="flex flex-wrap items-baseline gap-x-2">
                  <NuxtLink :to="testCasePath(ws.id, id, r.testCase.id)" class="font-semibold text-slate-900 hover:underline" data-result-test-case>{{ r.testCase.name }}</NuxtLink>
                  <span class="text-xs text-slate-500">revision {{ r.testCase.revision }}</span>
                </p>
              </template>
            </ResultCard>
          </li>
        </ol>
      </template>
    </WorkflowPlaceStates>
  </main>
</template>
