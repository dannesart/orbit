<script setup lang="ts">
// A Workflow's overview: its home (Mission 9.3.1), one of its places beside its Test suite and its
// Executions (WorkflowPlaceHeader). What it is (name and description; edited by themselves, at their own
// address, by those who may: details.vue), its
// draft as saved (a draft revision, never a published version), and the journey as saved (read-only:
// its Input, the steps connected after it and the contracts established at each, said with the
// Designer's own derivations: overview.ts). Beside it, compact summaries leading to their own places:
// how many Test cases challenge it and the whole suite's last run (with whether it covers the suite as
// it is now), and its latest run. Nothing here saves, applies or runs by itself.
//
// An address from before the overview (when the Designer lived here) still leads where it did: with
// ?mapping=, to that step's Mapping in Mapping Studio, in the Designer.
import type { DefinitionRef } from '#shared/features/definitions'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { ExecutionSummary } from '~~/server/utils/executions'
import type { MappingStepSummary } from '~~/server/utils/mappings'
import type { TestSuite } from '~~/server/utils/testCases'
import type { TestStatus } from '~~/server/utils/testRuns'
import VerdictBadge from '~/testRuns/VerdictBadge.vue'
import { OUTCOME_WORDS, coverageWords, outcomeMark, testRunPath, testStatusKey } from '~/testRuns/words'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import { catalogueKey } from '~/definitions/library'
import ExecutionMark from '~/executions/ExecutionMark.vue'
import { executionPath, momentOf, outcomeWords, personWords } from '~/executions/words'
import { mappingStanding } from '~/mappings/standing'
import { designerPath, newTestCasePath, testSuiteKey, testSuitePath, workflowRunsPath } from '~/workflows/library'
import { journeyOf } from '~/workflows/overview'
import { useWorkflowPlace } from '~/workflows/place'
import StepIcon from '~/workflows/StepIcon.vue'
import type { StepLook } from '~/workflows/steps'
import WorkflowPlaceHeader from '~/workflows/WorkflowPlaceHeader.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const route = useRoute()
const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => w?.draft.name ?? 'Workflow')
const back = computed(() => workspaceBack(route.path, ws.value.id))

if (typeof route.query.mapping === 'string') {
  await navigateTo(designerPath(ws.value.id, id.value, route.query.mapping), { replace: true })
}

