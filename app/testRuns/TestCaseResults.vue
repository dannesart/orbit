<!--
  How one Test case has fared (Mission 9.3.3), beside its editor: its latest result at a glance (the
  verdict, why, and whether it's still the current answer), and its earlier results when asked, newest
  first, each with what was expected and what happened on demand. Every result stays as it was recorded.
  The results are its page's (history), read with the Test case itself, so the page opens whole and
  nothing moves as they arrive.
  Run it: every member may, and it runs the Test case as saved, against the Workflow as saved. With
  unsaved changes it waits: what would run isn't what's shown. While it runs, from the click until the
  new result has been read, it says so where the result will be, in place: nothing moves until the new
  result replaces it.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import { momentOf, personWords } from '~/executions/words'
import ResultCard from './ResultCard.vue'
import { type ResultsHistory, useTestRunner } from './runner'
import { UNCONFIRMED_TEST_RUN, changedSinceWords, scopeWords, testRunPath, testStatusKey } from './words'

const props = defineProps<{ workspaceId: string; workflowId: string; testCaseId: string; unsaved: boolean; label: (ref: DefinitionRef) => string; history: ResultsHistory }>()
const workspaceId = toRef(props, 'workspaceId')
const workflowId = toRef(props, 'workflowId')

const latest = computed(() => props.history.results?.[0] ?? null)
const earlier = computed(() => props.history.results?.slice(1) ?? [])
const showEarlier = ref(false)

const runner = useTestRunner(workspaceId, workflowId)
const running = runner.running
const answer = runner.answer
async function runIt() {
  await runner.run(props.testCaseId, async () => {
    clearNuxtData(testStatusKey(props.workspaceId, props.workflowId))
    await props.history.refresh()
  })
}
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await props.history.refresh()
  retrying.value = false
}
</script>

<template>
  <section aria-labelledby="fared-title" data-test-case-results>
    <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <h2 id="fared-title" class="text-sm font-semibold text-slate-900">How it has fared</h2>
      <button type="button" class="btn-secondary btn-compact" :disabled="unsaved || running" :aria-busy="running" data-run-test-case @click="runIt">
        <Spinner v-if="running" />
        <WorkspaceNavIcon v-else name="executions" class="size-4" />
        <!-- Both words hold the same place, so the button keeps its width while it runs -->
        <span class="grid">
          <span class="col-start-1 row-start-1" :class="{ invisible: running }">Run it</span>
          <span class="col-start-1 row-start-1" :class="{ invisible: !running }">Running…</span>
        </span>
      </button>
    </div>
    <p v-if="unsaved" class="mt-1 text-xs text-amber-800" data-run-save-first>Save first: a run uses the saved Test case.</p>
    <p v-else class="mt-1 text-xs text-slate-500">A run challenges the Workflow as saved with this Test case as saved. Every run is kept.</p>

    <p v-if="running" class="sr-only" role="status">Running it…</p>
    <div v-if="answer && answer.kind !== 'ran'" class="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="alert" data-test-case-run-problem>
      <template v-if="answer.kind === 'refused'">
        <p>{{ answer.words }}</p>
        <ul v-if="answer.problems.length > 1" class="mt-1 list-disc pl-5"><li v-for="p in answer.problems.slice(1)" :key="p">{{ p }}</li></ul>
      </template>
      <p v-else-if="answer.kind === 'not_found'">This Test case can’t be found here, so nothing ran.</p>
      <p v-else-if="answer.kind === 'signed_out'">You’ve been signed out. Sign in again, then run it.</p>
      <p v-else>{{ UNCONFIRMED_TEST_RUN }}</p>
    </div>
    <p v-if="answer?.kind === 'ran' && latest" class="sr-only" role="status">It ran: {{ latest.verdict === 'passed' ? 'it passed' : latest.verdict === 'failed' ? 'it failed' : 'it couldn’t run' }}.</p>

    <div v-if="history.failed" class="mt-3 text-sm text-slate-600" role="alert" data-test-case-results-failed>
      Its results couldn’t be loaded. Nothing was changed.
      <button type="button" class="link" :disabled="retrying" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>
    <!-- Not run yet: while it runs, the same line says so -->
    <p v-else-if="!latest" class="mt-3 flex min-h-6 items-center gap-2 text-sm text-slate-500" data-test-case-never-run>
      <template v-if="running"><Spinner />Running it…</template>
      <template v-else>It hasn’t run yet.</template>
    </p>

    <template v-else>
      <!-- Its latest result: at a glance; what was expected and what happened beside it when it didn't pass.
           While it runs, it stays where it is, quieter, under "Running it…", until the new one replaces it. -->
      <div class="relative mt-3" :aria-busy="running" data-latest>
        <ResultCard
          :key="latest.runId"
          class="transition-opacity"
          :class="{ 'opacity-30': running }"
          :result="latest"
          :label="label"
          :workspace-id="workspaceId"
          :changed-since="changedSinceWords(latest.current)"
          :open="latest.verdict !== 'passed'"
          :inert="running || undefined"
          data-latest-result
        >
          <template #meta>
            <p class="mt-0.5 text-xs text-slate-500">
              {{ momentOf(latest.startedAt) }} · {{ scopeWords(latest.scope) }} · revision {{ latest.testCase.revision }} · by {{ personWords(latest.startedBy) }} ·
              <NuxtLink :to="testRunPath(workspaceId, workflowId, latest.runId)" class="link whitespace-nowrap" data-result-open-run>Open this run</NuxtLink>
            </p>
          </template>
        </ResultCard>
        <!-- Over its verdict, where the new one will be -->
        <div v-if="running" class="pointer-events-none absolute top-0 left-0" aria-hidden="true" data-test-case-running>
          <span class="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-slate-600 shadow-sm"><Spinner />Running it…</span>
        </div>
      </div>

      <!-- Its earlier results: there when asked, each as it was recorded -->
      <div v-if="earlier.length" class="mt-4 border-t border-slate-100 pt-3" data-earlier>
        <button type="button" class="link text-sm" :aria-expanded="showEarlier" aria-controls="earlier-results" data-earlier-toggle @click="showEarlier = !showEarlier">
          {{ showEarlier ? 'Hide earlier results' : `Earlier results (${earlier.length})` }}
        </button>
        <ol v-if="showEarlier" id="earlier-results" class="mt-3 flex flex-col divide-y divide-slate-100" data-earlier-results>
          <li v-for="r in earlier" :key="r.runId" class="py-3 first:pt-0">
            <ResultCard :result="r" :label="label" :workspace-id="workspaceId" :changed-since="changedSinceWords(r.current)">
              <template #meta>
                <p class="mt-0.5 text-xs text-slate-500">
                  {{ momentOf(r.startedAt) }} · {{ scopeWords(r.scope) }} · revision {{ r.testCase.revision }} · by {{ personWords(r.startedBy) }} ·
                  <NuxtLink :to="testRunPath(workspaceId, workflowId, r.runId)" class="link whitespace-nowrap">Open this run</NuxtLink>
                </p>
              </template>
            </ResultCard>
          </li>
        </ol>
        <p v-if="showEarlier && history.results!.length >= 50" class="mt-2 text-xs text-slate-500">Its newest 50 results are shown here; every run stays in its own record.</p>
      </div>
    </template>
  </section>
</template>
