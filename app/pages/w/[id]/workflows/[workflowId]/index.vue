<script setup lang="ts">
// A Workflow's overview: its home (Mission 9.3.1). What it is (name and description, editable by those
// who may), its draft as saved (a draft revision, never a published version), the journey as saved
// (read-only: its Input, the steps connected after it and the contracts established at each, said with
// the Designer's own derivations: overview.ts), and its runs. Two ways onward: Open Designer, where
// its composition is built and changed, and Run, the manual start with this Workflow chosen. Nothing
// here saves, applies or runs by itself.
//
// An address from before the overview (when the Designer lived here) still leads where it did: with
// ?mapping=, to that step's Mapping in Mapping Studio, in the Designer.
import type { DefinitionRef } from '#shared/features/definitions'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { ExecutionSummary } from '~~/server/utils/executions'
import type { MappingStepSummary } from '~~/server/utils/mappings'
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import { catalogueKey, statusOf } from '~/definitions/library'
import ExecutionMark from '~/executions/ExecutionMark.vue'
import { executionPath, executionsPath, momentOf, newExecutionPath, outcomeWords, personWords } from '~/executions/words'
import { mappingStanding } from '~/mappings/standing'
import { designerPath, workflowsKey, workflowsPath } from '~/workflows/library'
import { RUNS_SHOWN, journeyOf, savedWords } from '~/workflows/overview'
import StepIcon from '~/workflows/StepIcon.vue'
import type { StepLook } from '~/workflows/steps'
import WorkflowDetailsForm from '~/workflows/WorkflowDetailsForm.vue'
import WorkflowTile from '~/workflows/WorkflowTile.vue'

const { workspace: ws } = useCurrentWorkspace()
const route = useRoute()
const account = useAccount()
const id = computed(() => String(route.params.workflowId))
const back = computed(() => workspaceBack(route.path, ws.value.id))

if (typeof route.query.mapping === 'string') {
  await navigateTo(designerPath(ws.value.id, id.value, route.query.mapping), { replace: true })
}

// --- The Workflow, as saved now: never one remembered from an earlier visit ---
const { data: workflow, pending, error, refresh } = useFetch<WorkflowDetail>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}`, {
  key: () => `workflow:${ws.value.id}:${id.value}`,
  getCachedData: () => undefined,
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
const notFound = computed(() => statusOf(error.value) === 404)
useHead({ title: () => `${workflow.value?.draft.name ?? 'Workflow'} · ${ws.value.name} · Orbit` })
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}

// --- Its name and description: edited in place, by those who may ---
const editing = ref(false)
function onSaved(saved: WorkflowDetail) {
  workflow.value = saved
  clearNuxtData(workflowsKey(ws.value.id)) // the Library asks again next time
}
const madeBy = computed(() => (workflow.value?.createdBy.you ? 'you' : workflow.value?.createdBy.name ?? 'someone no longer here'))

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
// The latest, loaded after a refused save: someone else saved it, perhaps with other steps, other
// Definitions or other Mappings. What was known about the earlier composition is set aside (the journey
// says it's loading meanwhile, never the old standing against the new steps) and asked for again.
async function onLatest(latest: WorkflowDetail) {
  onSaved(latest)
  clearNuxtData([catalogueKey(ws.value.id), `workflow-mappings:${id.value}`])
  await Promise.all([refreshCatalogue(), refreshMappings()])
}
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`
const appearanceOf = (ref: DefinitionRef) => catalogue.value?.find(ref.id)?.appearance ?? null
const TONE = { quiet: 'text-slate-500', problem: 'text-amber-700', ready: 'text-emerald-700' } as const

