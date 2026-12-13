<!--
  Mapping Studio's workbench: one Transform step's Mapping, with room to work.

    Header   the way back; what's applied (said apart from the draft, always); how the draft stands;
             Undo and Redo; the applied versions; Save draft and Apply. Below it, what the Mapping
             reads and what it builds (ContractChooser), what arrives at the step, and the draft's
             state in a word, with its problems on demand, each with the way to it.
    Reads    the input contract (ReadsTree): what the selected place uses is highlighted, and while a
             value is being chosen, a value can be used straight from here.
    Builds   the output contract (BuildsTree), with how each place is made, and what's set aside.
    Inspect  the selected place (PlaceInspector), or the applied versions (VersionsPanel).

  Wide screens show all three side by side; narrower ones switch between Builds and Reads, with the
  inspector as a sheet. Every state is the shared assessment's (mappingEditor.ts); every change is one
  Undo step; nothing is saved until Save draft or Apply, and unsaved work is protected like any other
  (leaving, reloading, closing the tab, signing out, and closing the Studio all ask first).
-->
<script setup lang="ts">
import type { DefinitionRef, PropertyPath } from '#shared/features/definitions'
import { mappingImplementationFor } from '#shared/features/featureImplementations'
import { type MappingDraft, sameMappingDraft } from '#shared/features/mappingDrafts'
import type { MappingVersionView, MappingView, TransformConfigurationView } from '~~/server/utils/mappings'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import StepIcon from '~/workflows/StepIcon.vue'
import BuildsTree from './BuildsTree.vue'
import { type PickTarget, STUDIO, type StudioContext } from './context'
import ContractChooser from './ContractChooser.vue'
import { createMappingEditor } from './mappingEditor'
import { PLACE_MARK } from './marks'
import PlaceInspector from './PlaceInspector.vue'
import ReadsTree from './ReadsTree.vue'
import { setPlace } from './scope'
import { countsOf, draftWords } from './standing'
import { describeSource } from './summary'
import { asideReason, discardAside, restore, setAside, switchContracts } from './switching'
import { ancestorsOf, extrasOf, findInTree, findNode, inputTree, madeCount, outputTree, pathKey, readsOf, revealFor, samePath } from './trees'
import VersionsPanel from './VersionsPanel.vue'

const props = defineProps<{ view: TransformConfigurationView; catalogue: Catalogue; stepTitle: string; url: string; incoming: DefinitionRef | null }>()
const emit = defineEmits<{ close: []; changed: [] }>()

const implementation = mappingImplementationFor(props.view.feature)!
const operations = implementation.operations
const { resolve, label } = props.catalogue
const editor = createMappingEditor({
  saved: props.view,
  implementation,
  resolve,
  label,
  incoming: props.incoming,
  save: (request) => $fetch(`${props.url}/draft` as string, { method: 'PUT', body: request }),
  apply: (request) => $fetch(`${props.url}/apply` as string, { method: 'POST', body: request }),
})
const { saved, draft, assessment, saving, applying, busy, stale, notice, problems: refusals, dirty, unsaved, mayEdit, canSave, canApply, canUndo, canRedo } = editor
watch(() => saved.value, () => emit('changed'))

const input = computed(() => (draft.value.input ? resolve(draft.value.input) : null))
const output = computed(() => (draft.value.output ? resolve(draft.value.output) : null))
const located = computed(() => assessment.value.problems.filter((p) => p.at))
const pathWords = (p: PropertyPath) => p.join(' › ')

// --- Changing the draft: every change is one Undo step ---
const change = (next: MappingDraft, coalesce?: string) => editor.edit(next, coalesce)
const targets = shallowRef<readonly PickTarget[]>([])
const selected = ref<PropertyPath | null>(null)
const context: StudioContext = {
  operations, resolve, label, input, output,
  editable: mayEdit,
  problems: located,
  set: (path, next, typing) => change({ ...draft.value, properties: setPlace(draft.value.properties, path, next) }, typing ? `type:${pathKey(path)}` : undefined),
  select: (path) => select(path),
  targets,
}
provide(STUDIO, context)
const target = computed(() => (mayEdit.value ? targets.value.at(-1) ?? null : null))

