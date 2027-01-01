<script setup lang="ts">
// A Workflow's overview: its home (Mission 9.3.1), one of its places beside its Test suite and its
// Executions (WorkflowPlaceHeader). What it is (name and description; edited by themselves, at their own
// address, by those who may: details.vue), its
// draft as saved (a draft revision, never a published version), and its journey: a story made from the
// saved configuration (story.ts), with every step, exact version and Mapping behind Show steps (the
// Designer's own derivations: overview.ts). Three things stay apart: the description says why the Workflow
// exists, the journey what it's configured to do, and its runs what happened. Beneath, two cards, each
// leading to its own place: its Test suite, and its latest run. Nothing here saves, applies or runs by itself.
//
// An address from before the overview (when the Designer lived here) still leads where it did: with
// ?mapping=, to that step's Mapping in Mapping Studio, in the Designer.
import type { DefinitionRef } from '#shared/features/definitions'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { ExecutionSummary } from '~~/server/utils/executions'
import type { MappingStepSummary } from '~~/server/utils/mappings'
import type { TestSuite } from '~~/server/utils/testCases'
import type { TestStatus } from '~~/server/utils/testRuns'
import SuiteStatus from '~/testRuns/SuiteStatus.vue'
import { testRunPath, testStatusKey } from '~/testRuns/words'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import { catalogueKey } from '~/definitions/library'
import ExecutionMark from '~/executions/ExecutionMark.vue'
import { executionPath, momentOf, outcomeWords, personWords } from '~/executions/words'
import { mappingStanding } from '~/mappings/standing'
import { designerPath, testSuiteKey, testSuitePath, workflowRunsPath } from '~/workflows/library'
import { journeyOf } from '~/workflows/overview'
import { useWorkflowPlace } from '~/workflows/place'
import StepIcon from '~/workflows/StepIcon.vue'
import type { StepLook } from '~/workflows/steps'
import { storyOf, storyWords } from '~/workflows/story'
import StoryText from '~/workflows/StoryText.vue'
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
const journey = computed(() => (workflow.value && journeyKnown.value ? journeyOf(workflow.value.draft.graph, look.value, (stepId) => summaryOf(stepId)?.applied?.output ?? null, (stepId) => summaryOf(stepId)?.applied?.input ?? null) : null))
const story = computed(() => (workflow.value && journeyKnown.value && look.value
  ? storyOf(workflow.value.draft.graph, { resolve: look.value.resolve, mapping: (stepId) => (mappingAnswer.value ? summaryOf(stepId) : 'unavailable'), mayEdit: workflow.value.mayEdit })
  : null))
