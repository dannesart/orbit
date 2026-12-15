<script setup lang="ts">
// Starting a run: choose one of the workspace's Workflows, then give it what it starts with. Its Input
// says what that is (an exact Definition version); the information itself is given here, by hand, in
// the form that version lays out (ExampleValues, judged by Orbit's own validation as it's typed). It
// starts empty, every time: an Input's sample is offered, and only used when someone chooses it.
// Nothing typed here is kept or reused: the run's record says what happened, never the information.
//
// Run sends the Value itself (plain JSON for that exact version, never form state). The server decides:
// a Workflow that changed what it starts with since this page read it is refused (and read again), and
// so is a Value its boundary doesn't accept (why, said plainly); either way nothing ran. Once a run is
// recorded, its page opens, with what the Console showed (for this person, now: it isn't kept).
// `?workflow=` chooses one to start with (Run again comes here so).
import type { DefinitionRef } from '#shared/features/definitions'
import { type AuthoredObject, type AuthoredValue, exampleReadiness } from '#shared/features/exampleData'
import { workflowEntry } from '#shared/features/workflowGraph'
import type { PropertyPath } from '#shared/features/definitions'
import type { Rejection } from '~~/server/execution/run'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { ExecutionView } from '~~/server/utils/executions'
import type { WorkflowDetail, WorkflowLibrary } from '~~/server/utils/workflows'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { catalogueKey, statusOf } from '~/definitions/library'
import { type KeptShown, type RunContext, type ShownStep, type ShownValues, runAuthority, shownKey } from '~/executions/shown'
import { UNCONFIRMED_RUN, executionPath, executionsKey, executionsPath, rejectionWords } from '~/executions/words'
import { clearPlace, exampleFields, problemsOf, setAuthored } from '~/workflows/exampleEditor'
import ExampleValues from '~/workflows/ExampleValues.vue'
import { designerPath, workflowsKey } from '~/workflows/library'
import WorkflowTile from '~/workflows/WorkflowTile.vue'

const { workspace: ws } = useCurrentWorkspace()
const back = computed(() => workspaceBack(useRoute().path, ws.value.id))
useHead({ title: () => `New execution · ${ws.value.name} · Orbit` })
const account = useAccount()
const route = useRoute()

const signedOut = () => {
  account.value = null
  showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
}
const { data, pending, error, refresh } = useFetch<WorkflowLibrary>(() => `/api/workspaces/${ws.value.id}/workflows`, { key: workflowsKey(ws.value.id), lazy: true })
watch(error, (e) => { if (statusOf(e) === 401) signedOut() })
const workflows = computed(() => data.value?.workflows ?? [])
const chosen = ref<string | null>(typeof route.query.workflow === 'string' ? route.query.workflow : null)
watch(workflows, (list) => {
  if (!chosen.value && list.length === 1) chosen.value = list[0]!.id
  if (chosen.value && list.length && !list.some((w) => w.id === chosen.value)) chosen.value = null
}, { immediate: true })
const choice = computed(() => workflows.value.find((w) => w.id === chosen.value) ?? null)

