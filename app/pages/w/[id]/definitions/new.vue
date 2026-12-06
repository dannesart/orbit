<script setup lang="ts">
// Making a Definition: its name and its first version's properties (ModelBuilder: text, number and
// yes/no properties, local objects, and references to exact versions of this workspace's Definitions,
// from its catalogue), then Save. What's
// in the way is Orbit's own check, in the approved words, shown once Save is pressed; the server
// decides, and nothing is reported as saved unless it said so. Once saved, back to the Library,
// where it's named and marked. Only the owner and stewards may (the server's `mayCreate`); anyone
// else is told so, with no form to fill in. Leaving with unsaved work asks first (leaving.ts).
import type { DefinitionCatalogue, DefinitionLibrary } from '~~/server/utils/definitions'
import { definitionCatalogue } from '~/definitions/catalogue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createDefinitionEditor } from '~/definitions/editor'
import { createLeaveGuard } from '~/definitions/leaving'
import { catalogueKey, libraryKey, libraryPath, statusOf } from '~/definitions/library'
import ModelBuilder from '~/definitions/ModelBuilder.vue'

const { workspace: ws } = useCurrentWorkspace()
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

const editor = createDefinitionEditor({
  create: (request) => $fetch(`/api/workspaces/${ws.value.id}/definitions`, { method: 'POST', body: request }),
  workspaceName: () => ws.value.name,
  existingNames: () => library.value?.definitions.map((d) => d.name) ?? [],
  context: () => catalogue.value.context,
})
const { name, draft, saving, saved, notes, shown } = editor

// Unsaved work is never lost by accident: in-app navigation asks (DiscardDialog), and so does the
// browser before a reload or closing the tab, and signing out before the session ends. While a
// Save is with the server, the page stays.
const guard = createLeaveGuard(() => ({ dirty: editor.dirty.value, saving: saving.value, saved: !!saved.value }))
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
watch(saving, (now) => { if (!now) held.value = false })

async function save() {
  const made = await editor.submit()
  if (!made) {
    if (shown.value.length) nextTick(() => document.getElementById('save-problems')?.focus())
    return
  }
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
  <main class="mx-auto max-w-5xl px-4 pt-10 pb-20 sm:px-6 sm:pt-14">
    <NuxtLink :to="libraryPath(ws.id)" class="link text-sm">‹ Definitions</NuxtLink>

    <div v-if="(!library && pending) || (!catalogueAnswer && cataloguePending)" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner />
      Loading…
    </div>

    <div v-else-if="!library || !catalogueAnswer" class="mt-6 rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-new-failed>
      <p class="font-medium text-slate-900">We couldn’t reach this workspace’s Definitions</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <section v-else-if="!library.mayCreate" class="mt-6 rounded-3xl border border-slate-200/80 bg-white p-8 shadow-sm" aria-labelledby="not-yours" data-may-not-create>
      <h1 id="not-yours" class="text-xl font-semibold tracking-tight text-slate-900">Only the owner and stewards make Definitions here</h1>
      <p class="mt-2 text-slate-500">You can look at every Definition in {{ ws.name }} in the Library.</p>
    </section>

    <form v-else class="animate-rise mt-6 rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm sm:p-8" aria-labelledby="new-definition" novalidate @submit.prevent="save">
      <h1 id="new-definition" class="text-2xl font-semibold tracking-tight text-slate-900">New Definition</h1>
      <p class="mt-2 text-slate-500">Name what the information is, then the properties it has. It’s saved as version 1, which never changes.</p>

      <div class="mt-6 max-w-md">
        <label for="definition-name" class="text-sm font-medium text-slate-700">Name</label>
        <input
          id="definition-name"
          :value="name"
          type="text"
          maxlength="64"
          autocomplete="off"
          placeholder="e.g. Person or Invoice"
          class="field mt-1.5"
          data-definition-name
          @input="editor.setName(($event.target as HTMLInputElement).value)"
        >
        <p v-for="note in notes" :key="note" class="mt-1.5 text-sm text-slate-500" data-name-note>{{ note }}</p>
      </div>

      <ModelBuilder class="mt-8" :draft="draft" id-prefix="new-definition" :catalogue="catalogue" :workspace-id="ws.id" @update:draft="editor.setDraft($event)" />

      <div v-if="shown.length" id="save-problems" tabindex="-1" class="mt-6 rounded-2xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" role="alert" data-save-problems>
        <p class="font-medium">Before it can be saved</p>
        <ul class="mt-1 list-disc pl-5">
          <li v-for="p in shown" :key="p">{{ p }}</li>
        </ul>
      </div>

      <div class="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
        <p v-if="held && saving" class="mr-auto text-sm text-slate-500" role="status" data-still-saving>Still saving. You can leave once Orbit has answered.</p>
        <NuxtLink :to="libraryPath(ws.id)" class="link text-sm">Cancel</NuxtLink>
        <button type="submit" class="btn-primary" :disabled="saving || !!saved" data-save-definition>
          <Spinner v-if="saving" />
          {{ saving ? 'Saving…' : 'Save Definition' }}
        </button>
      </div>
    </form>

    <DiscardDialog :open="asking" @stay="guard.answer(false)" @discard="guard.answer(true)" />
  </main>
</template>
