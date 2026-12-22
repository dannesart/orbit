<!--
  Runs, newest first, each a row that opens it: the workspace's Executions, or one Workflow's (its
  Executions place, and the workspace's Executions with ?workflow=). One implementation, wherever runs
  are listed. With none yet, one thing to do: New execution. An empty list is only ever the server's
  answer; loading and failure are said as what they are. No dashboard: the runs are the thing to see.
  The place around it gives the header (scoped: how the list stands, and how many runs it holds), so its
  own actions sit with it. Within a Workflow, that header is its toolbar (the Test suite's spacing).
-->
<script setup lang="ts">
import type { ExecutionSummary } from '~~/server/utils/executions'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { statusOf } from '~/definitions/library'
import ExecutionMark from '~/executions/ExecutionMark.vue'
import { executionPath, executionsKey, momentOf, newExecutionPath, outcomeWords, personWords } from '~/executions/words'

const props = defineProps<{
  workspaceId: string
  /** One Workflow's runs only. */
  workflowId?: string | null
  /** Shown inside the Workflow's own place: rows say what happened and which draft revision ran, not its name again. */
  withinWorkflow?: boolean
}>()

const account = useAccount()
const only = computed(() => props.workflowId || null)
const { data, pending, error, refresh } = useFetch<{ executions: ExecutionSummary[] }>(() => `/api/workspaces/${props.workspaceId}/executions${only.value ? `?workflow=${encodeURIComponent(only.value)}` : ''}`, {
  key: () => (only.value ? `${executionsKey(props.workspaceId)}:workflow:${only.value}` : executionsKey(props.workspaceId)),
  lazy: true,
  // One Workflow's runs are asked afresh each time (a run started elsewhere clears only the full list).
  getCachedData: only.value ? () => undefined : undefined,
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  } else if (statusOf(e) === 404 && !only.value) {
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
defineExpose({ state })
</script>

<template>
  <div :aria-busy="state === 'loading'">
    <slot name="header" :state="state" :count="data?.executions.length ?? null" />

    <div v-if="state === 'loading'" class="flex items-center gap-2 text-sm text-slate-500" :class="withinWorkflow ? 'mt-4' : 'mt-8'" role="status" data-executions-loading>
      <Spinner />
      Loading Executions…
    </div>

    <div v-else-if="state === 'failed'" class="max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" :class="withinWorkflow ? 'mt-4' : 'mt-8'" role="alert" data-executions-failed>
      <p class="font-medium text-slate-900">We couldn’t load {{ only ? 'its' : 'this workspace’s' }} Executions</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching them, not an empty list.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <!-- None yet: one obvious thing to do -->
    <section v-else-if="state === 'empty'" class="mx-auto flex max-w-md flex-col items-center text-center" :class="withinWorkflow ? 'mt-6' : 'mt-16 sm:mt-24'" data-executions-empty>
      <span class="grid size-14 place-items-center rounded-2xl bg-accent-50 text-accent-600" aria-hidden="true"><WorkspaceNavIcon name="executions" class="size-7" /></span>
      <p class="mt-5 text-lg font-semibold tracking-tight text-slate-900">{{ only ? 'It hasn’t run yet' : 'Run a Workflow, and see what happens' }}</p>
      <p class="mt-1.5 text-sm text-pretty text-slate-500">It starts with what you give it, and every step runs for real. Each run is kept here.</p>
      <!-- Within its Workflow, Run in its toolbar above is the way: not repeated here -->
      <NuxtLink v-if="!withinWorkflow" :to="newExecutionPath(workspaceId, only ?? undefined)" class="btn-primary mt-6" data-first-execution>
        <DefinitionsIcon name="plus" class="size-4" />
        New execution
      </NuxtLink>
    </section>

    <!-- The runs, newest first -->
    <ul v-else class="flex flex-col divide-y divide-slate-100 overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-card" :class="withinWorkflow ? 'mt-4' : 'mt-6'" data-executions-list>
      <li v-for="e in data!.executions" :key="e.id">
        <NuxtLink
          :to="executionPath(workspaceId, e.id)"
          class="flex items-center gap-4 px-4 py-4 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset sm:px-5"
          :data-execution="e.id"
          :data-outcome="e.outcome"
          :data-input-source="e.inputSource ?? undefined"
        >
          <ExecutionMark :outcome="e.outcome" />
          <span v-if="withinWorkflow" class="min-w-0 flex-1">
            <span class="block truncate font-medium" :class="e.outcome === 'succeeded' ? 'text-emerald-700' : 'text-red-700'">{{ outcomeWords(e) }}</span>
            <span class="block truncate text-sm text-slate-500">Draft revision {{ e.revision }}<template v-if="e.inputSource === 'test_case'"> · given by a Test case</template></span>
          </span>
          <span v-else class="min-w-0 flex-1">
            <span class="block truncate font-semibold text-slate-900">{{ e.workflow.name }}</span>
            <span class="block truncate text-sm" :class="e.outcome === 'succeeded' ? 'text-emerald-700' : 'text-red-700'">{{ outcomeWords(e) }}<span v-if="e.inputSource === 'test_case'" class="text-slate-500"> · given by a Test case</span></span>
          </span>
          <span class="hidden shrink-0 text-right text-xs text-slate-500 sm:block">
            <span class="block">{{ momentOf(e.startedAt) }}</span>
            <span class="block">by {{ personWords(e.startedBy) }}</span>
          </span>
          <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-300" />
        </NuxtLink>
      </li>
    </ul>
  </div>
</template>