// --- The trees ---
const inputs = computed(() => (input.value ? inputTree(input.value, resolve) : []))
const outputs = computed(() => (output.value ? outputTree(output.value, draft.value.properties, assessment.value.problems, { resolve, operations, pathWords }) : []))
const counts = computed(() => madeCount(outputs.value))
const extras = computed(() => (output.value ? extrasOf(output.value, draft.value.properties) : []))
const readsQuery = ref('')
const buildsQuery = ref('')
const shownInputs = computed(() => findInTree(inputs.value, readsQuery.value))
const shownOutputs = computed(() => findInTree(outputs.value, buildsQuery.value))
const large = (n: number) => n > 12
/** Built objects shown open in Builds (presentation only): the top-level ones to start with. */
const expanded = ref<ReadonlySet<string>>(new Set(outputs.value.filter((n) => n.children.length).map((n) => pathKey(n.path))))
/** An object built just now opens, so its properties are there to make; folding it is still the person's. */
let built = new Set<string>(expanded.value)
watch(outputs, (nodes) => {
  const now = new Set<string>()
  const walk = (list: readonly (typeof nodes)[number][]) => list.forEach((n) => { if (n.children.length) { now.add(pathKey(n.path)); walk(n.children) } })
  walk(nodes)
  const fresh = [...now].filter((k) => !built.has(k))
  built = now
  if (fresh.length) expanded.value = new Set([...expanded.value, ...fresh])
})
function fold(key: string) {
  const next = new Set(expanded.value)
  if (!next.delete(key)) next.add(key)
  expanded.value = next
}

// --- The selected place ---
const node = computed(() => (selected.value ? findNode(outputs.value, selected.value) : null))
const inspectorOpen = computed(() => !!node.value && !!output.value)
function select(path: PropertyPath) {
  versionsOpen.value = false
  selected.value = path
  const missing = ancestorsOf(path).filter((k) => !expanded.value.has(k))
  if (missing.length) expanded.value = new Set([...expanded.value, ...missing])
  nextTick(() => {
    document.querySelector<HTMLElement>('[data-place-body]')?.scrollTo({ top: 0 })
    document.querySelector<HTMLElement>(`[data-builds-row="${CSS.escape(path.join(' › '))}"]`)?.scrollIntoView({ block: 'nearest' })
  })
}
function open(path: PropertyPath) {
  if (samePath(selected.value, path)) return closeInspector()
  select(path)
}
function closeInspector() {
  const at = selected.value
  selected.value = null
  if (at) nextTick(() => document.querySelector<HTMLElement>(`[data-builds-row="${CSS.escape(at.join(' › '))}"]`)?.focus())
}
// A place that's no longer part of the output gives way to the nearest object around it that is.
watch(outputs, (nodes) => {
  const at = selected.value
  if (!at || findNode(nodes, at)) return
  let up = at.slice(0, -1)
  while (up.length && !findNode(nodes, up)) up = up.slice(0, -1)
  selected.value = up.length ? up : null
})
/** What the selected place uses in the input: highlighted, and the objects holding it opened. */
const reading = computed(() => readsOf(node.value?.source))
const highlight = computed(() => new Set(reading.value.map(pathKey)))
const reveal = computed(() => revealFor(reading.value))
// Opening with something to do: the first property that needs a value, ready to be made.
function startWithFirstNeeded() {
  const first = outputs.value.find((n) => n.state === 'needed')
  if (first && !selected.value && mayEdit.value && window.matchMedia('(min-width: 64rem)').matches) select(first.path)
}
onMounted(startWithFirstNeeded)
// The same once what it builds is first chosen.
watch(() => draft.value.output, (now, before) => { if (now && !before) nextTick(startWithFirstNeeded) })

// --- Narrow screens: Builds or Reads, and the inspector as a sheet ---
const pane = ref<'builds' | 'reads'>('builds')

