<script setup lang="ts">
// The workspace's Knowledge Library, in the Workflows and Definitions Libraries' language: a compact
// header (the count, a search, grid or list, and New document for the owner and stewards), then the
// documents, each a whole card or row that opens it for reading, with its description and where its
// current revision stands.
//
// A document the person has suggestions waiting for shows how many, as a small link of its own beside the
// document's (SuggestionsWaiting.vue). With none waiting, nothing here differs.
//
// Search looks in each document's current title, description and content (the server's answer, a
// moment after typing stops); a document that matched in its content shows the line it matched in.
// Every member may look; the server says who may write (`mayEdit`). An empty Library is only ever the
// server's answer; loading and failure are shown as what they are, with a way to try again. Signed out
// and "not a member" are the workspace layout's.
import type { KnowledgeLibrary } from '~~/server/utils/knowledge'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { statusOf } from '~/definitions/library'
import {
  KNOWLEDGE_VIEW_KEY, type KnowledgeView, dayOf, documentPath, knowledgeKey, knowledgeState, knowledgeViewOf, newDocumentPath,
} from '~/knowledge/library'
import KnowledgeTile from '~/knowledge/KnowledgeTile.vue'
import SuggestionsWaiting from '~/knowledge/SuggestionsWaiting.vue'
import { knowledgeWaiting } from '~/attention/words'

const { workspace: ws } = useCurrentWorkspace()
useHead({ title: () => `Knowledge · ${ws.value.name} · Orbit` })
const account = useAccount()

// What's searched for: what's typed, a moment after typing stops.
const query = ref('')
const searched = ref('')
let pause: ReturnType<typeof setTimeout> | undefined
watch(query, (now) => {
  clearTimeout(pause)
  pause = setTimeout(() => { searched.value = now.trim() }, 250)
})
onBeforeUnmount(() => clearTimeout(pause))

