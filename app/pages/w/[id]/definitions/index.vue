<script setup lang="ts">
// The workspace's Definitions Library, across the workspace's width: a compact header (the count, a
// search by name and description, grid or list, and New Definition for the owner and stewards), then
// the Definitions themselves, each a whole card or row that opens it, in its own icon and colour,
// with its description and latest version. Adapted from the approved experiment's catalogue
// (d166c65, DefinitionsPlace.vue) for the persistent Library: every member may look; the owner and
// stewards make new ones (the server says who: `mayCreate`).
//
// An empty Library is only ever the server's answer; loading and failure are shown as what they are,
// with a way to try again. Signed out and "not a member" are the workspace layout's.
import type { DefinitionLibrary } from '~~/server/utils/definitions'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import {
  LIBRARY_VIEW_KEY, type LibraryView, definitionPath, libraryKey, libraryState, libraryViewOf, newDefinitionPath, propertyCount, searchDefinitions, statusOf,
} from '~/definitions/library'

const { workspace: ws } = useCurrentWorkspace()
useHead({ title: () => `Definitions · ${ws.value.name} · Orbit` })
const route = useRoute()
const account = useAccount()

const { data, pending, error, refresh } = useFetch<DefinitionLibrary>(() => `/api/workspaces/${ws.value.id}/definitions`, {
  key: libraryKey(ws.value.id),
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
const state = computed(() => libraryState(pending.value, error.value, data.value))
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}

const query = ref('')
const found = computed(() => searchDefinitions(data.value?.definitions ?? [], query.value))

// Grid or list: remembered in this browser only (a convenience; never needed).
const view = ref<LibraryView>('grid')
onMounted(() => {
  try { view.value = libraryViewOf(localStorage.getItem(LIBRARY_VIEW_KEY)) } catch { /* storage unavailable: the default it is */ }
})
function show(next: LibraryView) {
  view.value = next
  try { localStorage.setItem(LIBRARY_VIEW_KEY, next) } catch { /* not remembered: fine */ }
}

// Just made one: named once, and its card marked.
const created = computed(() => {
  const id = typeof route.query.created === 'string' ? route.query.created : null
  return id ? data.value?.definitions.find((d) => d.id === id) ?? null : null
})
const meta = (d: { version: number; properties: number }) => `v${d.version} · ${propertyCount(d.properties)}`
const toggle = 'grid size-8 place-items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12" :aria-busy="state === 'loading'">
    <!-- Header: compact, one line on wide screens -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <h1 id="definitions" class="text-2xl font-semibold tracking-tight text-slate-900">
        Definitions
        <span v-if="data?.definitions.length" class="ml-1 text-base font-normal text-slate-400" data-library-count>{{ data.definitions.length }}</span>
      </h1>
      <div class="ml-auto flex w-full items-center gap-2 sm:w-auto">
        <label v-if="data?.definitions.length" class="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
          <span class="sr-only">Search Definitions</span>
          <DefinitionsIcon name="search" class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input
            v-model="query"
            type="search"
            autocomplete="off"
            placeholder="Search"
            class="w-full rounded-full border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-accent-500 focus:ring-2 focus:ring-accent-100"
            data-library-search
          >
        </label>
        <div v-if="data?.definitions.length" class="flex shrink-0 rounded-full bg-slate-100 p-0.5" role="group" aria-label="Show as">
          <button type="button" :class="[toggle, view === 'grid' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']" :aria-pressed="view === 'grid'" aria-label="Grid" title="Grid" data-view="grid" @click="show('grid')">
            <DefinitionsIcon name="grid" class="size-4" />
          </button>
          <button type="button" :class="[toggle, view === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']" :aria-pressed="view === 'list'" aria-label="List" title="List" data-view="list" @click="show('list')">
            <DefinitionsIcon name="list" class="size-4" />
          </button>
        </div>
        <NuxtLink v-if="data?.mayCreate" :to="newDefinitionPath(ws.id)" class="btn-primary w-auto shrink-0 rounded-full px-4 py-2 text-sm" data-new-definition>
          <DefinitionsIcon name="plus" class="size-4" />
          <span class="hidden sm:inline">New Definition</span>
          <span class="sm:hidden">New</span>
        </NuxtLink>
      </div>
    </div>

    <p v-if="created" class="mt-4 text-sm text-slate-600" role="status" data-created>
      <span class="font-medium text-slate-900">{{ created.name }}</span> is saved, as version 1.
    </p>

    <!-- Loading: said, never shown as empty -->
    <div v-if="state === 'loading'" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status" data-library-loading>
      <Spinner />
      Loading Definitions…
    </div>

    <!-- The request failed: never an empty Library -->
    <div v-else-if="state === 'failed'" class="mt-8 max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-library-failed>
      <p class="font-medium text-slate-900">We couldn’t load this workspace’s Definitions</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching them, not an empty Library.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <!-- None yet: an invitation the size of a card for those who may make one; a quiet line for everyone else -->
    <template v-else-if="state === 'empty'">
      <ul v-if="data?.mayCreate" class="mt-6 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(16rem,1fr))]" data-library-empty>
        <li>
          <NuxtLink :to="newDefinitionPath(ws.id)" class="flex items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-4 transition hover:border-accent-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" data-first-definition>
            <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-600"><DefinitionsIcon name="plus" class="size-5" /></span>
            <span class="min-w-0">
              <span class="block font-medium text-slate-900">Create {{ ws.name }}’s first Definition</span>
              <span class="block text-xs text-slate-500">Name it, then add its properties</span>
            </span>
          </NuxtLink>
        </li>
      </ul>
      <p v-else class="mt-8 text-sm text-slate-500" data-library-empty>No Definitions in {{ ws.name }} yet.</p>
    </template>

    <template v-else>
      <!-- Nothing matches the search -->
      <div v-if="!found.length" class="mt-8 text-sm text-slate-500" role="status" data-library-no-match>
        No Definitions match “{{ query.trim() }}”.
        <button type="button" class="link ml-1" @click="query = ''">Clear the search</button>
      </div>

      <!-- Grid: cards -->
      <ul v-else-if="view === 'grid'" class="mt-6 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(16rem,1fr))]" data-library-grid>
        <li v-for="d in found" :key="d.id">
          <NuxtLink
            :to="definitionPath(ws.id, d.id)"
            class="flex h-full flex-col gap-3 rounded-2xl border bg-white p-4 transition hover:shadow-md hover:shadow-slate-900/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :class="created?.id === d.id ? 'border-accent-300 ring-4 ring-accent-50' : 'border-slate-200/80 hover:border-slate-300'"
            :data-definition="d.id"
          >
            <span class="flex items-center gap-3">
              <DefinitionTile :appearance="d" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium text-slate-900">{{ d.name }}</span>
                <span class="block text-xs text-slate-500" data-definition-meta>{{ meta(d) }}</span>
              </span>
            </span>
            <span v-if="d.description" class="line-clamp-2 text-sm text-pretty text-slate-600" data-definition-description>{{ d.description }}</span>
          </NuxtLink>
        </li>
      </ul>

      <!-- List: compact rows -->
      <ul v-else class="mt-6 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white" data-library-list>
        <li v-for="d in found" :key="d.id">
          <NuxtLink
            :to="definitionPath(ws.id, d.id)"
            class="flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset"
            :class="created?.id === d.id ? 'bg-accent-50/40' : ''"
            :data-definition="d.id"
          >
            <DefinitionTile :appearance="d" size="sm" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium text-slate-900">{{ d.name }}</span>
              <span v-if="d.description" class="block truncate text-sm text-slate-500" data-definition-description>{{ d.description }}</span>
            </span>
            <span class="shrink-0 text-xs text-slate-500" data-definition-meta>{{ meta(d) }}</span>
          </NuxtLink>
        </li>
      </ul>
    </template>
  </main>
</template>
