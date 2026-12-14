<script setup lang="ts">
// One run: the journey and its outcome. First how it ended, then each step in the order it ran: what
// it was (the exact Feature version, and Mapping version), what happened in a sentence, and what it
// was handed and handed on (exact Definition versions). Steps that didn't run say why; steps the run
// never reached say so. What a Console showed is here only for the person who ran it, right after
// running it (this tab, until it reloads): Orbit doesn't keep it, and says so. Run again runs the
// Workflow as it's saved now, as a new run.
import { featureById, resolveFeature } from '#shared/features/featureCatalogue'
import type { ExecutionStep, ExecutionView } from '~~/server/utils/executions'
import { statusOf } from '~/definitions/library'
import ExecutionMark from '~/executions/ExecutionMark.vue'
import ShownData from '~/executions/ShownData.vue'
import { STEP_STATE_WORDS, durationWords, executionPath, executionsKey, momentOf, outcomeWords, personWords, stepState, stepStory } from '~/executions/words'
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
// What the Console showed: only in this tab, right after running it. Never fetched: never kept.
const shown = useState<{ stepId: string; data: Record<string, unknown> }[] | null>(`execution-shown:${id.value}`, () => null)
const shownAt = (stepId: string) => shown.value?.filter((s) => s.stepId === stepId) ?? []

const glyph = (s: ExecutionStep) => (s.kind === 'example' ? 'example' : (s.feature && featureById(s.feature.id)?.glyph) || 'transform')
const featureWords = (s: ExecutionStep) => (s.feature ? `${resolveFeature(s.feature)?.version.name ?? s.feature.id} v${s.feature.version}` : null)
const passThrough = (s: ExecutionStep) => !!s.feature && resolveFeature(s.feature)?.version.contract.kind === 'pass-through'
const label = (r: { id: string; version: number } | undefined | null) => (r ? e.value?.labels[`${r.id}@${r.version}`] ?? `v${r.version}` : '')
/** What it had, by name: the top-level properties of what it handed on (names only: no values are kept). */
const had = (s: ExecutionStep) => (s.present ?? []).filter((p) => p.length === 1).map((p) => p[0])
const changed = computed(() => !!e.value && (!e.value.now || e.value.now.revision !== e.value.revision))

// Run again: the Workflow as it's saved now, as a new run.
const running = ref(false)
const againProblem = ref('')
async function runAgain() {
  if (!e.value || running.value) return
  running.value = true
  againProblem.value = ''
  try {
    const answer = await $fetch<{ execution: ExecutionView; shown: { stepId: string; data: unknown }[] }>(`/api/workspaces/${ws.value.id}/executions`, { method: 'POST', body: { workflowId: e.value.workflow.id } })
    useState(`execution-shown:${answer.execution.id}`, () => answer.shown)
    clearNuxtData(executionsKey(ws.value.id))
    await navigateTo(executionPath(ws.value.id, answer.execution.id))
  } catch (err) {
    againProblem.value = statusOf(err) === 422 ? (err as { data?: { statusMessage?: string } }).data?.statusMessage ?? 'It has nothing to run.' : 'That didn’t work, and nothing ran. Please try again.'
  } finally {
    running.value = false
  }
}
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
          <button v-if="e.now" type="button" class="btn-primary btn-compact" :disabled="running" :aria-busy="running" data-run-again @click="runAgain">
            <Spinner v-if="running" />Run again
          </button>
        </div>
      </header>
      <p v-if="againProblem" class="mt-3 rounded-2xl bg-amber-50 px-4 py-2.5 text-sm text-amber-900" role="alert">{{ againProblem }}</p>
      <p v-if="changed" class="mt-4 text-sm text-slate-500" data-execution-changed>
        {{ e.now ? `The Workflow has been saved since this run. This is what ran then (revision ${e.revision}).` : 'The Workflow this ran is no longer here.' }}
      </p>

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

            <!-- What it was handed and handed on: exact versions, and what it had (names only) -->
            <p v-if="s.input || s.output" class="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500" data-step-contracts>
              <span v-if="s.input" class="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">{{ label(s.input) }}</span>
              <span v-if="s.input && s.output" aria-hidden="true">→</span>
              <span v-if="s.output" class="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">{{ label(s.output) }}</span>
              <span v-if="s.mapping" class="text-slate-400">· Mapping v{{ s.mapping.version }}</span>
              <span v-if="s.outcome.kind === 'succeeded' && had(s).length" class="w-full text-slate-400" data-step-had>With {{ had(s).join(', ') }}</span>
            </p>

            <!-- What a Console showed: for the person who ran it, now -->
            <template v-if="passThrough(s) && s.outcome.kind === 'succeeded'">
              <div v-for="(seen, k) in shownAt(s.id)" :key="k" class="mt-4 rounded-2xl bg-slate-50 p-4" data-step-shown>
                <p class="mb-2 text-xs font-medium text-slate-500">What it showed</p>
                <ShownData :data="seen.data" />
                <p class="mt-3 text-xs text-slate-400">Shown to you now. Orbit doesn’t keep it.</p>
              </div>
              <p v-if="!shownAt(s.id).length" class="mt-3 text-xs text-slate-400" data-step-not-kept>What it showed was shown to whoever ran it, then. Orbit doesn’t keep it.</p>
            </template>
          </div>
        </li>
      </ol>
      <p class="mt-8 text-center text-xs text-slate-400">Orbit keeps what ran and what happened, never the information itself.</p>
    </div>
  </main>
</template>