const { data, pending, error, refresh } = useFetch<KnowledgeLibrary>(() => `/api/workspaces/${ws.value.id}/knowledge`, {
  key: knowledgeKey(ws.value.id),
  query: computed(() => (searched.value ? { q: searched.value } : {})),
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
const state = computed(() => knowledgeState(pending.value, error.value, data.value))
const searching = computed(() => !!query.value.trim() && (pending.value || query.value.trim() !== searched.value))
const found = computed(() => data.value?.documents ?? [])
// In the list, a row leaves room for its suggestions; where there's room, every row does, so their dates stay aligned.
const attention = useAttention()
const waits = (documentId: string) => !!knowledgeWaiting(attention.entry(ws.value.id), documentId)
const anyWaits = computed(() => found.value.some((d) => waits(d.id)))
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}

// Grid or list: remembered in this browser only (a convenience; never needed).
const view = ref<KnowledgeView>('grid')
onMounted(() => {
  try { view.value = knowledgeViewOf(localStorage.getItem(KNOWLEDGE_VIEW_KEY)) } catch { /* storage unavailable: the default it is */ }
})
function show(next: KnowledgeView) {
  view.value = next
  try { localStorage.setItem(KNOWLEDGE_VIEW_KEY, next) } catch { /* not remembered: fine */ }
}

const updated = (d: { revision: number; updatedAt: string }) => `${d.revision === 1 ? 'Written' : 'Updated'} ${dayOf(d.updatedAt)}`
const toggle = 'grid size-10 place-items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12" :aria-busy="state === 'loading'">
    <!-- Header: compact, one line on wide screens -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <h1 class="page-title">
        Knowledge
        <span v-if="data?.total" class="ml-1 text-base font-normal text-slate-400" data-knowledge-count>{{ data.total }}</span>
      </h1>
      <div class="ml-auto flex w-full items-center gap-2 sm:w-auto">
        <label v-if="data?.total" class="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
          <span class="sr-only">Search Knowledge</span>
          <DefinitionsIcon name="search" class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input
            v-model="query"
            type="search"
            autocomplete="off"
            maxlength="200"
            placeholder="Search"
            class="field mt-0 pr-3 pl-10 text-sm"
            data-knowledge-search
          >
        </label>
        <div v-if="data?.total" class="flex shrink-0 rounded-full bg-slate-100 p-1" role="group" aria-label="Show as">
          <button type="button" :class="[toggle, view === 'grid' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']" :aria-pressed="view === 'grid'" aria-label="Grid" title="Grid" data-view="grid" @click="show('grid')">
            <DefinitionsIcon name="grid" class="size-4" />
          </button>
          <button type="button" :class="[toggle, view === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']" :aria-pressed="view === 'list'" aria-label="List" title="List" data-view="list" @click="show('list')">
            <DefinitionsIcon name="list" class="size-4" />
          </button>
        </div>
        <NuxtLink v-if="data?.mayEdit" :to="newDocumentPath(ws.id)" class="btn-primary" data-new-document>
          <DefinitionsIcon name="plus" class="size-4" />
          <span class="hidden sm:inline">New document</span>
          <span class="sm:hidden">New</span>
        </NuxtLink>
      </div>
    </div>

    <!-- Loading: said, never shown as empty -->
    <div v-if="state === 'loading'" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status" data-knowledge-loading>
      <Spinner />
      Loading Knowledge…
    </div>

    <!-- The request failed: never an empty Library -->
    <div v-else-if="state === 'failed'" class="mt-8 max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-knowledge-failed>
      <p class="font-medium text-slate-900">We couldn’t load this workspace’s Knowledge</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching it, not an empty Library.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <!-- None yet: what Knowledge is for, and (for those who may) the first document -->
    <section v-else-if="state === 'empty'" class="mt-6 max-w-xl" data-knowledge-empty>
      <p class="text-sm text-pretty text-slate-500">
        Knowledge is where {{ ws.name }} keeps what it understands and wants: requirements, decisions, principles and direction, and why things are the way they are.
      </p>
      <NuxtLink v-if="data?.mayEdit" :to="newDocumentPath(ws.id)" class="mt-5 flex items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white/60 p-4 transition hover:border-accent-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" data-first-document>
        <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-600"><DefinitionsIcon name="plus" class="size-5" /></span>
        <span class="min-w-0">
          <span class="block font-medium text-slate-900">Write {{ ws.name }}’s first document</span>
          <span class="block text-xs text-slate-500">A title, a sentence about it, and Markdown</span>
        </span>
      </NuxtLink>
      <p v-else class="mt-4 text-sm text-slate-500">No documents in {{ ws.name }} yet. The owner and stewards write them.</p>
    </section>

    <template v-else>
      <div v-if="searching && !found.length" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status">
        <Spinner />
        Searching…
      </div>
      <!-- Nothing matches the search -->
      <div v-else-if="!found.length" class="mt-8 text-sm text-slate-500" role="status" data-knowledge-no-match>
        No documents match “{{ query.trim() }}”.
        <button type="button" class="link ml-1" @click="query = ''">Clear the search</button>
      </div>

      <!-- Grid: each card is one link: its tile, title and description, and where its current revision stands -->
      <ul v-else-if="view === 'grid'" class="mt-6 grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(17.5rem,1fr))]" :aria-busy="searching" data-knowledge-grid>
        <li v-for="d in found" :key="d.id" class="relative">
          <NuxtLink :to="documentPath(ws.id, d.id)" class="peer card card-link flex h-full flex-col p-5 sm:p-6" :data-document="d.id">
            <span class="flex-1">
              <KnowledgeTile size="lg" :appearance="d.appearance" />
              <span class="mt-4 block text-lg leading-snug font-semibold tracking-tight text-balance text-slate-900 [overflow-wrap:anywhere]">{{ d.title }}</span>
              <span v-if="d.description" class="mt-1.5 line-clamp-2 text-sm text-pretty text-slate-500" data-document-description>{{ d.description }}</span>
              <span v-if="d.excerpt" class="mt-2 line-clamp-2 rounded-lg bg-slate-50 px-2 py-1 text-xs text-slate-600" data-document-excerpt>{{ d.excerpt }}</span>
            </span>
            <span class="mt-5 flex items-center gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500" data-document-meta>
              <span class="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">Revision {{ d.revision }}</span>
              <span>{{ updated(d) }}</span>
            </span>
          </NuxtLink>
          <!-- It rises with the card, and holds there while it's pointed at itself -->
          <SuggestionsWaiting :workspace-id="ws.id" :document-id="d.id" class="absolute top-5 right-5 sm:top-6 sm:right-6 motion-safe:peer-hover:-translate-y-0.5 motion-safe:hover:-translate-y-0.5" />
        </li>
      </ul>

      <!-- List: compact rows -->
      <ul v-else class="mt-6 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white" :aria-busy="searching" data-knowledge-list>
        <li v-for="d in found" :key="d.id" class="relative">
          <NuxtLink
            :to="documentPath(ws.id, d.id)"
            class="flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset"
            :class="[waits(d.id) && 'pr-20', anyWaits && 'sm:pr-20']"
            :data-document="d.id"
          >
            <KnowledgeTile size="sm" :appearance="d.appearance" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-semibold text-slate-900">{{ d.title }}</span>
              <span v-if="d.excerpt" class="block truncate text-sm text-slate-500" data-document-excerpt>{{ d.excerpt }}</span>
              <span v-else-if="d.description" class="block truncate text-sm text-slate-500" data-document-description>{{ d.description }}</span>
            </span>
            <span class="hidden shrink-0 text-xs text-slate-500 sm:block" data-document-meta>Revision {{ d.revision }} · {{ updated(d) }}</span>
          </NuxtLink>
          <SuggestionsWaiting :workspace-id="ws.id" :document-id="d.id" class="absolute top-1/2 right-4 -translate-y-1/2" />
        </li>
      </ul>
    </template>
  </main>
</template>