// --- Contracts: never changed silently ---
const switchContext = { operations, resolve, label }
const previewSwitch = (next: { input: DefinitionRef | null; output: DefinitionRef | null }) => {
  const s = switchContracts(draft.value, next, switchContext)
  return { setAside: s.setAside, restored: s.restored }
}
function useContracts(next: { input: DefinitionRef | null; output: DefinitionRef | null }) {
  change(switchContracts(draft.value, next, switchContext).draft)
}
const chooseInput = (ref: DefinitionRef) => useContracts({ input: ref, output: draft.value.output })
const chooseOutput = (ref: DefinitionRef) => useContracts({ input: draft.value.input, output: ref })
/** What arrives at the step, when it differs from what the draft reads: offered, never used silently. */
const arriving = computed(() => (props.incoming && !(draft.value.input && draft.value.input.id === props.incoming.id && draft.value.input.version === props.incoming.version) ? props.incoming : null))
const arrivingMoves = computed(() => (arriving.value ? previewSwitch({ input: arriving.value, output: draft.value.output }) : null))
const confirmingArriving = ref(false)
function useArriving() {
  if (!arriving.value) return
  if (arrivingMoves.value?.setAside.length && !confirmingArriving.value) return (confirmingArriving.value = true)
  confirmingArriving.value = false
  chooseInput(arriving.value)
}

// --- Set aside ---
const asideOpen = ref(true)
const asideRows = computed(() => draft.value.aside.map((p, i) => ({ p, i, ...asideReason(p, draft.value, switchContext) })))
const restoreAside = (i: number) => change(restore(draft.value, i))
const removeAside = (i: number) => change(discardAside(draft.value, i))
const setAsideExtra = (name: string) => {
  const i = draft.value.properties.findIndex((p) => p.name === name)
  if (i >= 0) change(setAside(draft.value, i))
}

// --- Versions ---
const versionsOpen = ref(false)
const lastUsed = ref<number | null>(null)
function useVersion(m: MappingView, v: MappingVersionView) {
  const next: MappingDraft = { input: m.input, output: m.output, properties: JSON.parse(JSON.stringify(v.properties)), aside: draft.value.aside }
  if (!sameMappingDraft(next, draft.value)) change(next)
  lastUsed.value = v.version
  versionsOpen.value = false
  clearTimeout(lastUsedTimer)
  lastUsedTimer = setTimeout(() => (lastUsed.value = null), 8000)
}
let lastUsedTimer: ReturnType<typeof setTimeout> | undefined

// --- How it stands ---
const appliedMapping = computed(() => saved.value.applied)
const state = computed(() => draftWords(assessment.value.state, countsOf(assessment.value)))
const standing = computed(() => {
  if (!mayEdit.value) return 'View only'
  if (saving.value) return 'Saving…'
  if (applying.value) return 'Applying…'
  if (unsaved.value) return 'Unsaved changes'
  if (dirty.value) return 'Not saved yet'
  return saved.value.draft ? `Draft saved, revision ${saved.value.draft.revision}` : 'Nothing saved yet'
})
const detailsOpen = ref(false)
const detailsRoot = useTemplateRef<HTMLElement>('detailsRoot')
function go(at: PropertyPath | null) {
  detailsOpen.value = false
  if (at) {
    pane.value = 'builds'
    select(at)
  }
}
function onClickOutside(event: MouseEvent) {
  if (detailsOpen.value && detailsRoot.value && !event.composedPath().includes(detailsRoot.value)) detailsOpen.value = false
}

// --- Saving, applying, and someone else saving meanwhile ---
async function save() { await editor.save() }
async function apply() { await editor.apply() }
const confirmingLatest = ref(false)
const loadingLatest = ref(false)
const latestFailed = ref(false)
async function loadLatest() {
  confirmingLatest.value = false
  loadingLatest.value = true
  latestFailed.value = false
  try {
    editor.reset(await $fetch<TransformConfigurationView>(props.url as string))
  } catch {
    latestFailed.value = true
  } finally {
    loadingLatest.value = false
  }
}