// --- The journey as saved: the Definitions it names and how its Transform steps' Mappings stand ---
// Each step's standing is said only once both have answered: while they're on their way, nothing is
// known about a step (loading is never "Not set up yet"). Without the Definitions the journey can't be
// said truthfully at all; without the Mappings, each Transform step says its Mapping couldn't be loaded.
const { data: catalogueAnswer, error: catalogueError, refresh: refreshCatalogue } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${ws.value.id}/definitions/catalogue`, {
  key: catalogueKey(ws.value.id),
  lazy: true,
})
const catalogue = computed(() => (catalogueAnswer.value ? definitionCatalogue(ws.value.id, catalogueAnswer.value) : null))
const { data: mappingAnswer, error: mappingError, refresh: refreshMappings } = useFetch<{ steps: MappingStepSummary[] }>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/mappings`, {
  key: () => `workflow-mappings:${id.value}`,
  lazy: true,
  getCachedData: () => undefined,
})
const summaryOf = (stepId: string) => mappingAnswer.value?.steps.find((s) => s.stepId === stepId) ?? null
const look = computed<StepLook | undefined>(() => {
  const c = catalogue.value
  if (!c) return undefined
  return {
    resolve: c.resolve,
    label: c.label,
    appearance: (ref) => c.find(ref.id)?.appearance ?? null,
    mapping: (stepId) => (mappingAnswer.value
      ? mappingStanding(summaryOf(stepId))
      : mappingError.value ? { note: 'Its Mapping couldn’t be loaded', tone: 'problem' as const, draft: null, builds: null, started: true } : null),
  }
})
const journeyUnavailable = computed(() => !catalogueAnswer.value && !!catalogueError.value)
const journeyKnown = computed(() => !!look.value && (!!mappingAnswer.value || !!mappingError.value))
const journey = computed(() => (workflow.value && journeyKnown.value ? journeyOf(workflow.value.draft.graph, look.value, (stepId) => summaryOf(stepId)?.applied?.output ?? null) : null))
const retryingJourney = ref(false)
async function retryJourney() {
  retryingJourney.value = true
  await Promise.all([catalogueError.value ? refreshCatalogue() : null, mappingError.value ? refreshMappings() : null])
  retryingJourney.value = false
}
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`
const appearanceOf = (ref: DefinitionRef) => catalogue.value?.find(ref.id)?.appearance ?? null
const TONE = { quiet: 'text-slate-500', problem: 'text-amber-700', ready: 'text-emerald-700' } as const

// --- Beside it: how many Test cases challenge it, and its latest run (each with the way to its place) ---
const { data: suite, error: suiteError, refresh: refreshSuite } = useFetch<TestSuite>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests`, {
  key: () => testSuiteKey(ws.value.id, id.value),
  lazy: true,
  getCachedData: () => undefined,
})
const { data: runsAnswer, error: runsError, refresh: refreshRuns } = useFetch<{ executions: ExecutionSummary[] }>(() => `/api/workspaces/${ws.value.id}/executions?workflow=${id.value}`, {
  key: () => `executions:${ws.value.id}:workflow:${id.value}`,
  lazy: true,
  getCachedData: () => undefined,
})
/** Its latest run only: the list holds the newest few, so no total is ever said. */
const latestRun = computed(() => (runsAnswer.value ? runsAnswer.value.executions[0] ?? null : undefined))
const testCasesWords = (n: number) => (n === 1 ? '1 Test case' : `${n} Test cases`)
// The whole suite's last run, and whether it covers the suite as it is now (quietly left out if unknown)
const { data: testStatus } = useFetch<TestStatus>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests/status`, {
  key: () => testStatusKey(ws.value.id, id.value),
  lazy: true,
  getCachedData: () => undefined,
})
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />

    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <!-- What it is, its draft as saved, the ways onward and between its places -->
      <WorkflowPlaceHeader :workflow="workflow!" :workspace-id="ws.id" current="overview" />

      <!-- The journey and, beside it, its summaries: side by side where there's room (.page-columns), stacked otherwise -->
      <div v-if="workflow" class="page-columns mt-10">
          <!-- The journey, as saved: read-only; it's built and changed in the Designer -->
          <section aria-labelledby="journey-title" data-overview-journey>
            <!-- As saved in its draft revision, which the header already says -->
            <h2 id="journey-title" class="text-base font-semibold text-slate-900">Journey</h2>
            <div v-if="journeyUnavailable" class="mt-3 text-sm text-slate-600" role="alert" data-journey-failed>
              Its journey can’t be shown: this workspace’s Definitions couldn’t be loaded. Nothing was changed.
              <button type="button" class="link" :disabled="retryingJourney" @click="retryJourney">{{ retryingJourney ? 'Trying again…' : 'Try again' }}</button>
            </div>
            <div v-else-if="!journey" class="mt-3 flex items-center gap-2 text-sm text-slate-500" role="status" data-journey-loading><Spinner />Loading its journey…</div>
            <template v-else>
              <p v-if="mappingError && !mappingAnswer" class="mt-2 text-sm text-amber-700" role="alert" data-journey-mappings-failed>
                Its Mappings couldn’t be loaded, so how its Transform steps stand isn’t known here.
                <button type="button" class="link" :disabled="retryingJourney" @click="retryJourney">{{ retryingJourney ? 'Trying again…' : 'Try again' }}</button>
              </p>
  
              <ol v-if="journey.path.length" class="mt-4 rounded-3xl border border-slate-200/80 bg-white p-4 shadow-card sm:p-6" data-journey-path>
                <li v-for="(s, i) in journey.path" :key="s.id" class="relative flex gap-4 pb-6 last:pb-0" :data-journey-step="s.id">
                  <span v-if="i < journey.path.length - 1" class="absolute top-11 bottom-1 left-[1.1875rem] w-px bg-slate-200" aria-hidden="true" />
                  <span class="grid size-10 shrink-0 place-items-center rounded-2xl bg-slate-50 text-slate-600 ring-1 ring-slate-200/80" aria-hidden="true">
                    <StepIcon :name="s.card.icon" class="size-5" />
                  </span>
                  <div class="min-w-0 flex-1 pt-0.5">
                    <p class="flex flex-wrap items-baseline gap-x-2">
                      <span class="font-medium text-slate-900">{{ s.card.title }}</span>
                      <span class="text-xs text-slate-500">{{ s.card.kind }}</span>
                    </p>
                    <p v-if="s.receives" class="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-slate-600" data-journey-receives>
                      <span class="shrink-0 text-slate-500">Receives</span>
                      <DefinitionTile :appearance="appearanceOf(s.receives)" size="xs" />
                      <span class="truncate">{{ label(s.receives) }}</span>
                    </p>
                    <p v-if="s.card.contract" class="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-slate-600" data-journey-contract>
                      <span class="shrink-0 text-slate-500">{{ s.contractWords }}</span>
                      <DefinitionTile :appearance="s.card.contract.appearance" size="xs" />
                      <span class="truncate">{{ s.card.contract.label }}</span>
                    </p>
                    <p class="mt-1 text-sm" :class="TONE[s.card.tone]" data-journey-note>
                      {{ s.card.note }}<template v-if="s.card.detail"><span class="text-slate-500"> · {{ s.card.detail }}</span></template>
                    </p>
                    <NuxtLink v-if="s.mapping" :to="designerPath(ws.id, workflow.id, s.id)" class="link mt-1 inline-block text-sm" data-journey-mapping>Open its Mapping</NuxtLink>
                  </div>
                </li>
              </ol>
              <p v-if="journey.path.length === 1" class="mt-3 text-sm text-slate-500" data-journey-alone>Nothing is connected after its Input yet.</p>
              <p v-else-if="!journey.path.length" class="mt-4 text-sm text-slate-500" data-journey-empty>It has no Input yet, so its journey hasn’t begun.</p>
  
              <div v-if="journey.apart.length" class="mt-6" data-journey-apart>
                <h3 class="text-sm font-medium text-slate-700">Not connected</h3>
                <ul class="mt-2 flex flex-col gap-2">
                  <li v-for="s in journey.apart" :key="s.id" class="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 ring-1 ring-slate-200/70" :data-journey-step="s.id">
                    <StepIcon :name="s.card.icon" class="size-4 shrink-0 text-slate-500" />
                    <span class="min-w-0 truncate text-sm font-medium text-slate-800">{{ s.card.title }}</span>
                    <span class="ml-auto shrink-0 text-xs" :class="TONE[s.card.tone]">{{ s.card.note }}</span>
                  </li>
                </ul>
              </div>
            </template>
          </section>

        <!-- Beside it: compact summaries, each leading to its own place -->
        <div class="flex flex-col gap-8">
          <section aria-labelledby="tests-title" data-overview-tests>
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id="tests-title" class="text-base font-semibold text-slate-900">Test suite</h2>
              <NuxtLink :to="testSuitePath(ws.id, workflow.id)" class="link ml-auto text-sm" data-overview-open-tests>Open its Test suite</NuxtLink>
            </div>
            <div v-if="!suite && !suiteError" class="mt-3 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Loading its Test suite…</div>
            <div v-else-if="!suite" class="mt-3 text-sm text-slate-600" role="alert" data-overview-tests-failed>
              Its Test suite couldn’t be loaded. <button type="button" class="link" @click="refreshSuite()">Try again</button>
            </div>
            <template v-else-if="suite.testCases.length">
              <p class="mt-3 text-sm text-slate-600" data-overview-test-count>
                {{ testCasesWords(suite.testCases.length) }} challenge{{ suite.testCases.length === 1 ? 's' : '' }} this Workflow.
              </p>
              <NuxtLink
                v-if="testStatus?.suite"
                :to="testRunPath(ws.id, workflow.id, testStatus.suite.runId)"
                class="mt-3 flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-card transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                :data-outcome="testStatus.suite.outcome"
                data-overview-suite-run
              >
                <VerdictBadge :mark="outcomeMark(testStatus.suite.outcome)" :words="OUTCOME_WORDS[testStatus.suite.outcome]" :earlier="!testStatus.suite.covers.whole" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium text-slate-900">The whole suite’s last run</span>
                  <span class="block text-xs" :class="testStatus.suite.covers.whole ? 'text-slate-500' : 'text-amber-800'">{{ momentOf(testStatus.suite.startedAt) }} · {{ coverageWords(testStatus.suite.covers) }}</span>
                </span>
                <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-300" />
              </NuxtLink>
              <p v-else-if="testStatus" class="mt-1 text-sm text-slate-500" data-overview-suite-never-run>The whole suite hasn’t run yet.</p>
            </template>
            <p v-else class="mt-3 text-sm text-slate-500" data-overview-no-tests>
              Nothing challenges it yet.
              <NuxtLink v-if="suite.mayEdit" :to="newTestCasePath(ws.id, workflow.id)" class="link" data-overview-first-test>Write its first Test case</NuxtLink>
            </p>
          </section>

          <section aria-labelledby="runs-title" data-overview-runs>
            <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id="runs-title" class="text-base font-semibold text-slate-900">Latest run</h2>
              <NuxtLink :to="workflowRunsPath(ws.id, workflow.id)" class="link ml-auto text-sm" data-overview-all-runs>See all its runs</NuxtLink>
            </div>
            <div v-if="latestRun === undefined && !runsError" class="mt-3 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Loading its runs…</div>
            <div v-else-if="latestRun === undefined" class="mt-3 text-sm text-slate-600" role="alert" data-overview-runs-failed>
              Its runs couldn’t be loaded. <button type="button" class="link" @click="refreshRuns()">Try again</button>
            </div>
            <p v-else-if="!latestRun" class="mt-3 text-sm text-slate-500" data-overview-no-runs>It hasn’t run yet.</p>
            <NuxtLink
              v-else
              :to="executionPath(ws.id, latestRun.id)"
              class="mt-3 flex items-center gap-4 rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 shadow-card transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :data-execution="latestRun.id"
              :data-outcome="latestRun.outcome"
              data-overview-latest-run
            >
              <ExecutionMark :outcome="latestRun.outcome" />
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium" :class="latestRun.outcome === 'succeeded' ? 'text-emerald-700' : 'text-red-700'">{{ outcomeWords(latestRun) }}</span>
                <span class="block text-xs text-slate-500">{{ momentOf(latestRun.startedAt) }} · by {{ personWords(latestRun.startedBy) }} · draft revision {{ latestRun.revision }}<template v-if="latestRun.inputSource === 'test_case'"> · given by a Test case</template></span>
              </span>
              <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-300" />
            </NuxtLink>
          </section>
        </div>
      </div>
    </WorkflowPlaceStates>
  </main>
</template>
