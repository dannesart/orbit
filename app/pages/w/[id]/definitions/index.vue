<script setup lang="ts">
// The workspace's Definitions Library: what its information is, made here and kept. Every member may
// look; the owner and stewards make new ones (the server says who: `mayCreate`). Each Definition is
// one compact row: its name, its latest version and how many properties that has. An empty Library
// is only ever the server's answer; loading and failure are shown as what they are, with a way to
// try again. Signed out and "not a member" are the workspace layout's (pages/w/[id].vue), as on
// every workspace page.
import type { DefinitionLibrary } from '~~/server/utils/definitions'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { definitionPath, libraryKey, libraryState, newDefinitionPath, propertyCount, statusOf } from '~/definitions/library'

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

// Just made one: it's named once, here, and its row is marked.
const created = computed(() => {
  const id = typeof route.query.created === 'string' ? route.query.created : null
  return id ? data.value?.definitions.find((d) => d.id === id) ?? null : null
})
</script>

<template>
  <main class="mx-auto max-w-2xl px-4 pt-10 pb-20 sm:px-6 sm:pt-14">
    <section class="animate-rise rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm sm:p-8" aria-labelledby="definitions" :aria-busy="state === 'loading'">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h1 id="definitions" class="text-2xl font-semibold tracking-tight text-slate-900">Definitions</h1>
          <p class="mt-2 text-slate-500">What the information in {{ ws.name }} is, kept here.</p>
        </div>
        <NuxtLink v-if="data?.mayCreate" :to="newDefinitionPath(ws.id)" class="btn-primary shrink-0" data-new-definition>
          <DefinitionsIcon name="plus" class="size-4" />
          New Definition
        </NuxtLink>
      </div>

      <p v-if="created" class="mt-6 rounded-2xl bg-accent-50/70 px-4 py-3 text-sm text-accent-800 ring-1 ring-accent-200/70" role="status" data-created>
        <span class="font-medium">{{ created.name }}</span> is saved, as version 1.
      </p>

      <!-- Loading: said, never shown as empty -->
      <div v-if="state === 'loading'" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status" data-library-loading>
        <Spinner />
        Loading Definitions…
      </div>

      <!-- The request failed: never an empty Library -->
      <div v-else-if="state === 'failed'" class="mt-6 rounded-2xl bg-slate-50 px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-library-failed>
        <p class="font-medium text-slate-900">We couldn’t load this workspace’s Definitions</p>
        <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching them, not an empty Library.</p>
        <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
      </div>

      <!-- None yet: the server said so -->
      <div v-else-if="state === 'empty'" class="mt-6 rounded-2xl border border-dashed border-slate-200 px-5 py-8 text-center" data-library-empty>
        <DefinitionsIcon name="definition" class="mx-auto size-6 text-slate-300" />
        <p class="mt-3 font-medium text-slate-900">No Definitions yet</p>
        <p class="mx-auto mt-1 max-w-sm text-sm text-pretty text-slate-500">
          A Definition says what some information is, such as a Person or an Invoice, and the properties it has.
          <template v-if="!data?.mayCreate"> The owner and stewards make them.</template>
        </p>
      </div>

      <ul v-else class="mt-6 flex flex-col gap-1.5" data-library-list>
        <li v-for="d in data!.definitions" :key="d.id">
          <NuxtLink
            :to="definitionPath(ws.id, d.id)"
            class="flex items-center gap-3 rounded-2xl px-3 py-3 ring-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :class="created?.id === d.id ? 'bg-accent-50/40 ring-accent-200' : 'ring-transparent hover:bg-slate-50 hover:ring-slate-200/80'"
            :data-definition="d.id"
          >
            <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-600">
              <DefinitionsIcon name="definition" class="size-4.5" />
            </span>
            <span class="min-w-0 flex-1">
              <span class="block [overflow-wrap:anywhere] font-medium text-slate-900">{{ d.name }}</span>
              <span class="block text-sm text-slate-500">Version {{ d.version }} · {{ propertyCount(d.properties) }}</span>
            </span>
            <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-400" />
          </NuxtLink>
        </li>
      </ul>
    </section>
  </main>
</template>
