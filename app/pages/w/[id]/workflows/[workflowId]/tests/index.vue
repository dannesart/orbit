<script setup lang="ts">
// A Workflow's Test suite: the Test cases that challenge it, each what it's given and what should happen,
// and how each fared (Mission 9.3.3). A suite is simply the Workflow's Test cases: there's nothing to make
// before the first. Every member may look and run them; whoever may change the Workflow may write them.
//
// At a glance: each Test case's latest verdict (an earlier one, from before the Test case or the Workflow
// changed, says so: it's never shown as current), and beside the count the whole suite's status from its
// last run (SuiteStatus: "All tests passed", "1 of 2 failed", or "Changed since last run" when that run no
// longer covers the suite), opening it. A Test case that hasn't run hasn't passed or failed, and says so.
// The evidence is a step away: in each run's own record, and in each Test case's history. Nothing moves
// as the status arrives or is read again: the list is shown with it, and a run's result replaces
// "Running…" in one step.
//
// The person's own Test case suggestions (Mission 10.2), when any wait: a compact chip in the toolbar beside
// the count and the suite's status ("3 suggestions", in the accent: not a verdict), opening them below the
// toolbar, above the saved Test cases and apart from them. They aren't Test cases: never counted, run or
// judged here. Each opens in the Test case editor to review, add or dismiss. No chip when none wait; when they
// couldn't be loaded, a quiet Try again in its place. The suite opens once they're known too: nothing moves.
// Arriving from Attention (?suggestions=open: the bell's panel, or Home through it), they're opened already;
// called from it while already here, they open and are read again.
import type { DefinitionRef } from '#shared/features/definitions'
import { TEST_DATA_NOTE, expectationWords } from '#shared/features/testCases'
import { answerSuggestionCalls } from '~/attention/follow'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { TestSuite } from '~~/server/utils/testCases'
import type { TestCaseSuggestionList } from '~~/server/utils/testCaseSuggestions'
import { suggestionChipWords } from '~/testCases/suggestionWords'
import type { TestStatus } from '~~/server/utils/testRuns'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import { catalogueKey, statusOf } from '~/definitions/library'
import { momentOf, personWords } from '~/executions/words'
import { useTestRunner } from '~/testRuns/runner'
import SuiteStatus from '~/testRuns/SuiteStatus.vue'
import VerdictBadge from '~/testRuns/VerdictBadge.vue'
import { UNCONFIRMED_TEST_RUN, changedSinceWords, suiteStatus, testRunPath, testStatusKey } from '~/testRuns/words'
import { newTestCasePath, testCasePath, testSuggestionPath, testSuggestionsKey, testSuiteKey } from '~/workflows/library'
import { useWorkflowPlace } from '~/workflows/place'
import WorkflowPlaceHeader from '~/workflows/WorkflowPlaceHeader.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const route = useRoute()
const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => `Test suite · ${w?.draft.name ?? 'Workflow'}`)
const back = computed(() => workspaceBack(route.path, ws.value.id))

const { data: suite, error: suiteError, pending: suitePending, refresh } = useFetch<TestSuite>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests`, {
  key: () => testSuiteKey(ws.value.id, id.value),
  lazy: true,
  getCachedData: () => undefined,
})
// --- The person's own suggestions waiting here: always read afresh ---
const { data: suggestionList, error: suggestionsError, refresh: refreshSuggestions } = useFetch<TestCaseSuggestionList>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests/suggestions`, {
  key: () => testSuggestionsKey(ws.value.id, id.value),
  lazy: true,
  getCachedData: () => undefined,
})
const suggestions = computed(() => suggestionList.value?.suggestions ?? [])
const suggestionsKnown = computed(() => !!suggestionList.value || !!suggestionsError.value)
const showingSuggestions = ref(route.query.suggestions === 'open')
// Called from Attention while this suite is already on screen (its row's link can't bring the person here
// again): the suggestions open and are read afresh.
answerSuggestionCalls(useSuggestionsCall(), () => id.value, () => {
  showingSuggestions.value = true
  void refreshSuggestions()
})
const retryingSuggestions = ref(false)
async function retrySuggestions() {
  retryingSuggestions.value = true
  await refreshSuggestions()
  retryingSuggestions.value = false
}

// The suite is shown once how its Test cases fared and its suggestions are known too (or couldn't be):
// everything arrives in one step, so nothing moves as they load.
const state = computed(() => (suite.value
  ? (suite.value.testCases.length
      ? ((status.value || statusError.value) && suggestionsKnown.value ? 'ready' : 'loading')
      : (suggestionsKnown.value ? 'empty' : 'loading'))
  : suiteError.value && statusOf(suiteError.value) !== 404 ? 'failed' : suitePending.value ? 'loading' : 'failed'))
