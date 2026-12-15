<script setup lang="ts">
// The workspace's Executions: every run of its Workflows, newest first, each a row that opens it. With
// none yet, one thing to do: New execution. Every member may run and look. An empty list is only ever
// the server's answer; loading and failure are said as what they are. No dashboard: the runs are the
// thing to see.
//
// With ?workflow=<id> (a Workflow overview's "See all its runs"), only that Workflow's runs, said so,
// with the way to every run.
import type { ExecutionSummary } from '~~/server/utils/executions'
import type { WorkflowDetail } from '~~/server/utils/workflows'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { statusOf } from '~/definitions/library'
import ExecutionMark from '~/executions/ExecutionMark.vue'
import { executionPath, executionsKey, executionsPath, momentOf, newExecutionPath, outcomeWords, personWords } from '~/executions/words'
import { workflowPath } from '~/workflows/library'

const { workspace: ws } = useCurrentWorkspace()
useHead({ title: () => `Executions · ${ws.value.name} · Orbit` })
const account = useAccount()
const route = useRoute()
/** One Workflow's runs only, when the address says so. */
const only = computed(() => (typeof route.query.workflow === 'string' && route.query.workflow ? route.query.workflow : null))

const { data, pending, error, refresh } = useFetch<{ executions: ExecutionSummary[] }>(() => `/api/workspaces/${ws.value.id}/executions${only.value ? `?workflow=${encodeURIComponent(only.value)}` : ''}`, {
  key: () => (only.value ? `${executionsKey(ws.value.id)}:workflow:${only.value}` : executionsKey(ws.value.id)),
  lazy: true,
  // One Workflow's runs are asked afresh each time (a run started elsewhere clears only the full list).
  getCachedData: only.value ? () => undefined : undefined,
})
/** The Workflow whose runs these are, as it's named now (lazily, never blocking the list). */
const { data: onlyWorkflow } = useFetch<WorkflowDetail>(() => `/api/workspaces/${ws.value.id}/workflows/${only.value}`, {
  key: () => `workflow:${ws.value.id}:${only.value}:named`,
  lazy: true,
  immediate: !!only.value,
  watch: [only],
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  } else if (statusOf(e) === 404) {
    showError({ statusCode: 404, statusMessage: 'Workspace not found', fatal: true })
  }
})
const state = computed(() => (data.value ? (data.value.executions.length ? 'ready' : 'empty') : error.value ? 'failed' : pending.value ? 'loading' : 'failed'))
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12" :aria-busy="state === 'loading'">
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <h1 class="page-title">Executions</h1>
      <NuxtLink v-if="state === 'ready'" :to="newExecutionPath(ws.id, only ?? undefined)" class="btn-primary ml-auto" data-new-execution>
        <DefinitionsIcon name="plus" class="size-4" />
        New execution
      </NuxtLink>
    </div>
    <p v-if="only" class="mt-2 text-sm text-slate-500" data-executions-only>
      Only the runs of
      <NuxtLink :to="workflowPath(ws.id, only)" class="link">{{ onlyWorkflow?.draft.name ?? 'one Workflow' }}</NuxtLink>
      · <NuxtLink :to="executionsPath(ws.id)" class="link" data-executions-show-all>Show every run</NuxtLink>
    </p>

    <div v-if="state === 'loading'" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status" data-executions-loading>
      <Spinner />
      Loading Executions…
    </div>

    <div v-else-if="state === 'failed'" class="mt-8 max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-executions-failed>
      <p class="font-medium text-slate-900">We couldn’t load this workspace’s Executions</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching them, not an empty list.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <!-- None yet: one obvious thing to do -->
    <section v-else-if="state === 'empty'" class="mx-auto mt-16 flex max-w-md flex-col items-center text-center sm:mt-24" data-executions-empty>
      <span class="grid size-14 place-items-center rounded-2xl bg-accent-50 text-accent-600" aria-hidden="true"><WorkspaceNavIcon name="executions" class="size-7" /></span>
      <p class="mt-5 text-lg font-semibold tracking-tight text-slate-900">{{ only ? 'It hasn’t run yet' : 'Run a Workflow, and see what happens' }}</p>
      <p class="mt-1.5 text-sm text-pretty text-slate-500">It starts with what you give it, and every step runs for real. Each run is kept here.</p>
      <NuxtLink :to="newExecutionPath(ws.id, only ?? undefined)" class="btn-primary mt-6" data-first-execution>
        <DefinitionsIcon name="plus" class="size-4" />
        New execution
      </NuxtLink>
    </section>

    <!-- The runs, newest first -->
    <ul v-else class="mt-6 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-card" data-executions-list>
      <li v-for="e in data!.executions" :key="e.id">
        <NuxtLink
          :to="executionPath(ws.id, e.id)"
          class="flex items-center gap-4 px-4 py-4 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset sm:px-5"
          :data-execution="e.id"
          :data-outcome="e.outcome"
        >
          <ExecutionMark :outcome="e.outcome" />
          <span class="min-w-0 flex-1">
            <span class="block truncate font-semibold text-slate-900">{{ e.workflow.name }}</span>
            <span class="block truncate text-sm" :class="e.outcome === 'succeeded' ? 'text-emerald-700' : 'text-red-700'">{{ outcomeWords(e) }}</span>
          </span>
          <span class="hidden shrink-0 text-right text-xs text-slate-500 sm:block">
            <span class="block">{{ momentOf(e.startedAt) }}</span>
            <span class="block">by {{ personWords(e.startedBy) }}</span>
          </span>
          <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-300" />
        </NuxtLink>
      </li>
    </ul>
  </main>
</template>
