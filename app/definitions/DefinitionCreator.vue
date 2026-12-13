<!--
  Making a Definition, in the Studio's three parts (adapted from the approved experiment's editor,
  d166c65): General (its name, optional description, icon and colour), Model (its first version's
  properties: text, number and yes/no, local objects, and references to exact versions of this
  workspace's Definitions) and Preview (trying an example: illustrative, never needed). Its identity
  stays in view as it's made, and so does the one action, Create, which makes the Definition with
  its metadata and version 1 together. What's in the way is Orbit's own check, in the approved words,
  shown once Create is pressed, each with where it can be fixed; the server decides, and nothing is
  reported as saved unless it said so.

  The one way a Definition is made, wherever it's made: the New Definition page, and Mapping Studio's
  "Create a Definition". Whoever shows it decides who may (the server's `mayCreate`, checked again
  when it's made), protects unsaved work, and what happens once it's made (`created`).
-->
<script setup lang="ts">
import type { DefinitionDetail } from '~~/server/utils/definitions'
import AppearancePicker from './AppearancePicker.vue'
import type { Catalogue } from './catalogue'
import DefinitionTile from './DefinitionTile.vue'
import type { Draft } from './draft'
import { type EditorPart, createDefinitionEditor } from './editor'
import { propertyCount } from './library'
import LivePreview from './LivePreview.vue'
import ModelBuilder from './ModelBuilder.vue'

const props = withDefaults(defineProps<{
  workspaceId: string
  workspaceName: string
  catalogue: Catalogue
  /** The workspace's Definitions' names: for gentle notes only, never blocking. */
  existingNames: readonly string[]
  /** Its properties to start with (a copy: draftFrom), rather than one empty property. */
  start?: Draft | null
  /** Its name is the page's heading (h1), or a section's (h2). */
  heading?: 'h1' | 'h2'
  /** Waiting for Orbit's answer before leaving (the leave guard's). */
  held?: boolean
  idPrefix?: string
}>(), { start: null, heading: 'h1', held: false, idPrefix: 'new' })
const emit = defineEmits<{ created: [definition: DefinitionDetail] }>()
defineSlots<{ cancel(): unknown; notice(): unknown; model(): unknown }>()

const editor = createDefinitionEditor({
  create: (request) => $fetch(`/api/workspaces/${props.workspaceId}/definitions`, { method: 'POST', body: request }),
  workspaceName: () => props.workspaceName,
  existingNames: () => props.existingNames,
  context: () => props.catalogue.context,
})
if (props.start) editor.setDraft(props.start)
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

async function save() {
  const made = await editor.submit()
  if (!made) {
    if (shown.value.length) nextTick(() => document.getElementById(`${props.idPrefix}-save-problems`)?.focus())
    return
  }
  emit('created', made)
}
defineExpose({ editor, part })
const tab = 'inline-flex h-10 flex-1 items-center justify-center rounded-full px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 sm:flex-none'
</script>

<template>
  <form novalidate data-new-definition-form @submit.prevent="save">
    <!-- What's being made: always in view -->
    <header class="flex flex-wrap items-center gap-x-4 gap-y-4" data-studio-header>
      <div class="flex min-w-0 flex-1 basis-72 items-center gap-3">
        <DefinitionTile :appearance="appearance" size="lg" />
        <div class="min-w-0">
          <component :is="heading" :id="`${idPrefix}-definition`" class="truncate page-title">{{ name.trim() || 'New Definition' }}</component>
          <p class="text-sm text-slate-500">Version 1 · {{ propertyCount(properties) }}</p>
        </div>
      </div>
      <div ref="tabs" class="flex w-full rounded-full bg-slate-100 p-1 sm:w-auto" role="tablist" aria-label="New Definition" @keydown="onTabKey">
        <button
          v-for="p in PARTS"
          :id="`${idPrefix}-part-${p.key}`"
          :key="p.key"
          type="button"
          role="tab"
          :aria-selected="part === p.key"
          :aria-controls="`${idPrefix}-panel-${p.key}`"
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
      <div v-show="part === 'general'" :id="`${idPrefix}-panel-general`" role="tabpanel" :aria-labelledby="`${idPrefix}-part-general`" class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div class="min-w-0">
          <label :for="`${idPrefix}-definition-name`" class="block text-sm font-medium text-slate-700">Name</label>
          <input
            :id="`${idPrefix}-definition-name`"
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
          <label :for="`${idPrefix}-definition-description`" class="mt-5 flex items-baseline justify-between text-sm font-medium text-slate-700">
            <span>Description <span class="font-normal text-slate-400">Optional</span></span>
            <span class="text-xs font-normal text-slate-400" aria-hidden="true">{{ [...description].length }}/280</span>
          </label>
          <textarea :id="`${idPrefix}-definition-description`" :value="description" rows="3" maxlength="280" class="field resize-none" placeholder="What it describes, in a sentence" data-definition-description @input="editor.setDescription(($event.target as HTMLTextAreaElement).value)" />
        </div>
        <AppearancePicker :model-value="appearance" :id-prefix="idPrefix" @update:model-value="editor.setAppearance($event)" />
      </div>

      <!-- Model: its first version's properties -->
      <div v-show="part === 'model'" :id="`${idPrefix}-panel-model`" role="tabpanel" :aria-labelledby="`${idPrefix}-part-model`">
        <slot name="model" />
        <ModelBuilder :draft="draft" :id-prefix="`${idPrefix}-definition`" :catalogue="catalogue" :workspace-id="workspaceId" @update:draft="editor.setDraft($event)" />
      </div>

      <!-- Preview: optional, never needed to create anything -->
      <div v-if="previewed" v-show="part === 'preview'" :id="`${idPrefix}-panel-preview`" role="tabpanel" :aria-labelledby="`${idPrefix}-part-preview`">
        <LivePreview :fields="draft.fields" subject="Version 1" :name="name.trim()" :appearance="appearance" :id-prefix="`${idPrefix}-preview`" :catalogue="catalogue" />
      </div>

      <div class="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
        <div v-if="shown.length" :id="`${idPrefix}-save-problems`" tabindex="-1" class="w-full rounded-2xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" role="alert" data-save-problems>
          <p class="font-medium">Before it can be created</p>
          <ul class="mt-1 list-disc pl-5">
            <li v-for="p in shownWithPlace" :key="p.text">
              {{ p.text }}
              <button v-if="p.part && p.part !== part" type="button" class="link ml-1 text-xs" :data-go-to="p.part" @click="part = p.part">Go to {{ LABELS[p.part] }}</button>
            </li>
          </ul>
        </div>
        <slot name="notice" />
        <p v-if="held && saving" class="mr-auto text-sm text-slate-500" role="status" data-still-saving>Still saving. You can leave once Orbit has answered.</p>
        <slot name="cancel" />
        <button type="submit" class="btn-primary" :disabled="saving || !!saved" data-save-definition :aria-busy="saving">
          <Spinner v-if="saving" />
          {{ saving ? 'Creating…' : 'Create Definition' }}
        </button>
      </div>
    </div>
  </form>
</template>
