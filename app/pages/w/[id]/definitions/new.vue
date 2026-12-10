<script setup lang="ts">
// Making a Definition, in the Studio's three parts (adapted from the approved experiment's editor,
// d166c65): General (its name, optional description, icon and colour), Model (its first version's
// properties: text, number and yes/no, local objects, and references to exact versions of this
// workspace's Definitions) and Preview (trying an example: illustrative, never needed). Its identity
// stays in view as it's made, and so does the one action, Create, which makes the Definition with
// its metadata and version 1 together. What's in the way is Orbit's own check, in the approved words,
// shown once Create is pressed, each with where it can be fixed; the server decides, and nothing is
// reported as saved unless it said so. Only the owner and stewards may (the server's `mayCreate`).
// Leaving with unsaved work asks first (leaving.ts).
import type { DefinitionCatalogue, DefinitionLibrary } from '~~/server/utils/definitions'
import AppearancePicker from '~/definitions/AppearancePicker.vue'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { type EditorPart, createDefinitionEditor } from '~/definitions/editor'
import { createLeaveGuard } from '~/definitions/leaving'
import { catalogueKey, libraryKey, libraryPath, propertyCount, statusOf } from '~/definitions/library'
import LivePreview from '~/definitions/LivePreview.vue'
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
const { name, description, appearance, draft, saving, saved, notes, shown, located, attempted } = editor

// --- General, Model, Preview ---
type Part = EditorPart | 'preview'
const PARTS: { key: Part; label: string }[] = [{ key: 'general', label: 'General' }, { key: 'model', label: 'Model' }, { key: 'preview', label: 'Preview' }]
const LABELS: Record<Part, string> = { general: 'General', model: 'Model', preview: 'Preview' }
const part = ref<Part>('general')
const previewed = ref(false)
watch(part, (now) => { if (now === 'preview') previewed.value = true })
const tabs = useTemplateRef<HTMLElement>('tabs')
function onTabKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  const i = (PARTS.findIndex((p) => p.key === part.value) + step + PARTS.length) % PARTS.length
  part.value = PARTS[i]!.key
  nextTick(() => tabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}
/** Each problem shown, with where it can be fixed (the server's own refusals have no place). */
const shownWithPlace = computed(() => shown.value.map((text) => ({ text, part: attempted.value ? located.value.find((p) => p.text === text)?.part ?? null : null })))
const properties = computed(() => draft.value.fields.filter((f) => f.name.trim()).length)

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
const tab = 'inline-flex h-10 flex-1 items-center justify-center rounded-full px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 sm:flex-none'
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-7xl lg:px-0 lg:pb-12">
    <NuxtLink :to="libraryPath(ws.id)" class="back-link">
      <DefinitionsIcon name="chevron" class="size-4 shrink-0 rotate-180" />
      Definitions
    </NuxtLink>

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

    <form v-else novalidate data-new-definition-form @submit.prevent="save">
      <!-- What's being made: always in view -->
      <header class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-4" data-studio-header>
        <div class="flex min-w-0 flex-1 basis-72 items-center gap-3">
          <DefinitionTile :appearance="appearance" size="lg" />
          <div class="min-w-0">
            <h1 id="new-definition" class="truncate page-title">{{ name.trim() || 'New Definition' }}</h1>
            <p class="text-sm text-slate-500">Version 1 · {{ propertyCount(properties) }}</p>
          </div>
        </div>
        <div ref="tabs" class="flex w-full rounded-full bg-slate-100 p-1 sm:w-auto" role="tablist" aria-label="New Definition" @keydown="onTabKey">
          <button
            v-for="p in PARTS"
            :id="`part-${p.key}`"
            :key="p.key"
            type="button"
            role="tab"
            :aria-selected="part === p.key"
            :aria-controls="`panel-${p.key}`"
            :tabindex="part === p.key ? 0 : -1"
            :class="[tab, part === p.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
            :data-part="p.key"
            @click="part = p.key"
          >
            {{ p.label }}
          </button>
        </div>
      </header>

      <div class="mt-6 card p-4 sm:p-8">
        <!-- General: who it is, for people -->
        <div v-show="part === 'general'" id="panel-general" role="tabpanel" aria-labelledby="part-general" class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
          <div class="min-w-0">
            <label for="definition-name" class="block text-sm font-medium text-slate-700">Name</label>
            <input
              id="definition-name"
              :value="name"
              type="text"
              maxlength="64"
              autocomplete="off"
              placeholder="e.g. Person or Invoice"
              class="field"
              data-definition-name
              @input="editor.setName(($event.target as HTMLInputElement).value)"
            >
            <p v-for="note in notes" :key="note" class="mt-1.5 text-sm text-slate-500" data-name-note>{{ note }}</p>
            <label for="definition-description" class="mt-5 flex items-baseline justify-between text-sm font-medium text-slate-700">
              <span>Description <span class="font-normal text-slate-400">Optional</span></span>
              <span class="text-xs font-normal text-slate-400" aria-hidden="true">{{ [...description].length }}/280</span>
            </label>
            <textarea id="definition-description" :value="description" rows="3" maxlength="280" class="field resize-none" placeholder="What it describes, in a sentence" data-definition-description @input="editor.setDescription(($event.target as HTMLTextAreaElement).value)" />
          </div>
          <AppearancePicker :model-value="appearance" id-prefix="new" @update:model-value="editor.setAppearance($event)" />
        </div>

        <!-- Model: its first version's properties -->
        <div v-show="part === 'model'" id="panel-model" role="tabpanel" aria-labelledby="part-model">
          <ModelBuilder :draft="draft" id-prefix="new-definition" :catalogue="catalogue" :workspace-id="ws.id" @update:draft="editor.setDraft($event)" />
        </div>

        <!-- Preview: optional, never needed to create anything -->
        <div v-if="previewed" v-show="part === 'preview'" id="panel-preview" role="tabpanel" aria-labelledby="part-preview">
          <LivePreview :fields="draft.fields" subject="Version 1" :name="name.trim()" :appearance="appearance" id-prefix="new-preview" :catalogue="catalogue" />
        </div>

        <div class="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
          <div v-if="shown.length" id="save-problems" tabindex="-1" class="w-full rounded-2xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" role="alert" data-save-problems>
            <p class="font-medium">Before it can be created</p>
            <ul class="mt-1 list-disc pl-5">
              <li v-for="p in shownWithPlace" :key="p.text">
                {{ p.text }}
                <button v-if="p.part && p.part !== part" type="button" class="link ml-1 text-xs" :data-go-to="p.part" @click="part = p.part">Go to {{ LABELS[p.part] }}</button>
              </li>
            </ul>
          </div>
          <p v-if="held && saving" class="mr-auto text-sm text-slate-500" role="status" data-still-saving>Still saving. You can leave once Orbit has answered.</p>
          <NuxtLink :to="libraryPath(ws.id)" class="link text-sm">Cancel</NuxtLink>
          <button type="submit" class="btn-primary" :disabled="saving || !!saved" data-save-definition :aria-busy="saving">
            <Spinner v-if="saving" />
            {{ saving ? 'Creating…' : 'Create Definition' }}
          </button>
        </div>
      </div>
    </form>

    <DiscardDialog :open="asking" @stay="guard.answer(false)" @discard="guard.answer(true)" />
  </main>
</template>