// The chosen Workflow as saved (always read afresh: what it starts with may have changed), and the
// workspace's Definitions, to lay out and judge what's given.
const { data: detail, pending: detailPending, error: detailError, refresh: refreshDetail } = useFetch<WorkflowDetail>(
  () => `/api/workspaces/${ws.value.id}/workflows/${chosen.value}`,
  { key: () => `run-workflow:${chosen.value}`, lazy: true, immediate: !!chosen.value, watch: false, getCachedData: () => undefined },
)
watch(chosen, (id) => { if (id) refreshDetail() })
watch(detailError, (e) => { if (statusOf(e) === 401) signedOut() })
const { data: catalogueAnswer, error: catalogueError, refresh: refreshCatalogue } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${ws.value.id}/definitions/catalogue`, { key: catalogueKey(ws.value.id), lazy: true })
const catalogue = computed(() => (catalogueAnswer.value ? definitionCatalogue(ws.value.id, catalogueAnswer.value) : null))
const detailFor = computed(() => (detail.value && detail.value.id === chosen.value ? detail.value : null))
const entry = computed(() => (detailFor.value ? workflowEntry(detailFor.value.draft.graph) : null))
const expects = computed<DefinitionRef | null>(() => entry.value?.definition ?? null)
const version = computed(() => (expects.value && catalogue.value ? catalogue.value.resolve(expects.value) : null))
const fields = computed(() => (version.value && catalogue.value ? exampleFields(version.value.fields, catalogue.value.resolve) : []))
const label = (r: DefinitionRef) => catalogue.value?.label(r) ?? `v${r.version}`

// What's given: empty to start with, every time (another Workflow, or another version, starts afresh).
const values = ref<AuthoredObject>({})
watch(() => `${chosen.value}|${expects.value?.id}@${expects.value?.version}`, () => { values.value = {} })
const readiness = computed(() => (expects.value && catalogue.value ? exampleReadiness({ definition: expects.value, values: values.value }, catalogue.value.resolve) : null))
const problems = computed(() => (readiness.value ? problemsOf(readiness.value) : { byPath: {}, list: [], needed: [] }))
const given = computed(() => Object.keys(values.value).length > 0)
function set(path: PropertyPath, value: AuthoredValue | undefined) {
  values.value = value === undefined ? clearPlace(fields.value, values.value, path) : setAuthored(values.value, path, value)
  problem.value = null
}
// The sample: only ever used when chosen. Replacing what's been typed asks first.
const confirmingSample = ref(false)
function useSample() {
  confirmingSample.value = false
  if (entry.value?.sample) values.value = JSON.parse(JSON.stringify(entry.value.sample)) as AuthoredObject
  problem.value = null
}

// What's given belongs to who's giving it, here: when the signed-in account or the workspace changes
// (signing out included), it's cleared, and so is anything said about the last run.
// A pending run's answer may be presented only while the context it started in lasts: any change of
// account or workspace, signing out, or leaving the page ends it (runAuthority), for good.
const authority = runAuthority()
onBeforeUnmount(() => authority.end())
watch(() => `${account.value?.email ?? ''}|${ws.value.id}`, (now, before) => {
  if (now === before) return
  authority.end()
  values.value = {}
  problem.value = null
  confirmingSample.value = false
  if (before && now.split('|')[1] !== before.split('|')[1]) chosen.value = null
})

// What it starts with, read again: the Workflow and the workspace's Definitions together (a version
// published since this page loaded must resolve too), with nothing given yet.
async function readContractAgain() {
  values.value = {}
  await Promise.all([refreshDetail(), refreshCatalogue()])
}

// Running: once, with its answer said as it is.
const running = ref(false)
const problem = ref<{ words: string; details: string[]; workflowId: string; unconfirmed: boolean; designer: boolean } | null>(null)
watch(chosen, () => { problem.value = null })
const canRun = computed(() => !!choice.value && !!expects.value && readiness.value?.state === 'ready' && !running.value)
async function run() {
  if (!canRun.value || readiness.value?.state !== 'ready') return
  if (!account.value) return
  const workflowId = choice.value!.id
  // Who started it, and where: its answer is only ever theirs, here (stillCurrent).
  const started: RunContext = { account: account.value.email, workspace: ws.value.id }
  const mayPresent = authority.begin(started)
  const current = () => mayPresent({ account: account.value?.email, workspace: ws.value.id })
  running.value = true
  problem.value = null
  try {
    const answer = await $fetch<{ execution: ExecutionView; shown: ShownStep[]; values: ShownValues }>(`/api/workspaces/${started.workspace}/executions`, {
      method: 'POST',
      body: { workflowId, input: { definition: { id: expects.value!.id, version: expects.value!.version }, value: readiness.value.data } },
    })
    clearNuxtData(executionsKey(started.workspace))
    // A late answer, after the account or the workspace changed: never kept, shown or followed.
    if (!current()) return
    // What the Console showed, what it started with and what it handed on: for the account that ran it,
    // in this tab, until it reloads or the account changes.
    useState<KeptShown | null>(shownKey(answer.execution.id), () => ({ account: started.account, shown: answer.shown, values: answer.values }))
    await navigateTo(executionPath(started.workspace, answer.execution.id))
  } catch (e) {
    const status = statusOf(e)
    const answered = (e as { data?: { statusMessage?: string; data?: { reason?: string; rejection?: Rejection } } }).data
    const reason = answered?.data?.reason
    // Only the server's own refusals (409, 422), a Workflow not found here (404) or not being signed in
    // (401) say nothing ran. Anything else (no answer, a server error): it may have run, and been recorded.
    const unconfirmed = !((status === 409 || status === 422) && reason) && status !== 401 && status !== 404
    if (unconfirmed) clearNuxtData(executionsKey(started.workspace)) // Executions shows what really happened
    // Said to whoever started it, here, or not at all: a late 401 never signs out a context it isn't from.
    if (!current()) return
    if (status === 401) account.value = null
    const base = { workflowId, unconfirmed, designer: false, details: [] as string[] }
    if (unconfirmed) problem.value = { ...base, words: UNCONFIRMED_RUN }
    else if (status === 404) problem.value = { ...base, words: 'This Workflow can’t be found here, so nothing ran.' }
    else if (status === 401) problem.value = { ...base, words: 'You’ve been signed out. Sign in again, then run it.' }
    else if (reason === 'stale_contract') {
      problem.value = { ...base, words: `${answered!.statusMessage} It’s been read again: give it what it starts with now. Nothing ran.` }
      await readContractAgain()
    } else if (reason === 'rejected' && answered?.data?.rejection) {
      const said = rejectionWords(answered.data.rejection, label)
      problem.value = { ...base, words: said.says, details: said.details }
    } else problem.value = { ...base, words: answered?.statusMessage ?? 'It has nothing to run.', designer: true }
  } finally {
    running.value = false
  }
}
const updated = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso))
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />
    <div class="mx-auto max-w-2xl">
      <h1 class="page-title">New execution</h1>
      <p class="mt-1.5 text-sm text-pretty text-slate-500">Choose a Workflow, then give it what it starts with. It runs as it’s saved, each Transform with the Mapping it has applied.</p>

      <div v-if="!data && pending" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Loading Workflows…</div>
      <div v-else-if="!data" class="mt-8 rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert">
        <p class="font-medium text-slate-900">We couldn’t load this workspace’s Workflows</p>
        <button type="button" class="link mt-2 text-sm" @click="refresh()">Try again</button>
      </div>
      <p v-else-if="!workflows.length" class="mt-8 text-sm text-slate-600" data-no-workflows>
        There are no Workflows in {{ ws.name }} yet. <NuxtLink :to="`/w/${ws.id}/workflows/new`" class="link">Make one</NuxtLink>, then run it here.
      </p>

      <template v-else>
        <fieldset class="mt-6">
          <legend class="sr-only">Workflow</legend>
          <div class="flex flex-col gap-2">
            <label
              v-for="w in workflows"
              :key="w.id"
              class="flex cursor-pointer items-center gap-3 rounded-2xl bg-white px-4 py-3 ring-1 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500"
              :class="chosen === w.id ? 'ring-2 ring-accent-400' : 'ring-slate-200/80 hover:ring-slate-300'"
              :data-choose-workflow="w.name"
            >
              <input v-model="chosen" type="radio" class="sr-only" name="workflow" :value="w.id">
              <WorkflowTile size="sm" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium text-slate-900">{{ w.name }}</span>
                <span class="block truncate text-xs text-slate-500">{{ w.steps === 1 ? '1 step' : `${w.steps} steps` }} · saved {{ updated(w.updatedAt) }}</span>
              </span>
            </label>
          </div>
        </fieldset>

        <!-- What it starts with: laid out by the exact version its Input expects -->
        <section v-if="choice" class="mt-8" aria-labelledby="starts-with" data-run-input>
          <h2 id="starts-with" class="text-base font-semibold text-slate-900">What it starts with</h2>
          <div v-if="(detailPending && !detailFor) || (expects && !catalogue && !catalogueError)" class="mt-3 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Reading what it expects…</div>
          <div v-else-if="!detailFor || catalogueError" class="mt-3 rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert">
            <p class="font-medium text-slate-900">We couldn’t read what it expects</p>
            <button type="button" class="link mt-2 text-sm" data-read-again @click="readContractAgain()">Try again</button>
          </div>
          <p v-else-if="!expects" class="mt-3 text-sm text-slate-600" data-run-unconfigured>
            Its Input doesn’t say what it starts with yet.
            <NuxtLink :to="designerPath(ws.id, choice.id)" class="link">Choose it in the Designer</NuxtLink>, then run it here.
          </p>
          <p v-else-if="!version" class="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
            {{ label(expects) }} can’t be found in this workspace, so there’s nothing to give it.
            <button type="button" class="link ml-1" data-read-again @click="readContractAgain()">Look again</button>
          </p>
          <template v-else>
            <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <span class="flex min-w-0 items-center gap-2 text-sm text-slate-700" data-run-expects>
                <DefinitionTile :appearance="catalogue!.find(expects.id)?.appearance ?? null" size="xs" />
                <span class="truncate">{{ label(expects) }}</span>
              </span>
              <button
                v-if="entry?.sample"
                type="button"
                class="btn-secondary btn-sm ml-auto"
                data-use-sample
                @click="given ? (confirmingSample = true) : useSample()"
              >Use the sample</button>
            </div>
            <p v-if="entry?.sample" class="mt-1.5 text-xs text-slate-500" data-sample-offered>It has a sample: illustrative information, used only if you choose it.</p>

            <div class="mt-4 rounded-2xl bg-white p-4 ring-1 ring-slate-200/70 sm:p-5">
              <details v-if="problems.list.length" class="mb-3 rounded-xl bg-amber-50/60 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200" data-run-problems open>
                <summary class="cursor-pointer font-medium">{{ problems.list.length === 1 ? '1 thing to fix' : `${problems.list.length} things to fix` }}</summary>
                <ul class="mt-1.5 list-disc pl-5 text-xs"><li v-for="p in problems.list" :key="p">{{ p }}</li></ul>
              </details>
              <ExampleValues :fields="fields" :values="values" :by-path="problems.byPath" :editable="!running" :catalogue="catalogue!" id-prefix="run" :set="set" />
              <p v-if="problems.needed.length" class="mt-3 text-xs text-slate-500" data-run-needed>
                <span class="font-medium text-slate-700">Still needed:</span> {{ problems.needed.join(', ') }}
              </p>
            </div>
            <p class="mt-2 text-xs text-pretty text-slate-500" data-run-not-kept>Used for this run only. Orbit doesn’t keep it: the run’s record says what happened, never the information.</p>
          </template>
        </section>

        <!-- Run, kept in reach however much it starts with; what a run answered, shown where it was pressed -->
        <PageActions>
          <template v-if="problem" #notice>
            <div class="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="alert" data-run-problem>
              {{ problem.words }}
              <NuxtLink v-if="problem.unconfirmed" :to="executionsPath(ws.id)" class="link ml-1" data-check-executions>See Executions</NuxtLink>
              <NuxtLink v-else-if="problem.designer" :to="designerPath(ws.id, problem.workflowId)" class="link ml-1">Open it in the Designer</NuxtLink>
              <ul v-if="problem.details.length" class="mt-1.5 list-disc pl-5 text-xs" data-run-rejection><li v-for="d in problem.details" :key="d">{{ d }}</li></ul>
            </div>
          </template>
          <NuxtLink :to="executionsPath(ws.id)" class="link text-sm">Cancel</NuxtLink>
          <button type="button" class="btn-primary min-w-0" :disabled="!canRun" :aria-busy="running" data-run @click="run">
            <Spinner v-if="running" />
            <WorkspaceNavIcon v-else name="executions" class="size-4 shrink-0" />
            <span class="truncate">{{ running ? 'Running…' : choice ? `Run ${choice.name}` : 'Choose a Workflow' }}</span>
          </button>
        </PageActions>
      </template>
    </div>

    <DiscardDialog
      :open="confirmingSample"
      title="Start from the sample?"
      text="It replaces what you’ve given here."
      confirm="Use the sample"
      @stay="confirmingSample = false"
      @discard="useSample"
    />
  </main>
</template>