// --- Leaving: unsaved work asks first, wherever it's left for ---
const guard = createLeaveGuard(() => ({ dirty: mayEdit.value && unsaved.value, saving: busy.value, saved: false }))
const { asking, held } = guard
onBeforeRouteUpdate((to) => (to.query.mapping === props.view.stepId ? true : guard.beforeLeave()))
onBeforeRouteLeave(guard.beforeLeave)
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
watch(busy, (now) => { if (!now) held.value = false })
watch(unsaved, (now) => { if (now) guard.rearm() })

// --- Keys: Undo and Redo outside text boxes (theirs is their own); save anywhere ---
function onKey(event: KeyboardEvent) {
  const mod = event.ctrlKey || event.metaKey
  if (!mod || !mayEdit.value) return
  const key = event.key.toLowerCase()
  if (key === 's') {
    event.preventDefault()
    if (canSave.value) save()
    return
  }
  const typing = (event.target as HTMLElement | null)?.closest('input, textarea, select, [contenteditable="true"]')
  if (typing) return
  if (key === 'z' && !event.shiftKey) { event.preventDefault(); editor.undo() }
  else if ((key === 'z' && event.shiftKey) || key === 'y') { event.preventDefault(); editor.redo() }
}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  window.addEventListener('keydown', onKey)
  document.addEventListener('click', onClickOutside)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('keydown', onKey)
  document.removeEventListener('click', onClickOutside)
  stopAskingAtSignOut()
})

const panel = 'flex min-h-0 min-w-0 flex-col overflow-hidden rounded-3xl bg-white ring-1 ring-slate-200/80'
const toneChip = { quiet: 'bg-amber-50 text-amber-800 ring-amber-200', problem: 'bg-red-50 text-red-800 ring-red-200', ready: 'bg-emerald-50 text-emerald-800 ring-emerald-200' } as const
</script>

