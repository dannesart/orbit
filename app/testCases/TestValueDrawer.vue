<!--
  What a Test case gives its Workflow, edited in a drawer beside the page (as the Designer's sample is
  edited beside the canvas): its exact Definition version, and the Value as Fields or JSON, with room for
  nested objects. A sheet on phones.
  It edits the Test case editor's own unsaved Value (testCaseEditor.ts): nothing here is kept apart, so
  closing and opening it again finds everything as it was, unfinished JSON included. Done and Close only
  close: nothing is saved until Save Test case. Deliberately wrong Values can be written here, as ever;
  how Orbit would meet the Value now is said live at the foot, the same guidance as beside the editor.
-->
<script setup lang="ts">
import type { Rejection } from '#shared/features/acceptance'
import type { DefinitionRef } from '#shared/features/definitions'
import { type AuthoredObject, type AuthoredValue, valueOf } from '#shared/features/exampleData'
import { canonicalJson } from '#shared/features/exactJson'
import { TEST_DATA_NOTE, rejectionWords } from '#shared/features/testCases'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import DefinitionPicker from '~/workflows/DefinitionPicker.vue'
import { clearPlace, exampleFields, setAuthored } from '~/workflows/exampleEditor'
import ExampleValues from '~/workflows/ExampleValues.vue'
import { type TestCaseEditor, fieldsView, withFields } from './testCaseEditor'

const props = defineProps<{
  open: boolean
  editor: TestCaseEditor
  catalogue: Catalogue | null
  /** This workspace's Definitions couldn't be loaded: only JSON edits the Value. */
  catalogueFailed: boolean
  /** The Workflow's Input as saved: what it expects now, and its sample (copied only when asked). */
  input: { definition?: DefinitionRef | null; sample?: AuthoredObject } | null
  editable: boolean
  guidance: { accepted: true } | { accepted: false; rejection: Rejection } | null
  /** In place of the note on test data: what to check first (a suggestion's Values, never claimed illustrative). */
  note?: string
}>()
const emit = defineEmits<{ close: []; retryCatalogue: [] }>()
const { definition, value, mode, jsonText, jsonRead, current, valueProblems } = props.editor

// --- Open and closed: a modal <dialog>, so the page waits behind it; Escape and the backdrop close it ---
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
watch(() => props.open, (now) => {
  if (now && !dialog.value?.open) dialog.value?.showModal()
  if (!now && dialog.value?.open) dialog.value.close()
}, { flush: 'post' })
onMounted(() => { if (props.open) dialog.value?.showModal() })
let pressedBackdrop = false
const onPointerDown = (event: PointerEvent) => { pressedBackdrop = event.target === dialog.value }
const onClick = (event: MouseEvent) => { if (pressedBackdrop && event.target === dialog.value) emit('close') }

// --- Its exact Definition version, laid out ---
const version = computed(() => (definition.value && props.catalogue ? props.catalogue.resolve(definition.value) : null))
const label = (ref: DefinitionRef) => props.catalogue?.label(ref) ?? `v${ref.version}`
const layout = computed(() => (version.value && props.catalogue ? exampleFields(version.value.fields, props.catalogue.resolve) : []))
const view = computed(() => fieldsView(value.value, layout.value))
/** The Workflow's Input expects another version now: this Test case keeps its own, as written. */
const otherThanInput = computed(() => !!definition.value && !!props.input?.definition
  && (props.input.definition.id !== definition.value.id || props.input.definition.version !== definition.value.version))
const choosing = ref(false)
function chooseDefinition(ref: DefinitionRef) {
  choosing.value = false
  props.editor.setDefinition(ref)
}

// --- Fields or JSON: one Value ---
function setField(path: readonly string[], authored: AuthoredValue | undefined) {
  const v = view.value
  if (!v.ok) return
  const next = authored === undefined ? clearPlace(layout.value, v.authored, path) : setAuthored(v.authored, path, authored)
  props.editor.setValue(withFields(value.value as Record<string, unknown>, layout.value, next, v.locked))
}
const jsonKind = computed(() => (jsonRead.value && !jsonRead.value.ok ? jsonRead.value.kind : null))
const jsonProblems = computed(() => (jsonRead.value && !jsonRead.value.ok ? jsonRead.value.problems : []))
const JSON_HEADLINE = { not_json: 'This isn’t JSON yet', not_exact: 'Orbit would read this JSON differently from what it says', too_large: 'This is more than Orbit keeps for one Value' } as const
const fieldsRefused = ref(false)
function toFields() { fieldsRefused.value = !props.editor.showFields() }
function toJson() { fieldsRefused.value = false; props.editor.showJson() }

