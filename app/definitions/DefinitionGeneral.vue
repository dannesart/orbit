<script setup lang="ts">
// General: a Definition's identity for people. Its current name, description, icon and colour, which
// describe it and never its contract. The owner and stewards change them here, with their own Save
// (metadataEditor.ts): saving makes no version and changes nothing about any. Everyone else sees them.
// The names its versions were published with stay as they were, and are listed when they differ.
//
// Unsaved changes are protected like any unsaved work (leaving.ts): leaving the page, reloading,
// closing the tab and signing out ask first; a save that's with the server holds them; a failed save
// keeps every edit. Moving between General, Model and Preview loses nothing.
import type { DefinitionDetail } from '~~/server/utils/definitions'
import AppearancePicker from './AppearancePicker.vue'
import DefinitionTile from './DefinitionTile.vue'
import DiscardDialog from './DiscardDialog.vue'
import { nameNotes } from './draft'
import { createLeaveGuard } from './leaving'
import { propertyCount } from './library'
import { createMetadataEditor } from './metadataEditor'

const props = defineProps<{ definition: DefinitionDetail; workspaceId: string; workspaceName: string; otherNames: readonly string[] }>()
const emit = defineEmits<{ saved: [DefinitionDetail] }>()

const editor = createMetadataEditor({
  saved: props.definition,
  // (A plain string: the typed router would otherwise narrow this path to its GET.)
  save: (request) => $fetch<DefinitionDetail>(`/api/workspaces/${props.workspaceId}/definitions/${props.definition.id}` as string, { method: 'PATCH', body: request }),
})
const { name, description, appearance, saving, dirty, shown, ready } = editor
const notes = computed(() => (dirty.value ? nameNotes(name.value, props.otherNames, props.workspaceName) : []))
const latest = computed(() => props.definition.versions.at(-1)!)
/** Versions published under a name other than today's: their names are theirs, frozen with them. */
const publishedAs = computed(() => props.definition.versions.filter((v) => v.name !== props.definition.name))

// Only those who may edit have anything to protect.
const guard = createLeaveGuard(() => ({ dirty: props.definition.mayCreateVersions && dirty.value, saving: saving.value, saved: false }))
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut()
})
watch(saving, (now) => { if (!now) held.value = false })

const justSaved = ref(false)
watch(dirty, (now) => {
  if (!now) return
  justSaved.value = false
  guard.rearm() // new changes are protected again, even after an earlier Discard
})
async function save() {
  const made = await editor.submit()
  if (!made) return nextTick(() => document.getElementById('general-problems')?.focus())
  justSaved.value = true
  emit('saved', made)
}
</script>

<template>
  <div data-definition-general>
    <!-- The owner and stewards: change it -->
    <form v-if="definition.mayCreateVersions" class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]" novalidate data-general-form @submit.prevent="save">
      <div class="min-w-0">
        <label for="general-name" class="block text-sm font-medium text-slate-700">Name</label>
        <input id="general-name" :value="name" type="text" maxlength="64" autocomplete="off" class="field" data-general-name @input="editor.edit({ name: ($event.target as HTMLInputElement).value })">
        <p v-for="note in notes" :key="note" class="mt-1.5 text-sm text-slate-500" data-name-note>{{ note }}</p>

        <label for="general-description" class="mt-5 flex items-baseline justify-between text-sm font-medium text-slate-700">
          <span>Description <span class="font-normal text-slate-400">Optional</span></span>
          <span class="text-xs font-normal text-slate-400" aria-hidden="true">{{ [...description].length }}/280</span>
        </label>
        <textarea id="general-description" :value="description" rows="3" maxlength="280" class="field resize-none" placeholder="What it describes, in a sentence" data-general-description @input="editor.edit({ description: ($event.target as HTMLTextAreaElement).value })" />

        <!-- As it will look in the Library -->
        <p class="mt-6 text-sm font-medium text-slate-700">In the Library</p>
        <div class="mt-2 flex max-w-sm flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white p-4" data-appearance-preview>
          <span class="flex items-center gap-3">
            <DefinitionTile :appearance="appearance" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium text-slate-900">{{ name.trim() || 'Unnamed' }}</span>
              <span class="block text-xs text-slate-500">v{{ latest.version }} · {{ propertyCount(latest.fields.length) }}</span>
            </span>
          </span>
          <span v-if="description.trim()" class="line-clamp-2 text-sm text-slate-600">{{ description.trim() }}</span>
        </div>
      </div>

      <AppearancePicker :model-value="appearance" id-prefix="general" @update:model-value="editor.edit({ appearance: $event })" />

      <div class="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5 lg:col-span-2">
        <div v-if="shown.length" id="general-problems" tabindex="-1" class="w-full rounded-2xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" aria-live="polite" data-general-problems>
          <ul class="list-disc pl-5"><li v-for="p in shown" :key="p">{{ p }}</li></ul>
        </div>
        <p v-if="held && saving" class="text-sm text-slate-500" role="status" data-still-saving>Still saving. You can leave once Orbit has answered.</p>
        <p v-else-if="justSaved" class="text-sm text-emerald-700" role="status" data-general-saved>Saved. No version was made.</p>
        <button v-if="dirty" type="button" class="link ml-auto text-sm" data-general-revert @click="editor.revert()">Revert</button>
        <button type="submit" class="btn-primary w-auto rounded-full px-5 py-2 text-sm" :class="{ 'ml-auto': !dirty }" :disabled="!ready" data-general-save>
          <Spinner v-if="saving" />
          {{ saving ? 'Saving…' : 'Save changes' }}
        </button>
      </div>
    </form>

    <!-- Everyone else: see it -->
    <dl v-else class="grid max-w-xl gap-5 text-sm" data-general-view>
      <div>
        <dt class="text-xs font-medium text-slate-500">Name</dt>
        <dd class="mt-1 text-slate-900">{{ definition.name }}</dd>
      </div>
      <div>
        <dt class="text-xs font-medium text-slate-500">Description</dt>
        <dd class="mt-1 whitespace-pre-line text-slate-700">{{ definition.description || '—' }}</dd>
      </div>
    </dl>

    <!-- History: each version's own name -->
    <section v-if="publishedAs.length" class="mt-8 max-w-xl" aria-labelledby="published-names" data-published-names>
      <h3 id="published-names" class="text-xs font-medium text-slate-500">Published as</h3>
      <ul class="mt-2 flex flex-col gap-1 text-sm text-slate-600">
        <li v-for="v in publishedAs" :key="v.version">Version {{ v.version }}: <span class="font-medium text-slate-900">{{ v.name }}</span></li>
      </ul>
    </section>

    <DiscardDialog
      :open="asking"
      :title="`Discard changes to ${definition.name}?`"
      text="Its name, description and appearance stay as they were saved."
      confirm="Discard changes"
      @stay="guard.answer(false)"
      @discard="editor.revert(); guard.answer(true)"
    />
  </div>
</template>