const { data: catalogueAnswer } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${ws.value.id}/definitions/catalogue`, { key: catalogueKey(ws.value.id), lazy: true })
const catalogue = computed(() => (catalogueAnswer.value ? definitionCatalogue(ws.value.id, catalogueAnswer.value) : null))
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`

// --- How each Test case fared, and the whole suite's last run: always read afresh ---
const { data: status, error: statusError, refresh: refreshStatus } = useFetch<TestStatus>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests/status`, {
  key: () => testStatusKey(ws.value.id, id.value),
  lazy: true,
  getCachedData: () => undefined,
})
const latestOf = computed(() => new Map((status.value?.testCases ?? []).map((t) => [t.id, t.latest])))

const changedOf = (testCaseId: string) => {
  const latest = latestOf.value.get(testCaseId)
  return latest ? changedSinceWords(latest.current) : null
}

// --- Running the whole suite: every member may; it runs what's saved, recorded whole ---
// Running holds from the click until how the Test cases fared has been read again: the result replaces
// "Running…" in one step, never a gap of the old status in between.
const runner = useTestRunner(computed(() => ws.value.id), id)
const running = runner.running
const answer = runner.answer
const canRun = computed(() => !!status.value?.now.runnable && !running.value)
async function runSuite() {
  await runner.run(undefined, () => refreshStatus())
}
const retryingStatus = ref(false)
async function retryStatus() {
  retryingStatus.value = true
  await refreshStatus()
  retryingStatus.value = false
}

/** What the Workflow's Input expects now, to say when a Test case was written for something else. */
const inputExpects = computed(() => {
  const step = workflow.value?.draft.graph.steps.find((s) => s.kind === 'input')
  return step?.kind === 'input' ? step.definition ?? null : null
})
const writtenForOther = (ref: DefinitionRef) => !!inputExpects.value && (inputExpects.value.id !== ref.id || inputExpects.value.version !== ref.version)
const countWords = (n: number) => (n === 0 ? 'No Test cases yet' : n === 1 ? '1 Test case' : `${n} Test cases`)
const retryingSuite = ref(false)
async function retrySuite() {
  retryingSuite.value = true
  await refresh()
  retryingSuite.value = false
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <WorkflowPlaceHeader :workflow="workflow!" :workspace-id="ws.id" current="tests" />

      <section class="mt-8" aria-labelledby="suite-title" data-test-suite>
        <!-- Its place (Test suite, in the header) already says what this is: no heading or introduction to repeat it -->
        <h2 id="suite-title" class="sr-only">Test suite</h2>
        <!--
          The suite's own toolbar: actions of this content, not of the Workflow, so they're here and not in
          the header. Its count to the left. To the right: Run the suite, neutral (every member may run it),
          and New Test case, outlined in the accent (important here, but not the page's primary), for
          whoever may change the Workflow.
        -->
        <div v-if="state === 'ready' || state === 'empty'" class="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-3" data-test-suite-toolbar>
          <!-- Its count, and beside it the whole suite at a glance: how its last run came out, opening it -->
          <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <p class="text-sm text-slate-500" data-test-suite-count>{{ countWords(suite!.testCases.length) }}</p>
            <SuiteStatus
              v-if="suite!.testCases.length && status"
              :suite="status.suite"
              :run-path="status.suite ? testRunPath(ws.id, workflow!.id, status.suite.runId) : null"
              :test-cases="suite!.testCases.length"
              :running="running"
            />
            <!-- The person's own suggestions: a disclosure, in the accent, opening them below the toolbar -->
            <button
              v-if="suggestions.length"
              type="button"
              class="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-accent-200 bg-accent-50 px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-accent-700 transition hover:bg-accent-100 focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-1 focus-visible:outline-none"
              :aria-expanded="showingSuggestions"
              aria-controls="test-suggestions"
              data-test-suggestions-chip
              @click="showingSuggestions = !showingSuggestions"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" class="size-3.5" aria-hidden="true">
                <path d="M7 2.5c.45 2.6 1.4 3.55 4 4-2.6.45-3.55 1.4-4 4-.45-2.6-1.4-3.55-4-4 2.6-.45 3.55-1.4 4-4Z" />
                <path d="M12.25 9.75c.2 1.1.6 1.5 1.75 1.75-1.15.25-1.55.65-1.75 1.75-.2-1.1-.6-1.5-1.75-1.75 1.15-.25 1.55-.65 1.75-1.75Z" />
              </svg>
              {{ suggestionChipWords(suggestions.length) }}<span class="sr-only"> for you to review, prepared by your assistant: not in the suite</span>
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="-mr-0.5 size-3 opacity-70 transition" :class="{ 'rotate-180': showingSuggestions }" aria-hidden="true">
                <path d="m4.5 6.5 3.5 3.5 3.5-3.5" />
              </svg>
            </button>
            <p v-else-if="suggestionsError" class="text-xs text-slate-500" data-test-suggestions-failed>
              Your suggestions couldn’t be loaded.
              <button type="button" class="link" :disabled="retryingSuggestions" @click="retrySuggestions">{{ retryingSuggestions ? 'Trying again…' : 'Try again' }}</button>
            </p>
          </div>
          <div class="flex flex-wrap gap-3 max-sm:w-full">
            <button
              v-if="suite!.testCases.length"
              type="button"
              class="btn-secondary max-sm:flex-1"
              :disabled="!canRun"
              :aria-busy="running"
              data-run-suite
              @click="runSuite"
            >
              <Spinner v-if="running" />
              <WorkspaceNavIcon v-else name="executions" class="size-4" />
              <!-- Both words hold the same place, so the button keeps its width while it runs -->
              <span class="grid">
                <span class="col-start-1 row-start-1" :class="{ invisible: running }">Run the suite</span>
                <span class="col-start-1 row-start-1" :class="{ invisible: !running }">Running…</span>
              </span>
            </button>
            <NuxtLink v-if="suite!.mayEdit" :to="newTestCasePath(ws.id, workflow!.id)" class="btn-outline max-sm:flex-1" data-new-test-case>
              <DefinitionsIcon name="plus" class="size-4" />
              New Test case
            </NuxtLink>
          </div>
        </div>

        <!-- Why it can't run now, and what became of a run started here: said as it is -->
        <p v-if="state === 'ready' && status && !status.now.runnable" class="mt-2 text-sm text-amber-800" data-suite-not-runnable>
          It can’t run now. {{ status.now.problems[0] }}
        </p>
        <p v-if="running" class="sr-only" role="status">Running its Test cases…</p>
        <div v-if="answer && answer.kind !== 'ran'" class="mt-3 max-w-2xl rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="alert" data-suite-run-problem>
          <template v-if="answer.kind === 'refused'">
            <p>{{ answer.words }}</p>
            <ul v-if="answer.problems.length > 1" class="mt-1 list-disc pl-5"><li v-for="p in answer.problems.slice(1)" :key="p">{{ p }}</li></ul>
          </template>
          <p v-else-if="answer.kind === 'not_found'">This Workflow can’t be found here, so nothing ran.</p>
          <p v-else-if="answer.kind === 'signed_out'">You’ve been signed out. Sign in again, then run it.</p>
          <p v-else>{{ UNCONFIRMED_TEST_RUN }}</p>
        </div>
        <p v-if="answer?.kind === 'ran' && status" class="sr-only" role="status">It ran. {{ suiteStatus(status.suite).words }}.</p>

        <!-- The person's own suggestions, opened from the toolbar: above the saved Test cases and apart from them, never counted, run or judged -->
        <section
          v-if="showingSuggestions && suggestions.length && (state === 'ready' || state === 'empty')"
          id="test-suggestions"
          aria-labelledby="test-suggestions-title"
          class="mt-4 rounded-3xl bg-accent-50/60 p-2 ring-1 ring-accent-100 sm:p-3"
          data-test-suggestions
        >
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-2 pt-1 pb-2.5">
            <h3 id="test-suggestions-title" class="text-sm font-semibold text-slate-900">Suggested for you</h3>
            <p class="text-xs text-pretty text-slate-500">Prepared by your assistant, and only shown to you. Not in the suite, and never run, until you add them.</p>
          </div>
          <ul class="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white ring-1 ring-accent-100">
            <li v-for="s in suggestions" :key="s.id">
              <NuxtLink
                :to="testSuggestionPath(ws.id, workflow!.id, s.id)"
                class="flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset sm:px-5"
                :data-test-suggestion="s.id"
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium text-slate-900">{{ s.name }}</span>
                  <span class="mt-0.5 block truncate text-xs text-slate-500">{{ expectationWords(s.expectation) }} · Given {{ label(s.definition) }}</span>
                  <span v-if="s.inputChanged" class="mt-0.5 block text-xs text-amber-800" data-test-suggestion-input-changed>The Workflow’s Input has changed since it was suggested</span>
                </span>
                <span class="shrink-0 text-xs font-medium text-accent-700">Review</span>
                <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-300" />
              </NuxtLink>
            </li>
          </ul>
        </section>

        <div v-if="state === 'loading'" class="flex items-center gap-2 text-sm text-slate-500" role="status" data-test-suite-loading><Spinner />Loading its Test cases…</div>
        <div v-else-if="state === 'failed'" class="max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-test-suite-failed>
          <p class="font-medium text-slate-900">We couldn’t load its Test cases</p>
          <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching them, not an empty suite.</p>
          <button type="button" :disabled="retryingSuite" class="link mt-3 text-sm" @click="retrySuite">{{ retryingSuite ? 'Trying again…' : 'Try again' }}</button>
        </div>

        <!-- None yet: what a Test case is, and, for those who may, the way to write the first -->
        <div v-else-if="state === 'empty'" class="mx-auto mt-6 flex max-w-lg flex-col items-center text-center" data-test-suite-empty>
          <span class="grid size-14 place-items-center rounded-2xl bg-accent-50 text-accent-600" aria-hidden="true"><WorkspaceNavIcon name="workflows" class="size-7" /></span>
          <p class="mt-5 text-lg font-semibold tracking-tight text-slate-900">Challenge this Workflow</p>
          <p class="mt-1.5 text-sm text-pretty text-slate-500">
            A Test case answers three questions: what are we testing, what are we giving it, and what should happen.
            It can give it something deliberately wrong, and expect it to be refused.
          </p>
          <p v-if="suite!.mayEdit" class="mt-4 text-sm text-slate-500" data-first-test-case>Start with New Test case, above.</p>
          <p v-else class="mt-4 text-sm text-slate-500">Those who may change this Workflow can write its Test cases.</p>
        </div>

        <template v-else>
          <div v-if="statusError && !status" class="mt-4 text-sm text-slate-600" role="alert" data-suite-status-failed>
            How its Test cases fared couldn’t be loaded. Nothing was changed.
            <button type="button" class="link" :disabled="retryingStatus" @click="retryStatus">{{ retryingStatus ? 'Trying again…' : 'Try again' }}</button>
          </div>

          <ul class="mt-4 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-card" :aria-busy="running" data-test-case-list>
            <li v-for="t in suite!.testCases" :key="t.id">
              <NuxtLink
                :to="testCasePath(ws.id, workflow!.id, t.id)"
                class="flex items-center gap-4 px-4 py-4 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset sm:px-5"
                :data-test-case="t.id"
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-semibold text-slate-900">{{ t.name }}</span>
                  <span class="mt-0.5 block truncate text-sm text-slate-600" data-test-case-expectation>{{ expectationWords(t.expectation) }}</span>
                  <span class="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-slate-500">
                    <span>Given</span>
                    <DefinitionTile :appearance="catalogue?.find(t.definition.id)?.appearance ?? null" size="xs" />
                    <span>{{ label(t.definition) }}</span>
                    <span v-if="writtenForOther(t.definition)" class="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-amber-200" data-test-case-other-input>
                      The Workflow now starts with {{ label(inputExpects!) }}
                    </span>
                  </span>
                  <span v-if="changedOf(t.id)" class="mt-1 block text-xs text-amber-800" data-test-case-changed>{{ changedOf(t.id) }}: its last result is from before.</span>
                </span>
                <span class="hidden shrink-0 text-right text-xs text-slate-500 sm:block">
                  <span class="block">Revision {{ t.revision }}</span>
                  <span class="block">{{ momentOf(t.updatedAt) }} · {{ personWords(t.updatedBy) }}</span>
                </span>
                <!-- One width for every verdict where there's room, so the column beside it holds still; on phones, the name has the room -->
                <span v-if="status" class="flex shrink-0 justify-end transition-opacity sm:w-[7.5rem]" :class="{ 'opacity-40': running }">
                  <VerdictBadge :mark="latestOf.get(t.id)?.verdict ?? 'never'" :earlier="!!changedOf(t.id)" data-test-case-verdict />
                </span>
                <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-300" />
              </NuxtLink>
            </li>
          </ul>
          <p class="mt-3 text-xs text-slate-500">{{ TEST_DATA_NOTE }}</p>
        </template>
      </section>
    </WorkflowPlaceStates>
  </main>
</template>
