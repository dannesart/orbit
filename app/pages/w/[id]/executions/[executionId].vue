<script setup lang="ts">
// One run: the journey and its outcome. First how it ended, then each step in the order it ran: what
// it was (the exact Feature version, and Mapping version), what happened in a sentence, and what it
// was handed and handed on (exact Definition versions). Steps that didn't run say why; steps the run
// never reached say so. What a Console showed is here only for the person who ran it, right after
// running it (this tab, until it reloads or the account changes): Orbit doesn't keep it, and says so.
// Run again opens a new run of the Workflow as it's saved now, with it already chosen and nothing given
// yet (the information this run started with isn't kept, and is never reused): never a replay of this
// one, which stays as it is. Said beside the button, without asking.
import { featureById, resolveFeature } from '#shared/features/featureCatalogue'
import type { ExecutionStep, ExecutionView } from '~~/server/utils/executions'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import { definitionCatalogue } from '~/definitions/catalogue'
import { catalogueKey, statusOf } from '~/definitions/library'
import ExecutionMark from '~/executions/ExecutionMark.vue'
import ShownData from '~/executions/ShownData.vue'
import { type KeptShown, shownFor, shownKey, valuesFor } from '~/executions/shown'
import { STEP_STATE_WORDS, durationWords, handoff, momentOf, newExecutionPath, outcomeWords, personWords, runEnds, stepState, stepStory } from '~/executions/words'
import StepIcon from '~/workflows/StepIcon.vue'
import { workflowPath } from '~/workflows/library'

const { workspace: ws } = useCurrentWorkspace()
const back = computed(() => workspaceBack(useRoute().path, ws.value.id))
const route = useRoute()
const id = computed(() => String(route.params.executionId))
const account = useAccount()