// --- Its runs, newest first ---
const { data: runsAnswer, error: runsError, refresh: refreshRuns } = useFetch<{ executions: ExecutionSummary[] }>(() => `/api/workspaces/${ws.value.id}/executions?workflow=${id.value}`, {
  key: () => `executions:${ws.value.id}:workflow:${id.value}`,
  lazy: true,
  getCachedData: () => undefined,
})
const runs = computed(() => runsAnswer.value?.executions ?? null)
const allRuns = computed(() => `${executionsPath(ws.value.id)}?workflow=${id.value}`)
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-7xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />

    <div v-if="!workflow && pending" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status" data-workflow-loading>
      <Spinner />
      Opening the Workflow…
    </div>

    <section v-else-if="notFound" class="mt-6 max-w-xl card p-8" aria-labelledby="not-found" data-workflow-missing>
      <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This Workflow can’t be found</h1>
      <p class="mt-2 text-slate-500">It isn’t one of {{ ws.name }}’s Workflows. <NuxtLink :to="workflowsPath(ws.id)" class="link">See its Workflows</NuxtLink></p>
    </section>

    <div v-else-if="!workflow" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-workflow-failed>
      <p class="font-medium text-slate-900">We couldn’t open this Workflow</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching it.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <template v-else>
      <!-- What it is, its draft as saved, and the ways onward -->
      <WorkflowDetailsForm v-if="editing" :workflow="workflow" :workspace-id="ws.id" @saved="onSaved" @latest="onLatest" @done="editing = false" />
      <header v-else class="flex flex-wrap items-start gap-x-5 gap-y-5" data-overview-identity>
        <WorkflowTile size="lg" class="hidden sm:grid" />
        <div class="min-w-0 flex-1 basis-72">
          <h1 class="page-title [overflow-wrap:anywhere]" data-overview-name>{{ workflow.draft.name }}</h1>
          <p v-if="workflow.draft.description" class="mt-1.5 max-w-2xl text-pretty text-slate-600 [overflow-wrap:anywhere]" data-overview-description>{{ workflow.draft.description }}</p>
          <p class="mt-2 text-sm text-slate-500" data-overview-saved>
            {{ savedWords(workflow.draft.revision, workflow.draft.updatedAt) }} · made by {{ madeBy }}
            <template v-if="workflow.mayEdit">
              · <button type="button" class="link" data-overview-edit @click="editing = true">Edit details</button>
            </template>
          </p>
        </div>
        <div class="flex w-full flex-wrap gap-3 sm:w-auto">
          <NuxtLink :to="newExecutionPath(ws.id, workflow.id)" class="btn-secondary flex-1 sm:flex-none" data-overview-run>
            <WorkspaceNavIcon name="executions" class="size-4" />
            Run
          </NuxtLink>
          <NuxtLink :to="designerPath(ws.id, workflow.id)" class="btn-primary flex-1 sm:flex-none" data-overview-designer>
            <WorkspaceNavIcon name="workflows" class="size-4" />
            Open Designer
          </NuxtLink>
        </div>
      </header>

      <!-- The journey and its runs side by side where there's room (.page-columns), stacked otherwise -->
      <div class="page-columns mt-10">
        <!-- The journey, as saved: read-only; it's built and changed in the Designer -->
        <section aria-labelledby="journey-title" data-overview-journey>
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 id="journey-title" class="text-base font-semibold text-slate-900">Journey</h2>
            <p class="text-sm text-slate-500">As saved in draft revision {{ workflow.draft.revision }}</p>
          </div>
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

        <!-- Its runs: what happened, as recorded -->
        <section aria-labelledby="runs-title" data-overview-runs>
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 id="runs-title" class="text-base font-semibold text-slate-900">Runs</h2>
            <NuxtLink v-if="runs && runs.length > RUNS_SHOWN" :to="allRuns" class="link ml-auto text-sm" data-overview-all-runs>See all its runs</NuxtLink>
          </div>
          <div v-if="!runs && !runsError" class="mt-3 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Loading its runs…</div>
          <div v-else-if="!runs" class="mt-3 text-sm text-slate-600" role="alert" data-overview-runs-failed>
            Its runs couldn’t be loaded. <button type="button" class="link" @click="refreshRuns()">Try again</button>
          </div>
          <p v-else-if="!runs.length" class="mt-3 text-sm text-slate-500" data-overview-no-runs>It hasn’t run yet.</p>
          <ul v-else class="mt-4 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-card" data-overview-run-list>
            <li v-for="e in runs.slice(0, RUNS_SHOWN)" :key="e.id">
              <NuxtLink
                :to="executionPath(ws.id, e.id)"
                class="flex items-center gap-4 px-4 py-3.5 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset sm:px-5"
                :data-execution="e.id"
                :data-outcome="e.outcome"
              >
                <ExecutionMark :outcome="e.outcome" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium" :class="e.outcome === 'succeeded' ? 'text-emerald-700' : 'text-red-700'">{{ outcomeWords(e) }}</span>
                  <span class="block truncate text-xs text-slate-500">{{ momentOf(e.startedAt) }} · by {{ personWords(e.startedBy) }} · draft revision {{ e.revision }}</span>
                </span>
                <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-300" />
              </NuxtLink>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </main>
</template>
