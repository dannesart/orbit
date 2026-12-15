<script setup lang="ts">
// A Workflow's Test suite: the Test cases that challenge it, each what it's given and what should happen.
// A suite is simply the Workflow's Test cases: there's nothing to make before the first. Every member may
// look; whoever may change the Workflow may write them. Nothing here runs: a Test case that hasn't run
// hasn't passed or failed, and nothing here says otherwise.
import type { DefinitionRef } from '#shared/features/definitions'
import { TEST_DATA_NOTE, expectationWords } from '#shared/features/testCases'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { TestSuite } from '~~/server/utils/testCases'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import { catalogueKey, statusOf } from '~/definitions/library'
import { momentOf, personWords } from '~/executions/words'
import { newTestCasePath, testCasePath, testSuiteKey } from '~/workflows/library'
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
const state = computed(() => (suite.value ? (suite.value.testCases.length ? 'ready' : 'empty') : suiteError.value && statusOf(suiteError.value) !== 404 ? 'failed' : suitePending.value ? 'loading' : 'failed'))
const { data: catalogueAnswer } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${ws.value.id}/definitions/catalogue`, { key: catalogueKey(ws.value.id), lazy: true })
const catalogue = computed(() => (catalogueAnswer.value ? definitionCatalogue(ws.value.id, catalogueAnswer.value) : null))
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`

/** What the Workflow's Input expects now, to say when a Test case was written for something else. */
const inputExpects = computed(() => {
  const step = workflow.value?.draft.graph.steps.find((s) => s.kind === 'input')
  return step?.kind === 'input' ? step.definition ?? null : null
})
const writtenForOther = (ref: DefinitionRef) => !!inputExpects.value && (inputExpects.value.id !== ref.id || inputExpects.value.version !== ref.version)
const retryingSuite = ref(false)
async function retrySuite() {
  retryingSuite.value = true
  await refresh()
  retryingSuite.value = false
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-7xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <WorkflowPlaceHeader :workflow="workflow!" :workspace-id="ws.id" current="tests" />

      <section class="mt-8" aria-labelledby="suite-title" data-test-suite>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div class="min-w-0">
            <h1 id="suite-title" class="text-base font-semibold text-slate-900">Test suite</h1>
            <p class="mt-1 text-sm text-slate-500">Each Test case gives this Workflow something, and says what should happen.</p>
          </div>
          <NuxtLink v-if="state === 'ready' && suite!.mayEdit" :to="newTestCasePath(ws.id, workflow!.id)" class="btn-primary ml-auto" data-new-test-case>
            <DefinitionsIcon name="plus" class="size-4" />
            New Test case
          </NuxtLink>
        </div>

        <div v-if="state === 'loading'" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status" data-test-suite-loading><Spinner />Loading its Test cases…</div>
        <div v-else-if="state === 'failed'" class="mt-6 max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-test-suite-failed>
          <p class="font-medium text-slate-900">We couldn’t load its Test cases</p>
          <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching them, not an empty suite.</p>
          <button type="button" :disabled="retryingSuite" class="link mt-3 text-sm" @click="retrySuite">{{ retryingSuite ? 'Trying again…' : 'Try again' }}</button>
        </div>

        <!-- None yet: what a Test case is, and, for those who may, the way to write the first -->
        <div v-else-if="state === 'empty'" class="mx-auto mt-12 flex max-w-lg flex-col items-center text-center" data-test-suite-empty>
          <span class="grid size-14 place-items-center rounded-2xl bg-accent-50 text-accent-600" aria-hidden="true"><WorkspaceNavIcon name="workflows" class="size-7" /></span>
          <p class="mt-5 text-lg font-semibold tracking-tight text-slate-900">Challenge this Workflow</p>
          <p class="mt-1.5 text-sm text-pretty text-slate-500">
            A Test case answers three questions: what are we testing, what are we giving it, and what should happen.
            It can give it something deliberately wrong, and expect it to be refused.
          </p>
          <NuxtLink v-if="suite!.mayEdit" :to="newTestCasePath(ws.id, workflow!.id)" class="btn-primary mt-6" data-first-test-case>
            <DefinitionsIcon name="plus" class="size-4" />
            Write its first Test case
          </NuxtLink>
          <p v-else class="mt-4 text-sm text-slate-500">Those who may change this Workflow can write its Test cases.</p>
        </div>

        <template v-else>
          <ul class="mt-6 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-card" data-test-case-list>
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
                </span>
                <span class="hidden shrink-0 text-right text-xs text-slate-500 sm:block">
                  <span class="block">Revision {{ t.revision }}</span>
                  <span class="block">{{ momentOf(t.updatedAt) }} · {{ personWords(t.updatedBy) }}</span>
                </span>
                <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-300" />
              </NuxtLink>
            </li>
          </ul>
          <p class="mt-3 text-xs text-slate-500">{{ TEST_DATA_NOTE }} None of these has run yet: running Test cases comes later.</p>
        </template>
      </section>
    </WorkflowPlaceStates>
  </main>
</template>