// --- Its sample, copied only when asked (replacing what it's given, after asking if anything would be lost) ---
const sampleFits = computed(() => !!props.input?.sample && !!props.input.definition && !!definition.value
  && props.input.definition.id === definition.value.id && props.input.definition.version === definition.value.version)
const confirmingSample = ref(false)
function askSample() {
  if (canonicalJson(value.value) === '{}' && current.value.readable) return copySample()
  confirmingSample.value = true
}
function copySample() {
  confirmingSample.value = false
  if (!version.value || !props.catalogue || !props.input?.sample) return
  props.editor.setValue(valueOf(version.value.fields, props.input.sample, props.catalogue.resolve))
}

// --- How Orbit would meet it now, briefly: the side panel says it in full ---
const REASONS_SHOWN = 3
const reasons = computed(() => (props.guidance && !props.guidance.accepted ? rejectionWords(props.guidance.rejection) : []))
const tab = 'inline-flex h-8 items-center justify-center rounded-full px-3 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="test-value-title"
    class="surface-drawer"
    data-test-value-drawer
    @close="emit('close')"
    @pointerdown="onPointerDown"
    @click="onClick"
  >
    <div class="flex items-start gap-3 border-b border-slate-100 px-5 pt-4 pb-3 sm:px-6">
      <div class="min-w-0 flex-1">
        <h2 id="test-value-title" class="text-base font-semibold text-slate-900">What are we giving it?</h2>
        <p class="mt-0.5 text-xs text-slate-500" data-test-data-note>{{ note ?? TEST_DATA_NOTE }}</p>
      </div>
      <button type="button" class="btn-icon btn-sm shrink-0" aria-label="Close" title="Close" data-test-value-close @click="emit('close')">
        <span aria-hidden="true" class="text-lg leading-none">×</span>
      </button>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
      <!-- Its exact Definition version -->
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-700" data-test-case-definition>
        <template v-if="definition">
          <DefinitionTile :appearance="catalogue?.find(definition.id)?.appearance ?? null" size="xs" />
          <span class="font-medium">{{ label(definition) }}</span>
        </template>
        <span v-else class="text-slate-500">No Definition chosen yet.</span>
        <button v-if="editable && catalogue && !choosing" type="button" class="link text-sm" data-test-case-choose-definition @click="choosing = true">
          {{ definition ? 'Change' : 'Choose a Definition' }}
        </button>
      </div>
      <DefinitionPicker v-if="choosing && catalogue" class="mt-3" :catalogue="catalogue" :current="definition" id-prefix="test-case-definition" @choose="chooseDefinition" @cancel="choosing = false" />
      <p v-if="otherThanInput" class="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900" data-test-case-other-input>
        Written for {{ label(definition!) }}, while the Workflow now starts with {{ label(input!.definition!) }}. It stays as written unless you change it.
        <button v-if="editable" type="button" class="link" data-test-case-use-input @click="editor.setDefinition(input!.definition!)">Write it for {{ label(input!.definition!) }}</button>
      </p>
      <p v-if="catalogueFailed" class="mt-3 text-sm text-amber-700" role="alert">
        This workspace’s Definitions couldn’t be loaded, so its Value can only be edited as JSON. <button type="button" class="link" @click="emit('retryCatalogue')">Try again</button>
      </p>

      <!-- Fields or JSON: one Value -->
      <div class="mt-5 flex flex-wrap items-center gap-3">
        <div class="flex rounded-full bg-slate-100 p-1" role="group" aria-label="Edit the Value as">
          <button type="button" :class="[tab, mode === 'fields' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']" :aria-pressed="mode === 'fields'" data-mode="fields" @click="toFields">Fields</button>
          <button type="button" :class="[tab, mode === 'json' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']" :aria-pressed="mode === 'json'" data-mode="json" @click="toJson">JSON</button>
        </div>
        <button v-if="sampleFits && editable" type="button" class="link ml-auto text-sm" data-test-case-copy-sample @click="askSample">Start from its sample</button>
      </div>
      <p v-if="fieldsRefused" class="mt-2 text-sm text-amber-800" role="status" data-fields-refused>Fields open once the JSON is a Value Orbit can keep exactly. Nothing was changed.</p>

      <div v-if="mode === 'fields'" class="mt-3" data-value-fields>
        <p v-if="!definition || !catalogue" class="text-sm text-slate-500">{{ !definition ? 'Choose a Definition to lay the Value out.' : 'Loading this workspace’s Definitions…' }}</p>
        <p v-else-if="!view.ok" class="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600" data-fields-unavailable>{{ view.why }}</p>
        <template v-else>
          <ExampleValues :fields="layout" :values="view.authored" :by-path="{}" :editable="editable" :catalogue="catalogue" id-prefix="test-case" :set="setField" :locked="view.locked" flat />
          <div v-if="view.extra.length" class="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600" data-fields-extra>
            <p class="font-medium text-slate-700">Also in this Value, not in {{ label(definition) }} (only JSON shows them):</p>
            <ul class="mt-1 list-disc pl-5"><li v-for="x in view.extra" :key="x.path.join('/')"><span class="font-mono">{{ x.path.join(' › ') }}</span>: {{ x.kind }}</li></ul>
          </div>
        </template>
      </div>
      <div v-else class="mt-3" data-value-json>
        <textarea
          :value="jsonText"
          spellcheck="false"
          rows="12"
          class="field resize-none font-mono text-sm [field-sizing:content]"
          :readonly="!editable"
          aria-label="The Value, as JSON"
          data-value-json-text
          @input="editor.editJson(($event.target as HTMLTextAreaElement).value)"
        />
        <div v-if="jsonKind" class="mt-2 rounded-xl px-3 py-2 text-sm" :class="jsonKind === 'not_json' ? 'bg-slate-50 text-slate-700' : 'bg-amber-50 text-amber-900'" role="status" :data-json-state="jsonKind">
          <p class="font-medium">{{ JSON_HEADLINE[jsonKind] }}</p>
          <ul class="mt-1 list-disc pl-5 text-xs">
            <li v-for="p in jsonProblems" :key="p.message">
              {{ p.message }}<template v-if="p.line"> (line {{ p.line }}, column {{ p.column }})</template>
            </li>
          </ul>
          <p class="mt-1 text-xs">It’s kept as you typed it, and can’t be saved until it’s a Value.</p>
        </div>
        <p v-else class="mt-2 text-xs text-slate-500" data-json-state="ok">Orbit keeps this exactly. Spacing and the order of properties aren’t part of the Value.</p>
      </div>
      <p v-if="current.readable && valueProblems.length" class="mt-2 text-sm text-amber-800" role="status">{{ valueProblems[0] }}</p>
    </div>

    <!-- At its foot: how Orbit would meet it now, live; and the way back. Nothing here saves. -->
    <div class="flex flex-wrap items-start gap-x-4 gap-y-3 border-t border-slate-100 px-5 py-4 sm:px-6" data-test-value-foot>
      <div class="min-w-0 flex-1 basis-64 text-sm" aria-live="polite" data-test-value-guidance>
        <p v-if="!guidance" class="text-slate-500">{{ !definition ? 'Choose a Definition, and Orbit says how it would meet the Value.' : !current.readable ? 'Once the JSON is a Value, Orbit says how it would meet it.' : 'Loading this workspace’s Definitions…' }}</p>
        <p v-else-if="guidance.accepted" class="font-medium text-emerald-700">Orbit would accept it.</p>
        <template v-else>
          <p class="font-medium text-amber-800">Orbit would refuse it{{ reasons.length > 1 ? `, for ${reasons.length} reasons` : '' }}:</p>
          <ul class="mt-1 list-disc pl-5 text-slate-700">
            <li v-for="r in reasons.slice(0, REASONS_SHOWN)" :key="r" class="[overflow-wrap:anywhere]">{{ r }}</li>
          </ul>
          <p v-if="reasons.length > REASONS_SHOWN" class="mt-1 text-xs text-slate-500">And {{ reasons.length - REASONS_SHOWN }} more, beside the Test case.</p>
        </template>
      </div>
      <button type="button" class="btn-primary ml-auto" data-test-value-done @click="emit('close')">Done</button>
    </div>

    <DiscardDialog
      :open="confirmingSample"
      title="Start from its sample?"
      text="What it’s given now is replaced by the Workflow’s sample. Nothing is saved until you save."
      confirm="Use the sample"
      @stay="confirmingSample = false"
      @discard="copySample"
    />
  </dialog>
</template>
