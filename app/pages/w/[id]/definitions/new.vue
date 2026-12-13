<script setup lang="ts">
// Making a Definition, on its own page: DefinitionCreator (General, Model and Preview; one Create),
// which Mapping Studio's "Create a Definition" uses too. This page loads the workspace's Definitions,
// says when someone may not make one (only the owner and stewards may: the server's `mayCreate`),
// protects unsaved work (leaving asks first: leaving.ts), and opens the Library once it's made.
import type { DefinitionCatalogue, DefinitionLibrary } from '~~/server/utils/definitions'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionCreator from '~/definitions/DefinitionCreator.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import { catalogueKey, libraryKey, libraryPath, statusOf } from '~/definitions/library'

const { workspace: ws } = useCurrentWorkspace()
const back = computed(() => workspaceBack(useRoute().path, ws.value.id))
useHead({ title: () => `New Definition · ${ws.value.name} · Orbit` })
const account = useAccount()

// Who may make one, and the names already here (for gentle notes), from the Library itself.
const { data: library, pending, error, refresh } = useFetch<DefinitionLibrary>(() => `/api/workspaces/${ws.value.id}/definitions`, {
  key: libraryKey(ws.value.id),
  lazy: true,
})
// The workspace's Definitions as building blocks: what may be referenced, and how references resolve.
const { data: catalogueAnswer, pending: cataloguePending, error: catalogueError, refresh: refreshCatalogue } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${ws.value.id}/definitions/catalogue`, {
  key: catalogueKey(ws.value.id),
  lazy: true,
})
const catalogue = computed(() => definitionCatalogue(ws.value.id, catalogueAnswer.value))
watch([error, catalogueError], ([libraryError, blocksError]) => {
  const e = libraryError ?? blocksError
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  } else if (statusOf(e) === 404) {
    showError({ statusCode: 404, statusMessage: 'Workspace not found', fatal: true })
  }
})

const creator = useTemplateRef<InstanceType<typeof DefinitionCreator>>('creator')
const existingNames = computed(() => library.value?.definitions.map((d) => d.name) ?? [])

// Unsaved work is never lost by accident: in-app navigation asks (DiscardDialog), and so does the
// browser before a reload or closing the tab, and signing out before the session ends. While a
// Save is with the server, the page stays.
const guard = createLeaveGuard(() => {
  const editor = creator.value?.editor
  return { dirty: !!editor?.dirty.value, saving: !!editor?.saving.value, saved: !!editor?.saved.value }
})
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave) // asks before the session ends, not after
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut()
})
watch(() => creator.value?.editor.saving.value, (now) => { if (!now) held.value = false })

async function created(made: { id: string }) {
  clearNuxtData(catalogueKey(ws.value.id)) // a new building block
  await refreshNuxtData(libraryKey(ws.value.id))
  await navigateTo({ path: libraryPath(ws.value.id), query: { created: made.id } })
}
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await Promise.all([refresh(), refreshCatalogue()])
  retrying.value = false
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-7xl lg:px-0 lg:pb-12">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />

    <div v-if="(!library && pending) || (!catalogueAnswer && cataloguePending)" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner />
      Loading…
    </div>

    <div v-else-if="!library || !catalogueAnswer" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-new-failed>
      <p class="font-medium text-slate-900">We couldn’t reach this workspace’s Definitions</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <section v-else-if="!library.mayCreate" class="mt-6 max-w-xl card p-8" aria-labelledby="not-yours" data-may-not-create>
      <h1 id="not-yours" class="text-xl font-semibold tracking-tight text-slate-900">Only the owner and stewards make Definitions here</h1>
      <p class="mt-2 text-slate-500">You can look at every Definition in {{ ws.name }} in the Library.</p>
    </section>

    <DefinitionCreator
      v-else
      ref="creator"
      :workspace-id="ws.id"
      :workspace-name="ws.name"
      :catalogue="catalogue"
      :existing-names="existingNames"
      :held="held"
      @created="created"
    >
      <template #cancel><NuxtLink :to="libraryPath(ws.id)" class="link text-sm">Cancel</NuxtLink></template>
    </DefinitionCreator>

    <DiscardDialog :open="asking" @stay="guard.answer(false)" @discard="guard.answer(true)" />
  </main>
</template>
