<script setup lang="ts">
// The workspace's Workflows Library, in the Definitions Library's language (pages/w/[id]/definitions):
// a compact header (the count, a search by name and description, grid or list, and New Workflow),
// then the Workflows themselves, each a whole card or row that opens its Designer, with its
// description, and what it is: a draft, with how many steps it has. Nothing here is invented: no
// health, runs or publication, because none of that exists yet.
//
// Every member may look, and make one (the server says so: `mayCreate`). An empty Library is only
// ever the server's answer; loading and failure are shown as what they are, with a way to try again.
// Signed out and "not a member" are the workspace layout's.
import { stepCount } from '#shared/features/workflows'
import type { WorkflowLibrary } from '~~/server/utils/workflows'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { statusOf } from '~/definitions/library'
import {
  WORKFLOWS_VIEW_KEY, type WorkflowsView, newWorkflowPath, searchWorkflows, workflowPath, workflowsKey, workflowsState, workflowsViewOf,
} from '~/workflows/library'
import WorkflowTile from '~/workflows/WorkflowTile.vue'

const { workspace: ws } = useCurrentWorkspace()
useHead({ title: () => `Workflows · ${ws.value.name} · Orbit` })
const account = useAccount()

const { data, pending, error, refresh } = useFetch<WorkflowLibrary>(() => `/api/workspaces/${ws.value.id}/workflows`, {
  key: workflowsKey(ws.value.id),
  lazy: true,
})
// Signed out, or no longer a member, while here: said as the workspace layout says it.
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  } else if (statusOf(e) === 404) {
    showError({ statusCode: 404, statusMessage: 'Workspace not found', fatal: true })
  }
})
const state = computed(() => workflowsState(pending.value, error.value, data.value))
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}

const query = ref('')
const found = computed(() => searchWorkflows(data.value?.workflows ?? [], query.value))

// Grid or list: remembered in this browser only (a convenience; never needed).
const view = ref<WorkflowsView>('grid')
onMounted(() => {
  try { view.value = workflowsViewOf(localStorage.getItem(WORKFLOWS_VIEW_KEY)) } catch { /* storage unavailable: the default it is */ }
})
function show(next: WorkflowsView) {
  view.value = next
  try { localStorage.setItem(WORKFLOWS_VIEW_KEY, next) } catch { /* not remembered: fine */ }
}

const meta = (w: { steps: number }) => `Draft · ${stepCount(w.steps)}`
const toggle = 'grid size-8 place-items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12" :aria-busy="state === 'loading'">
    <!-- Header: compact, one line on wide screens -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <h1 class="text-2xl font-semibold tracking-tight text-slate-900">
        Workflows
        <span v-if="data?.workflows.length" class="ml-1 text-base font-normal text-slate-400" data-workflows-count>{{ data.workflows.length }}</span>
      </h1>
      <div class="ml-auto flex w-full items-center gap-2 sm:w-auto">
        <label v-if="data?.workflows.length" class="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
          <span class="sr-only">Search Workflows</span>
          <DefinitionsIcon name="search" class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input
            v-model="query"
            type="search"
            autocomplete="off"
            placeholder="Search"
            class="w-full rounded-full border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-accent-500 focus:ring-2 focus:ring-accent-100"
            data-workflows-search
          >
        </label>
        <div v-if="data?.workflows.length" class="flex shrink-0 rounded-full bg-slate-100 p-0.5" role="group" aria-label="Show as">
          <button type="button" :class="[toggle, view === 'grid' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']" :aria-pressed="view === 'grid'" aria-label="Grid" title="Grid" data-view="grid" @click="show('grid')">
            <DefinitionsIcon name="grid" class="size-4" />
          </button>
          <button type="button" :class="[toggle, view === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']" :aria-pressed="view === 'list'" aria-label="List" title="List" data-view="list" @click="show('list')">
            <DefinitionsIcon name="list" class="size-4" />
          </button>
        </div>
        <NuxtLink v-if="data?.mayCreate" :to="newWorkflowPath(ws.id)" class="btn-primary w-auto shrink-0 rounded-full px-4 py-2 text-sm" data-new-workflow>
          <DefinitionsIcon name="plus" class="size-4" />
          <span class="hidden sm:inline">New Workflow</span>
          <span class="sm:hidden">New</span>
        </NuxtLink>
      </div>
    </div>

    <!-- Loading: said, never shown as empty -->
    <div v-if="state === 'loading'" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status" data-workflows-loading>
      <Spinner />
      Loading Workflows…
    </div>

    <!-- The request failed: never an empty Library -->
    <div v-else-if="state === 'failed'" class="mt-8 max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-workflows-failed>
      <p class="font-medium text-slate-900">We couldn’t load this workspace’s Workflows</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching them, not an empty Library.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <!-- None yet: an invitation the size of a card -->
    <template v-else-if="state === 'empty'">
      <ul v-if="data?.mayCreate" class="mt-6 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(16rem,1fr))]" data-workflows-empty>
        <li>
          <NuxtLink :to="newWorkflowPath(ws.id)" class="flex items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-4 transition hover:border-accent-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" data-first-workflow>
            <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-600"><DefinitionsIcon name="plus" class="size-5" /></span>
            <span class="min-w-0">
              <span class="block font-medium text-slate-900">Create {{ ws.name }}’s first Workflow</span>
              <span class="block text-xs text-slate-500">Name it, then open its Designer</span>
            </span>
          </NuxtLink>
        </li>
      </ul>
      <p v-else class="mt-8 text-sm text-slate-500" data-workflows-empty>No Workflows in {{ ws.name }} yet.</p>
    </template>

    <template v-else>
      <!-- Nothing matches the search -->
      <div v-if="!found.length" class="mt-8 text-sm text-slate-500" role="status" data-workflows-no-match>
        No Workflows match “{{ query.trim() }}”.
        <button type="button" class="link ml-1" @click="query = ''">Clear the search</button>
      </div>

      <!-- Grid: cards -->
      <ul v-else-if="view === 'grid'" class="mt-6 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(16rem,1fr))]" data-workflows-grid>
        <li v-for="w in found" :key="w.id">
          <NuxtLink
            :to="workflowPath(ws.id, w.id)"
            class="flex h-full flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4 transition hover:border-slate-300 hover:shadow-md hover:shadow-slate-900/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :data-workflow="w.id"
          >
            <span class="flex items-center gap-3">
              <WorkflowTile />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium text-slate-900">{{ w.name }}</span>
                <span class="block text-xs text-slate-500" data-workflow-meta>{{ meta(w) }}</span>
              </span>
            </span>
            <span v-if="w.description" class="line-clamp-2 text-sm text-pretty text-slate-600" data-workflow-description>{{ w.description }}</span>
          </NuxtLink>
        </li>
      </ul>

      <!-- List: compact rows -->
      <ul v-else class="mt-6 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white" data-workflows-list>
        <li v-for="w in found" :key="w.id">
          <NuxtLink
            :to="workflowPath(ws.id, w.id)"
            class="flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset"
            :data-workflow="w.id"
          >
            <WorkflowTile size="sm" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium text-slate-900">{{ w.name }}</span>
              <span v-if="w.description" class="block truncate text-sm text-slate-500" data-workflow-description>{{ w.description }}</span>
            </span>
            <span class="shrink-0 text-xs text-slate-500" data-workflow-meta>{{ meta(w) }}</span>
          </NuxtLink>
        </li>
      </ul>
    </template>
  </main>
</template>