const retryingJourney = ref(false)
async function retryJourney() {
  retryingJourney.value = true
  await Promise.all([catalogueError.value ? refreshCatalogue() : null, mappingError.value ? refreshMappings() : null])
  retryingJourney.value = false
}
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`
const appearanceOf = (ref: DefinitionRef) => catalogue.value?.find(ref.id)?.appearance ?? null
/** What a story's references need to lead somewhere and look like what they name. */
const reference = computed(() => ({ workspaceId: ws.value.id, workflowId: id.value, label, appearance: appearanceOf }))
const CARD = 'relative rounded-3xl border border-slate-200/80 bg-white p-5 pr-12 shadow-card transition hover:bg-slate-50 sm:px-8 sm:py-6 sm:pr-14'
const CARD_LINK = 'after:absolute after:inset-0 after:rounded-3xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent-500'
const CARD_MARK = 'absolute top-1/2 right-5 size-4 -translate-y-1/2 text-slate-300'
const TONE = { quiet: 'text-slate-500', problem: 'text-amber-700', ready: 'text-emerald-700' } as const

// --- Beneath it: how many Test cases challenge it, and its latest run (each a card that opens its place) ---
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
const { data: testStatus, error: testStatusError } = useFetch<TestStatus>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}/tests/status`, {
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

      <template v-if="workflow">
        <!-- What it's configured to do, as a story; its steps behind it -->
        <section aria-labelledby="journey-title" class="mt-10 rounded-3xl border border-slate-200/80 bg-white p-5 shadow-card sm:p-8" data-overview-journey>
          <h2 id="journey-title" class="text-base font-semibold text-slate-900">Journey</h2>
          <div v-if="journeyUnavailable" class="mt-3 text-sm text-slate-600" role="alert" data-journey-failed>
            Its journey can’t be shown: this workspace’s Definitions couldn’t be loaded. Nothing was changed.
            <button type="button" class="link" :disabled="retryingJourney" @click="retryJourney">{{ retryingJourney ? 'Trying again…' : 'Try again' }}</button>
          </div>
          <div v-else-if="!journey || !story" class="mt-3 flex items-center gap-2 text-sm text-slate-500" role="status" data-journey-loading><Spinner />Loading its journey…</div>
          <template v-else>
            <div v-if="story.paragraphs.length" class="mt-3 flex max-w-3xl flex-col gap-3 text-lg leading-relaxed text-pretty text-slate-700 [overflow-wrap:anywhere] sm:text-xl sm:leading-relaxed" data-journey-story>
              <p v-for="(parts, i) in story.paragraphs" :key="i"><StoryText :parts="parts" v-bind="reference" /></p>
            </div>
            <!-- What's missing or wrong, apart from what's told -->
            <div v-if="story.gap || story.apart" class="mt-3 flex max-w-3xl flex-col gap-1.5 rounded-2xl bg-amber-50 px-4 py-3 text-base text-pretty text-amber-900 ring-1 ring-amber-200 [overflow-wrap:anywhere]" data-journey-issues>
              <p v-if="story.gap" :role="story.gap.reason === 'not_loaded' ? 'alert' : undefined" :data-journey-gap="story.gap.reason">
                <StoryText :parts="story.gap.parts" v-bind="reference" /><template v-if="story.gap.action">{{ storyWords(story.gap.parts).endsWith('.') ? ' ' : ' · ' }}</template>
                <button v-if="story.gap.action?.opens === 'retry'" type="button" class="link" :disabled="retryingJourney" @click="retryJourney">{{ retryingJourney ? 'Trying again…' : story.gap.action.words }}</button>
                <NuxtLink v-else-if="story.gap.action" :to="story.gap.action.opens === 'mapping' ? designerPath(ws.id, workflow.id, story.gap.action.stepId) : designerPath(ws.id, workflow.id)" class="link" data-journey-gap-action>{{ story.gap.action.words }}</NuxtLink>
              </p>
              <p v-if="story.apart" data-journey-apart-words>{{ story.apart }}</p>
            </div>

            <details v-if="journey.path.length || journey.apart.length" class="group mt-5" data-journey-steps>
              <summary class="link inline-flex cursor-pointer list-none items-center gap-1 text-sm [&::-webkit-details-marker]:hidden">
                <span class="group-open:hidden">Show steps</span><span class="hidden group-open:inline">Hide steps</span>
                <DefinitionsIcon name="chevron" class="size-4 rotate-90 transition group-open:-rotate-90" />
              </summary>
              <div class="mt-5 border-t border-slate-100 pt-6">
                <ol v-if="journey.path.length" data-journey-path>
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
                      <p v-if="s.effects.length" class="mt-1 max-w-2xl text-sm text-pretty text-slate-500" data-journey-effects>Effects · {{ s.effects.join(' ') }}</p>
                      <NuxtLink v-if="s.mapping" :to="designerPath(ws.id, workflow.id, s.id)" class="link mt-1 inline-block text-sm" data-journey-mapping>Open its Mapping</NuxtLink>
                    </div>
                  </li>
                </ol>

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
                <p class="mt-6 max-w-2xl text-sm text-pretty text-slate-500" data-journey-evidence>
                  Each run leaves a record: who started it and when, what happened at each step, and which properties the information had. The information itself isn’t kept in it.
                </p>
              </div>
            </details>
          </template>
        </section>

        <!-- Two cards, each opening its own place: the heading's link covers the whole card -->
        <div class="mt-5 grid gap-5 md:grid-cols-2" data-overview-cards>
          <section aria-labelledby="tests-title" :class="CARD" data-overview-tests>
            <h2 id="tests-title" class="text-base font-semibold text-slate-900">
              <NuxtLink :to="testSuitePath(ws.id, workflow.id)" :class="CARD_LINK" aria-describedby="tests-about" data-overview-open-tests>Test suite</NuxtLink>
            </h2>
            <div id="tests-about" class="mt-3 flex min-h-9 items-center text-sm text-slate-600">
              <div v-if="(!suite && !suiteError) || (suite?.testCases.length && !testStatus && !testStatusError)" class="flex items-center gap-2 text-slate-500" role="status"><Spinner />Loading its Test suite…</div>
              <div v-else-if="!suite" role="alert" data-overview-tests-failed>
                Its Test suite couldn’t be loaded. <button type="button" class="link relative z-10" @click="refreshSuite()">Try again</button>
              </div>
              <p v-else-if="suite.testCases.length" class="flex flex-wrap items-center gap-x-3 gap-y-2" data-overview-test-count>
                <span>{{ testCasesWords(suite.testCases.length) }}</span>
                <SuiteStatus
                  v-if="testStatus"
                  plain
                  :suite="testStatus.suite"
                  :run-path="testStatus.suite ? testRunPath(ws.id, workflow.id, testStatus.suite.runId) : null"
                  :test-cases="suite.testCases.length"
                />
              </p>
              <p v-else class="text-slate-500" data-overview-no-tests>No Test cases yet.</p>
            </div>
            <DefinitionsIcon name="chevron" :class="CARD_MARK" />
          </section>

          <section aria-labelledby="runs-title" :class="CARD" data-overview-runs>
            <h2 id="runs-title" class="text-base font-semibold text-slate-900">
              <NuxtLink :to="latestRun ? executionPath(ws.id, latestRun.id) : workflowRunsPath(ws.id, workflow.id)" :class="CARD_LINK" aria-describedby="runs-about" data-overview-open-run>Latest run</NuxtLink>
            </h2>
            <div id="runs-about" class="mt-3 flex min-h-9 items-center text-sm text-slate-600">
              <div v-if="latestRun === undefined && !runsError" class="flex items-center gap-2 text-slate-500" role="status"><Spinner />Loading its runs…</div>
              <div v-else-if="latestRun === undefined" role="alert" data-overview-runs-failed>
                Its runs couldn’t be loaded. <button type="button" class="link relative z-10" @click="refreshRuns()">Try again</button>
              </div>
              <p v-else-if="!latestRun" class="text-slate-500" data-overview-no-runs>It hasn’t run yet.</p>
              <div v-else class="flex min-w-0 items-center gap-3" :data-execution="latestRun.id" :data-outcome="latestRun.outcome" data-overview-latest-run>
                <ExecutionMark :outcome="latestRun.outcome" />
                <p class="min-w-0">
                  <span class="block font-medium" :class="latestRun.outcome === 'succeeded' ? 'text-slate-700' : 'text-red-700'">{{ outcomeWords(latestRun) }}</span>
                  <span class="block text-xs text-slate-500">{{ momentOf(latestRun.startedAt) }} · by {{ personWords(latestRun.startedBy) }} · draft revision {{ latestRun.revision }}<template v-if="latestRun.inputSource === 'test_case'"> · given by a Test case</template></span>
                </p>
              </div>
            </div>
            <DefinitionsIcon name="chevron" :class="CARD_MARK" />
          </section>
        </div>
      </template>
    </WorkflowPlaceStates>
  </main>
</template>