<template>
  <!-- The header: the way back, what's applied, how the draft stands, and what to do with it -->
  <header class="relative z-30 border-b border-slate-200/80 bg-white">
    <div class="flex flex-wrap items-center gap-1.5 px-3 pt-2.5 sm:flex-nowrap sm:gap-2 sm:px-4">
      <button type="button" class="btn-icon btn-compact shrink-0 rounded-full" aria-label="Back to the Designer" title="Back to the Designer" data-studio-back @click="emit('close')">
        <WorkspaceNavIcon name="back" class="size-5" />
      </button>
      <span class="mx-0.5 hidden h-6 w-px shrink-0 bg-slate-900/10 sm:block" aria-hidden="true" />
      <!-- Phones: the title and how it stands get a line of their own, below the actions -->
      <div class="min-w-0 flex-1 max-sm:order-last max-sm:basis-full max-sm:px-1">
        <h1 class="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-900">
          <StepIcon name="transform" class="size-4 shrink-0 text-slate-500" />
          <span class="truncate">Mapping <span class="font-normal text-slate-400">·</span> {{ stepTitle }}</span>
        </h1>
        <p class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" aria-live="polite">
          <span v-if="appliedMapping" class="inline-flex items-center gap-1 font-medium text-emerald-700" :title="`${label(appliedMapping.input)} → ${label(appliedMapping.output)}`" data-studio-applied>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="size-3.5" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" /></svg>
            In use: Mapping v{{ appliedMapping.version }}
          </span>
          <span v-else class="text-slate-500" data-studio-applied="none">Nothing applied yet</span>
          <span class="text-slate-300" aria-hidden="true">·</span>
          <span :class="unsaved || (dirty && !saved.draft) ? 'font-medium text-amber-700' : 'text-slate-500'" data-studio-draft>{{ standing }}</span>
        </p>
      </div>
      <template v-if="mayEdit">
        <span class="flex-1 sm:hidden" aria-hidden="true" />
        <button type="button" class="btn-icon btn-compact rounded-full" :disabled="!canUndo" aria-label="Undo" title="Undo (Ctrl+Z)" data-studio-undo @click="editor.undo()">
          <StepIcon name="undo" class="size-4" />
        </button>
        <button type="button" class="btn-icon btn-compact rounded-full" :disabled="!canRedo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" data-studio-redo @click="editor.redo()">
          <StepIcon name="undo" class="size-4 -scale-x-100" />
        </button>
      </template>
      <button type="button" class="btn-icon btn-compact rounded-full" :class="{ 'bg-slate-100 text-slate-900': versionsOpen }" :aria-pressed="versionsOpen" aria-label="Applied versions" title="Applied versions" data-studio-versions @click="versionsOpen = !versionsOpen">
        <DefinitionsIcon name="list" class="size-4" />
      </button>
      <template v-if="mayEdit">
        <button type="button" class="btn-secondary btn-compact" :disabled="!canSave" :aria-busy="saving" data-studio-save @click="save">
          <Spinner v-if="saving" /><span class="sm:hidden">Save</span><span class="max-sm:hidden">Save draft</span>
        </button>
        <button type="button" class="btn-primary btn-compact" :disabled="!canApply" :aria-busy="applying" :title="canApply ? (dirty ? 'Save the draft, then apply it' : 'Apply the saved draft') : state.words" data-studio-apply @click="apply">
          <Spinner v-if="applying || (saving && canApply)" />Apply
        </button>
      </template>
    </div>

    <!-- What it reads and builds, what arrives, and the draft's state in a word -->
    <div class="flex flex-wrap items-center gap-2 px-3 pt-2 pb-3 sm:px-4">
      <ContractChooser role="reads" :current="draft.input" :catalogue="catalogue" :editable="mayEdit" :preview="(r) => previewSwitch({ input: r, output: draft.output })" @choose="chooseInput" />
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="size-4 shrink-0 text-slate-400" aria-hidden="true"><path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" /></svg>
      <ContractChooser role="builds" :current="draft.output" :catalogue="catalogue" :editable="mayEdit" :preview="(r) => previewSwitch({ input: draft.input, output: r })" @choose="chooseOutput" />
      <p v-if="arriving && mayEdit" class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl bg-slate-100/80 px-3 py-1.5 text-xs text-slate-600" data-studio-arriving>
        <span>{{ label(arriving) }} arrives here</span>
        <template v-if="confirmingArriving">
          <span class="text-amber-800">Reading it sets aside {{ arrivingMoves!.setAside.join(', ') }}.</span>
          <button type="button" class="link text-xs" data-arriving-confirm @click="useArriving">Read it anyway</button>
          <button type="button" class="link text-xs text-slate-500" @click="confirmingArriving = false">Keep {{ draft.input ? label(draft.input) : 'as it is' }}</button>
        </template>
        <button v-else type="button" class="link text-xs" data-arriving-use @click="useArriving">Read it instead</button>
      </p>
      <div ref="detailsRoot" class="relative ml-auto">
        <button type="button" class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :class="toneChip[state.tone]" :aria-expanded="detailsOpen" :data-studio-state="assessment.state" @click="detailsOpen = !detailsOpen">
          {{ state.words }}
          <DefinitionsIcon v-if="assessment.problems.length" name="down" class="size-3" />
        </button>
        <div v-if="detailsOpen && assessment.problems.length" class="absolute top-full right-0 z-50 mt-2 max-h-[60dvh] w-[min(26rem,calc(100vw-1.5rem))] overflow-y-auto rounded-3xl border border-slate-200/80 bg-white p-4 shadow-float" role="dialog" aria-label="What’s left to do" data-studio-details @keydown.escape.stop="detailsOpen = false">
          <p class="text-xs font-medium text-slate-500">{{ assessment.state === 'incomplete' ? 'Still to do' : 'Before it can be applied' }}</p>
          <ul class="mt-2 flex flex-col gap-1.5">
            <li v-for="(p, i) in assessment.problems" :key="i" class="flex items-start gap-2 text-sm">
              <span class="mt-0.5 w-3 shrink-0 text-center text-xs font-semibold" :class="p.category === 'unfinished' ? 'text-amber-600' : 'text-red-600'" aria-hidden="true">{{ p.category === 'unfinished' ? '○' : '!' }}</span>
              <span class="min-w-0 flex-1">
                <span v-if="p.at" class="font-mono text-xs text-slate-500">{{ p.at.output.join(' › ') || 'The Mapping' }}</span>
                <span class="block text-slate-700">{{ p.words }}</span>
              </span>
              <button v-if="p.at && p.at.output.length" type="button" class="link shrink-0 text-xs" @click="go(p.at.output)">Go to</button>
            </li>
          </ul>
        </div>
      </div>
    </div>

    <!-- What just happened, and why something wasn't done -->
    <div v-if="notice || refusals.length || stale !== null || latestFailed || (held && busy) || lastUsed !== null" class="border-t border-slate-100 px-3 py-2 text-sm sm:px-4" role="status" aria-live="polite" data-studio-message>
      <p v-if="notice?.kind === 'saved'" class="text-slate-600">Draft saved, revision {{ notice.revision }}.</p>
      <p v-else-if="notice?.kind === 'applied'" class="font-medium text-emerald-700" data-studio-applied-notice>{{ notice.changed ? `Applied: Mapping v${notice.version} is in use.` : `Nothing new to apply: Mapping v${notice.version} is in use.` }}</p>
      <p v-else-if="notice?.kind === 'saved_not_applied'" class="font-medium text-amber-800" data-studio-not-applied>Your draft is saved (revision {{ notice.revision }}), but it wasn’t applied.<template v-if="appliedMapping"> Mapping v{{ appliedMapping.version }} is still in use.</template></p>
      <ul v-if="refusals.length" class="mt-0.5 flex flex-col gap-0.5 text-red-700" data-studio-refusal><li v-for="r in refusals" :key="r">{{ r }}</li></ul>
      <p v-if="latestFailed" class="text-red-700">The latest draft couldn’t be loaded. Your changes are still here.</p>
      <p v-if="held && busy" class="text-slate-600">Still saving. You can leave once Orbit has answered.</p>
      <p v-if="lastUsed !== null" class="text-slate-600">Mapping v{{ lastUsed }} is in the draft now. Undo takes it back; Apply would use it.</p>
      <button v-if="stale !== null" type="button" class="link mt-1 text-sm" :disabled="loadingLatest" data-studio-load-latest @click="unsaved ? (confirmingLatest = true) : loadLatest()">
        {{ loadingLatest ? 'Loading…' : `Load the latest (revision ${stale})` }}
      </button>
    </div>
  </header>

  <!-- Narrow screens: one tree at a time -->
  <div class="flex gap-1 px-3 pt-3 lg:hidden" role="tablist" aria-label="Which side">
    <button v-for="p in (['builds', 'reads'] as const)" :key="p" type="button" role="tab" :aria-selected="pane === p" class="flex-1 rounded-full px-4 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :class="pane === p ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200' : 'text-slate-600'" :data-studio-pane="p" @click="pane = p">
      {{ p === 'builds' ? 'Builds' : 'Reads' }}
    </button>
  </div>

  <div class="grid min-h-0 flex-1 gap-3 p-3 sm:p-4 lg:grid-cols-[minmax(14rem,1fr)_minmax(17rem,1.15fr)_minmax(21rem,26rem)] 2xl:grid-cols-[minmax(18rem,1fr)_minmax(22rem,1.2fr)_minmax(26rem,30rem)]" data-studio-body>
    <!-- Reads -->
    <section :class="[panel, pane === 'reads' ? '' : 'max-lg:hidden']" aria-labelledby="studio-reads" data-studio-reads>
      <div class="flex flex-wrap items-baseline gap-x-2 border-b border-slate-100 px-4 py-3">
        <h2 id="studio-reads" class="text-sm font-semibold text-slate-900">Reads</h2>
        <span class="min-w-0 truncate text-xs text-slate-500">{{ draft.input ? label(draft.input) : 'Nothing chosen yet' }}</span>
      </div>
      <p v-if="target && inputs.length" class="mx-3 mt-3 rounded-xl bg-accent-50 px-3 py-2 text-xs text-accent-800 ring-1 ring-accent-200" data-studio-target>Choosing a value for <span class="font-mono font-semibold">{{ target.what }}</span>: use one below.</p>
      <div class="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <input v-if="large(inputs.length)" v-model="readsQuery" type="search" class="field-sm mx-1 mb-2 w-[calc(100%-0.5rem)]" placeholder="Find in what it reads" aria-label="Find a property in what it reads" autocomplete="off" spellcheck="false">
        <ReadsTree :key="readsQuery ? 'found' : 'all'" :nodes="shownInputs" :label="label" :highlight="highlight" :reveal="reveal" :open-all="!!readsQuery" :target="target" />
        <p v-if="readsQuery && !shownInputs.length" class="px-2 text-sm text-slate-500">Nothing in the input by that name.</p>
        <p v-if="!draft.input" class="px-2 py-1 text-sm text-slate-500" data-reads-empty>Choose the Definition version it reads, above.</p>
        <p v-else-if="!input" class="px-2 py-1 text-sm text-red-700">{{ label(draft.input) }} can’t be found here.</p>
        <p v-else-if="!inputs.length" class="px-2 py-1 text-sm text-slate-500">It has no properties.</p>
      </div>
    </section>

    <!-- Builds -->
    <section :class="[panel, pane === 'builds' ? '' : 'max-lg:hidden']" aria-labelledby="studio-builds" data-studio-builds>
      <div class="flex flex-wrap items-baseline gap-x-2 border-b border-slate-100 px-4 py-3">
        <h2 id="studio-builds" class="text-sm font-semibold text-slate-900">Builds</h2>
        <span class="min-w-0 truncate text-xs text-slate-500">{{ draft.output ? label(draft.output) : 'Nothing chosen yet' }}</span>
        <span v-if="outputs.length" class="ml-auto shrink-0 text-xs text-slate-500" data-studio-count>{{ counts.made }} of {{ counts.required }} required made</span>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        <input v-if="large(outputs.length)" v-model="buildsQuery" type="search" class="field-sm mx-1 mb-2 w-[calc(100%-0.5rem)]" placeholder="Find in what it builds" aria-label="Find a property in what it builds" autocomplete="off" spellcheck="false">
        <BuildsTree :nodes="shownOutputs" :label="label" :selected="selected" :expanded="expanded" :open-all="!!buildsQuery" @open="open" @fold="fold" />
        <p v-if="buildsQuery && !shownOutputs.length" class="px-2 text-sm text-slate-500">Nothing in the output by that name.</p>
        <p v-if="!draft.output" class="px-2 py-1 text-sm text-slate-500" data-builds-empty>Choose the Definition version it builds, above. Then choose how each of its properties is made.</p>
        <p v-else-if="!output" class="px-2 py-1 text-sm text-red-700">{{ label(draft.output) }} can’t be found here.</p>

        <!-- Made, but not part of what it builds -->
        <div v-if="extras.length" class="mx-1 mt-3 rounded-2xl bg-amber-50/70 p-3 text-sm ring-1 ring-amber-200" data-studio-extras>
          <p class="font-medium text-slate-900">Not part of {{ label(draft.output!) }}</p>
          <ul class="mt-1.5 flex flex-col gap-1.5">
            <li v-for="x in extras" :key="x.name" class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span class="min-w-0 flex-1 text-xs text-amber-900"><span class="font-mono font-semibold">{{ x.name || 'Unnamed' }}</span> ← {{ describeSource(x.source, operations) }}</span>
              <template v-if="mayEdit">
                <button type="button" class="link text-xs" @click="setAsideExtra(x.name)">Set aside</button>
              </template>
            </li>
          </ul>
        </div>

        <!-- Set aside: kept exactly, never assessed or applied -->
        <div v-if="draft.aside.length" class="mx-1 mt-3 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200/80" data-studio-aside>
          <button type="button" class="flex w-full items-center gap-2 text-left text-sm font-medium text-slate-900" :aria-expanded="asideOpen" @click="asideOpen = !asideOpen">
            <DefinitionsIcon name="chevron" class="size-3 text-slate-400 transition-transform" :class="{ 'rotate-90': asideOpen }" />
            Set aside ({{ draft.aside.length }})
          </button>
          <template v-if="asideOpen">
            <p class="mt-1 text-xs text-slate-500">Kept exactly as they were, never checked or applied, until they’re restored.</p>
            <ul class="mt-2 flex flex-col gap-2">
              <li v-for="row in asideRows" :key="row.i" class="rounded-xl bg-white px-3 py-2 ring-1 ring-slate-200/80" :data-aside="row.p.name">
                <p class="text-xs text-slate-800 [overflow-wrap:anywhere]"><span class="font-mono font-semibold">{{ row.p.name || 'Unnamed' }}</span> ← {{ describeSource(row.p.source, operations) }}</p>
                <p class="mt-0.5 text-xs" :class="row.restorable ? 'text-emerald-700' : 'text-slate-500'">{{ row.words }}</p>
                <div v-if="mayEdit" class="mt-1 flex gap-3">
                  <button type="button" class="link text-xs" :disabled="!row.restorable" data-aside-restore @click="restoreAside(row.i)">Restore</button>
                  <button type="button" class="link text-xs text-slate-500" data-aside-remove @click="removeAside(row.i)">Remove</button>
                </div>
              </li>
            </ul>
          </template>
        </div>
      </div>
    </section>

    <!-- The selected place, or the applied versions: beside the trees; a sheet on narrow screens -->
    <section
      v-if="versionsOpen || inspectorOpen"
      :class="[panel, 'max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-50 max-lg:max-h-[85dvh] max-lg:rounded-b-none max-lg:shadow-overlay']"
      data-studio-side
    >
      <VersionsPanel v-if="versionsOpen" :mappings="saved.mappings" :applied="saved.applied" @use="useVersion" @close="versionsOpen = false" />
      <PlaceInspector v-else-if="node && output && selected" :path="selected" :node="node" :properties="draft.properties" :output="output" @close="closeInspector" />
    </section>
    <section v-else :class="[panel, 'items-center justify-center p-8 text-center max-lg:hidden']" data-studio-side="empty">
      <p class="text-sm font-medium text-slate-900">{{ output ? 'Choose a property in Builds' : 'Start with what it reads and builds' }}</p>
      <p class="mt-1 max-w-xs text-sm text-slate-500">{{ output ? 'Its editor opens here: where its value comes from, or how it’s built.' : 'Then each property of what it builds is made from what it reads, one at a time.' }}</p>
      <ul v-if="output" class="mt-4 grid gap-1 text-left text-xs text-slate-500">
        <li v-for="(m, k) in PLACE_MARK" :key="k" class="flex items-center gap-2"><span class="w-3 text-center font-semibold" :class="m.tone" aria-hidden="true">{{ m.mark }}</span>{{ m.words }}</li>
      </ul>
    </section>
  </div>

  <DiscardDialog
    :open="asking"
    title="Discard changes to this Mapping?"
    :text="saved.draft ? `Its draft stays as last saved (revision ${saved.draft.revision}). What’s applied doesn’t change.` : 'Nothing of it has been saved yet. What’s applied doesn’t change.'"
    confirm="Discard changes"
    @stay="guard.answer(false)"
    @discard="guard.answer(true)"
  />
  <DiscardDialog
    :open="confirmingLatest"
    title="Load the latest draft?"
    :text="`It replaces your unsaved changes here with revision ${stale}.`"
    confirm="Load the latest"
    @stay="confirmingLatest = false"
    @discard="loadLatest"
  />
</template>