const { data, error, pending } = useFetch<{ execution: ExecutionView }>(() => `/api/workspaces/${ws.value.id}/executions/${id.value}`, { key: () => `execution:${id.value}` })
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
}, { immediate: true })
const e = computed(() => data.value?.execution ?? null)
useHead({ title: () => `${e.value ? `${e.value.workflow.name} · ` : ''}Execution · ${ws.value.name} · Orbit` })
// What the Console showed: only in the tab it was run from, for the account that ran it, until that tab
// reloads or closes, or the account changes or signs out (forget-shown.client.ts).
// Never fetched: never kept.
const kept = useState<KeptShown | null>(shownKey(id.value), () => null)
const shownAt = (stepId: string) => shownFor(kept.value, account.value?.email)?.filter((s) => s.stepId === stepId) ?? []
// What entered the Workflow and what came out of it: the exact versions from the record, and the Values
// only for the account that ran it, right after (never fetched, never kept).
const values = computed(() => valuesFor(kept.value, account.value?.email))
// Values are shown in the order of their exact Definition versions (the workspace's own, read once
// the page opens in the browser); until they're read, or without them, in their own order.
const { data: catalogueAnswer } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${ws.value.id}/definitions/catalogue`, { key: catalogueKey(ws.value.id), lazy: true, server: false })
const catalogue = computed(() => (catalogueAnswer.value ? definitionCatalogue(ws.value.id, catalogueAnswer.value) : null))
const fieldsOf = (r: { id: string; version: number } | null | undefined) => (r && catalogue.value?.resolve(r)?.fields) ?? null
const resolve = computed(() => catalogue.value?.resolve ?? null)
const ends = computed(() => (e.value ? runEnds(e.value, label) : null))

const glyph = (s: ExecutionStep) => (s.kind === 'input' ? 'input' : s.kind === 'example' ? 'example' : (s.feature && featureById(s.feature.id)?.glyph) || 'transform')
const featureWords = (s: ExecutionStep) => (s.feature ? `${resolveFeature(s.feature)?.version.name ?? s.feature.id} v${s.feature.version}` : null)
const passThrough = (s: ExecutionStep) => !!s.feature && resolveFeature(s.feature)?.version.contract.kind === 'pass-through'
const label = (r: { id: string; version: number } | undefined | null) => (r ? e.value?.labels[`${r.id}@${r.version}`] ?? `v${r.version}` : '')
/** What it had, by name: the top-level properties of what it handed on (names only: no values are kept). */
const had = (s: ExecutionStep) => (s.present ?? []).filter((p) => p.length === 1).map((p) => p[0])
/** Saved since, or gone. A run from before Save history is tied to no save, so that can't be said of it, and isn't. */
const changed = computed(() => !!e.value && (!e.value.now || (!!e.value.save && e.value.now.saveId !== e.value.save.id)))

const tone = { succeeded: 'text-emerald-700', failed: 'text-red-700', refused: 'text-amber-800', not_reached: 'text-slate-400' } as const
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />
    <div v-if="!e && pending" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Loading the run…</div>
    <div v-else-if="!e" class="mt-6 max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-execution-missing>
      <p class="font-medium text-slate-900">{{ statusOf(error) === 404 ? 'This run can’t be found here' : 'We couldn’t load this run' }}</p>
      <NuxtLink :to="`/w/${ws.id}/executions`" class="link mt-2 inline-block text-sm">All Executions</NuxtLink>
    </div>

    <div v-else class="mx-auto max-w-3xl" data-execution :data-outcome="e.outcome">
      <!-- How it ended -->
      <header class="flex flex-wrap items-start gap-4">
        <ExecutionMark :outcome="e.outcome" />
        <div class="min-w-0 flex-1">
          <h1 class="page-title [overflow-wrap:anywhere]">{{ e.workflow.name }}</h1>
          <p class="mt-0.5 font-medium" :class="e.outcome === 'succeeded' ? 'text-emerald-700' : 'text-red-700'" data-execution-outcome>{{ outcomeWords(e) }}</p>
          <p class="mt-1 text-sm text-slate-500">Run by {{ personWords(e.startedBy) }} · {{ momentOf(e.startedAt) }} · {{ durationWords(e.startedAt, e.finishedAt) }}</p>
        </div>
        <div class="flex w-full items-center gap-2 sm:w-auto">
          <NuxtLink v-if="e.now" :to="workflowPath(ws.id, e.workflow.id)" class="btn-secondary btn-compact">Open Workflow</NuxtLink>
          <NuxtLink v-if="e.now" :to="newExecutionPath(ws.id, e.workflow.id)" class="btn-primary btn-compact" aria-describedby="run-again-means" data-run-again>Run again</NuxtLink>
        </div>
      </header>
      <p v-if="changed && !e.now" class="mt-4 text-sm text-slate-500" data-execution-changed>The Workflow this ran is no longer here.</p>
      <p v-else-if="!e.save" class="mt-4 text-sm text-slate-500" data-execution-before-history>This ran before Save history began, so Orbit can’t say which save it was. What ran is exactly as recorded here.</p>
      <p v-else-if="changed" class="mt-4 text-sm text-slate-500" data-execution-changed>The Workflow has been saved since this run. This is what ran then, as saved {{ momentOf(e.save.savedAt) }}.</p>
      <p v-if="e.now" id="run-again-means" class="mt-1 text-sm text-slate-500" :class="{ 'mt-4': !changed && e.save }" data-run-again-means>Run again starts a new execution of the Workflow as it’s saved now, with what you give it then. This one stays as it ran.</p>

      <!-- What entered the Workflow, and what came out of it -->
      <div v-if="ends" class="mt-6 flex flex-col gap-2" data-execution-values>
        <details class="group rounded-3xl bg-white ring-1 ring-slate-200/80" data-run-input>
          <summary class="flex cursor-pointer list-none items-center gap-2 px-5 py-3.5 text-sm">
            <span class="font-semibold text-slate-900">Input</span>
            <span v-if="ends.input" class="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{{ label(ends.input) }}</span>
            <span class="ml-auto text-xs text-slate-400 group-open:hidden">Show</span><span class="ml-auto hidden text-xs text-slate-400 group-open:inline">Hide</span>
          </summary>
          <div class="border-t border-slate-100 px-5 py-4">
            <ShownData v-if="values" :data="values.input.data" :fields="fieldsOf(values.input.definition)" :resolve="resolve" />
            <p v-else class="text-sm text-slate-500" data-run-input-absent>{{ ends.inputAbsent }}</p>
          </div>
        </details>
        <details class="group rounded-3xl bg-white ring-1 ring-slate-200/80" data-run-output>
          <summary class="flex cursor-pointer list-none items-center gap-2 px-5 py-3.5 text-sm">
            <span class="font-semibold text-slate-900">Output</span>
            <span v-if="ends.output" class="rounded-md bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{{ label(ends.output) }}</span>
            <span v-else class="text-xs text-slate-400">None</span>
            <span class="ml-auto text-xs text-slate-400 group-open:hidden">Show</span><span class="ml-auto hidden text-xs text-slate-400 group-open:inline">Hide</span>
          </summary>
          <div class="border-t border-slate-100 px-5 py-4">
            <ShownData v-if="ends.output && values?.output" :data="values.output.data" :fields="fieldsOf(values.output.definition)" :resolve="resolve" />
            <p v-else class="text-sm text-slate-500" data-run-output-absent>{{ ends.outputAbsent }}</p>
          </div>
        </details>
        <p v-if="values" class="px-1 text-xs text-slate-400" data-run-values-kept>Shown only to you, in this tab. Orbit doesn’t keep them: they’re gone once this tab reloads or closes, or you sign out.</p>
      </div>

      <!-- The journey, step by step -->
      <ol class="relative mt-8" aria-label="What happened at each step" data-execution-steps>
        <li v-for="(s, i) in e.run" :key="s.id" class="relative flex gap-4 pb-6 last:pb-0" :data-step="s.title" :data-step-state="stepState(s)">
          <span v-if="i < e.run.length - 1" class="absolute top-10 bottom-0 left-[1.1rem] w-px" :class="stepState(e.run[i + 1]!) === 'not_reached' ? 'border-l border-dashed border-slate-300' : 'bg-slate-200'" aria-hidden="true" />
          <ExecutionMark :state="stepState(s)" />
          <div class="min-w-0 flex-1 rounded-3xl bg-white p-4 ring-1 ring-slate-200/80 sm:p-5" :class="{ 'opacity-60': stepState(s) === 'not_reached' }">
            <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <StepIcon :name="glyph(s)" class="size-4 text-slate-500" />
              <h2 class="font-semibold text-slate-900">{{ s.title }}</h2>
              <span v-if="featureWords(s)" class="text-xs text-slate-400">{{ featureWords(s) }}</span>
              <span class="ml-auto text-xs font-medium" :class="tone[stepState(s)]">{{ STEP_STATE_WORDS[stepState(s)] }}</span>
            </div>
            <p class="mt-1.5 text-sm text-slate-700" data-step-story>{{ stepStory(s, e.labels).says }}</p>
            <ul v-if="stepStory(s, e.labels).details.length" class="mt-2 flex list-disc flex-col gap-0.5 pl-5 text-sm text-slate-600" data-step-details>
              <li v-for="d in stepStory(s, e.labels).details" :key="d">{{ d }}</li>
            </ul>

            <!-- What it was actually handed and handed on (evidence), apart from what it was meant to hand on -->
            <p v-if="stepState(s) !== 'not_reached' && (handoff(s).received || handoff(s).handedOn || handoff(s).meant)" class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500" data-step-contracts>
              <span v-if="handoff(s).received" data-step-received>Received <span class="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">{{ label(handoff(s).received) }}</span></span>
              <span v-if="handoff(s).received && (handoff(s).handedOn || handoff(s).meant)" aria-hidden="true">→</span>
              <span v-if="handoff(s).handedOn" data-step-handed-on>Handed on <span class="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">{{ label(handoff(s).handedOn) }}</span></span>
              <span v-else-if="handoff(s).meant" class="text-slate-400" data-step-meant>Nothing handed on (meant to be <span class="rounded-md px-1.5 py-0.5 ring-1 ring-slate-200 ring-inset">{{ label(handoff(s).meant) }}</span>)</span>
              <span v-if="s.mapping" class="text-slate-400">· Mapping v{{ s.mapping.version }}</span>
              <span v-if="handoff(s).handedOn && had(s).length" class="w-full text-slate-400" data-step-had>With {{ had(s).join(', ') }}</span>
            </p>

            <!-- What a Console showed: for the person who ran it, now -->
            <template v-if="passThrough(s) && s.outcome.kind === 'succeeded'">
              <div v-for="(seen, k) in shownAt(s.id)" :key="k" class="mt-4 rounded-2xl bg-slate-50 p-4" data-step-shown>
                <p class="mb-2 text-xs font-medium text-slate-500">What it showed</p>
                <ShownData :data="seen.data" :fields="fieldsOf(s.input)" :resolve="resolve" />
                <p class="mt-3 text-xs text-slate-400" data-step-shown-kept>Shown only to you, in this tab. Orbit doesn’t keep it: it’s gone once this tab reloads or closes, or you sign out.</p>
              </div>
              <p v-if="!shownAt(s.id).length" class="mt-3 text-xs text-slate-400" data-step-not-kept>What it showed is shown only to whoever ran it, in the browser tab they ran it from, until that tab reloads or closes, or they sign out. Orbit doesn’t keep it.</p>
            </template>
          </div>
        </li>
      </ol>
      <p class="mt-8 text-center text-xs text-slate-400">Orbit keeps what ran and what happened, never the information itself: no run’s values can be recovered from it later.</p>
    </div>
  </main>
</template>
