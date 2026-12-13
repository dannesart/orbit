<!--
  Mapping Studio's workbench: one Transform step's Mapping, as part of its Workflow.

    Header   the way back to the canvas, and where this is (the Workflow, then the step); what's
             applied, said apart from how the draft stands, always; Undo and Redo; the applied
             versions; the draft's state in a word, with what's left on demand; Save draft and Apply.
    Start    while nothing says what it builds: one question, "What are you building?" (BuildQuestion).
    Builds   once it does, what it's building is the main surface: the output and its properties
             (BuildsTree), each opening in place to how it's made (PlaceInspector, the existing
             editors), and anything set aside or extra.
    Source   beside it, supporting it: what it reads (SourcePanel), following what's being edited:
             the values that fit first, then all of the input, searchable. Or the applied versions
             (VersionsPanel). On narrow screens it opens over the output when asked for.

  Guidance never leads: the first property still to do is opened to start with, and "Next to do" is
  offered, but any property can be opened at any time, and nothing moves after a value is chosen
  (modifiers may come next). Every state is the shared assessment's (mappingEditor.ts); every change is one Undo
  step; nothing is saved until Save draft or Apply, and unsaved work is protected like any other
  (leaving, reloading, closing the tab, signing out, and closing the Studio all ask first).
-->
<script setup lang="ts">
import type { DefinitionRef, PropertyPath, Resolve } from '#shared/features/definitions'
import { resolveFeature } from '#shared/features/featureCatalogue'
import { mappingImplementationFor } from '#shared/features/featureImplementations'
import { type MappingDraft, sameMappingDraft } from '#shared/features/mappingDrafts'
import type { MappingVersionView, MappingView, TransformConfigurationView } from '~~/server/utils/mappings'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import StepIcon from '~/workflows/StepIcon.vue'
import BuildQuestion from './BuildQuestion.vue'
import CreateDefinition from './CreateDefinition.vue'
import BuildsTree from './BuildsTree.vue'
import { type PickTarget, STUDIO, type StudioContext } from './context'
import ContractChooser from './ContractChooser.vue'
import { createMappingEditor } from './mappingEditor'
import PlaceInspector from './PlaceInspector.vue'
import SourcePanel from './SourcePanel.vue'
import { setPlace } from './scope'
import { countsOf, draftWords } from './standing'
import { describeSource } from './summary'
import { asideReason, discardAside, restore, setAside, switchContracts } from './switching'
import { ancestorsOf, extrasOf, findInTree, findNode, inputTree, nextToDo, outputTree, pathKey, readsOf, revealFor, samePath } from './trees'
import VersionsPanel from './VersionsPanel.vue'

const props = defineProps<{
  view: TransformConfigurationView
  catalogue: Catalogue
  workflowTitle: string
  stepTitle: string
  url: string
  incoming: DefinitionRef | null
  /** The step what arrives comes from, by its title. */
  from: string | null
  workspaceId: string
  workspaceName: string
  /** Whether the person may create Definitions here (the owner and stewards). */
  mayCreateDefinitions: boolean
  /** Loads the workspace's Definitions again: the catalogue is the Designer's, and this follows it. */
  refreshCatalogue: () => Promise<unknown>
}>()
const emit = defineEmits<{ close: []; changed: [] }>()

const implementation = mappingImplementationFor(props.view.feature)!
const operations = implementation.operations
// Through the catalogue as it is now: one created here is known as soon as it's loaded again.
const resolve: Resolve = (ref) => props.catalogue.resolve(ref)
const label = (ref: DefinitionRef) => props.catalogue.label(ref)
const featureWords = (() => {
  const f = resolveFeature(props.view.feature)
  return f ? `${f.feature.name} v${f.version.version}` : 'This step'
})()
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
/** On narrow screens, what it reads is shown over the output when asked for (beside it, it's always there). */
const browsing = ref(false)
const context: StudioContext = {
  operations, resolve, label, input, output,
  feature: featureWords,
  editable: mayEdit,
  problems: located,
  set: (path, next, typing) => change({ ...draft.value, properties: setPlace(draft.value.properties, path, next) }, typing ? `type:${pathKey(path)}` : undefined),
  select: (path) => select(path),
  browse: () => { browsing.value = true },
  targets,
}
provide(STUDIO, context)
const target = computed(() => (mayEdit.value ? targets.value.at(-1) ?? null : null))

// --- What it builds, and what it reads ---
const inputs = computed(() => (input.value ? inputTree(input.value, resolve) : []))
const outputs = computed(() => (output.value ? outputTree(output.value, draft.value.properties, assessment.value.problems, { resolve, operations, pathWords }) : []))
const extras = computed(() => (output.value ? extrasOf(output.value, draft.value.properties) : []))
const buildsQuery = ref('')
const shownOutputs = computed(() => findInTree(outputs.value, buildsQuery.value))
/** Built objects shown open (presentation only): the top-level ones to start with. */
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

// --- The selected property ---
const node = computed(() => (selected.value ? findNode(outputs.value, selected.value) : null))
const next = computed(() => nextToDo(outputs.value, selected.value))
function select(path: PropertyPath) {
  versionsOpen.value = false
  selected.value = path
  const missing = ancestorsOf(path).filter((k) => !expanded.value.has(k))
  if (missing.length) expanded.value = new Set([...expanded.value, ...missing])
  nextTick(() => {
    document.querySelector<HTMLElement>(`[data-builds-row="${CSS.escape(path.join(' › '))}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
}
/** Pressing a property opens it in place; pressing it again closes it. */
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
/** What the selected property uses in the input: highlighted beside it. */
const reading = computed(() => readsOf(node.value?.source))
const highlight = computed(() => new Set(reading.value.map(pathKey)))
const reveal = computed(() => revealFor(reading.value))
// Opening with something to do: the first property still to do, open and ready to be made.
function startWithFirstToDo() {
  const first = nextToDo(outputs.value, null)
  if (first && !selected.value && mayEdit.value) select(first.path)
}
onMounted(startWithFirstToDo)
// The same once what it builds is chosen (from "What are you building?").
watch(() => draft.value.output, (now, before) => { if (now && !before) nextTick(startWithFirstToDo) })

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
// The applied versions are shown where what it reads is: opening them on a narrow screen shows that panel.
watch(versionsOpen, (open) => { browsing.value = open })
// On a narrow screen, a value used from what it reads (or any change) closes it, so what changed is in view.
watch(() => draft.value, () => { browsing.value = false })

// --- How it stands: said once, in the header ---
const appliedMapping = computed(() => saved.value.applied)
const state = computed(() => draftWords(assessment.value.state, countsOf(assessment.value)))
const standing = computed(() => {
  if (!mayEdit.value) return 'View only'
  if (saving.value) return 'Saving…'
  if (applying.value) return 'Applying…'
  if (unsaved.value) return 'Unsaved changes'
  // A brand-new Mapping reading what arrives isn't work yet: nothing to say about saving it.
  if (dirty.value) return saved.value.draft ? 'Not saved yet' : 'Nothing saved yet'
  if (notice.value?.kind === 'applied') return notice.value.changed ? 'Applied just now' : 'Nothing new to apply'
  return saved.value.draft ? `Draft saved, revision ${saved.value.draft.revision}` : 'Nothing saved yet'
})
const detailsOpen = ref(false)
const detailsRoot = useTemplateRef<HTMLElement>('detailsRoot')
function go(at: PropertyPath | null) {
  detailsOpen.value = false
  if (at) select(at)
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

// --- Create a Definition: an action of its own, never part of the draft ---
const creating = ref(false)
const creatingRef = useTemplateRef<InstanceType<typeof CreateDefinition>>('creatingRef')
const discardingNew = ref(false)
function stopCreating(sure = false) {
  if (!sure && creatingRef.value?.dirty) return (discardingNew.value = true)
  discardingNew.value = false
  creating.value = false
}
/** Made: the catalogue is loaded again, then this step builds exactly it (one change: Undo takes the choice back, never the Definition). */
async function created(ref: DefinitionRef) {
  await props.refreshCatalogue()
  creating.value = false
  chooseOutput(ref)
}

// --- Leaving: unsaved work asks first, wherever it's left for ---
const guard = createLeaveGuard(() => ({ dirty: mayEdit.value && (unsaved.value || !!creatingRef.value?.dirty), saving: busy.value || !!creatingRef.value?.saving, saved: false }))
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

const toneChip = { quiet: 'bg-amber-50 text-amber-800 ring-amber-200', problem: 'bg-red-50 text-red-800 ring-red-200', ready: 'bg-emerald-50 text-emerald-800 ring-emerald-200' } as const
</script>

<template>
  <!-- The header: the way back, where this is, how it stands, and what to do with it -->
  <header class="relative z-30 border-b border-slate-200/80 bg-white">
    <div class="flex flex-wrap items-center gap-1.5 px-3 py-2.5 sm:flex-nowrap sm:gap-2 sm:px-4">
      <button type="button" class="btn-icon btn-compact shrink-0 rounded-full text-accent-600 hover:bg-accent-50 hover:text-accent-700" :aria-label="`Back to ${workflowTitle}`" :title="`Back to ${workflowTitle}`" data-studio-back @click="emit('close')">
        <WorkspaceNavIcon name="back" class="size-5" />
      </button>
      <span class="mx-0.5 hidden h-6 w-px shrink-0 bg-slate-900/10 sm:block" aria-hidden="true" />
      <!-- Phones: where this is and how it stands get a line of their own, below the actions -->
      <div class="min-w-0 flex-1 max-sm:order-last max-sm:basis-full max-sm:px-1">
        <nav aria-label="Where this is" class="min-w-0">
          <ol class="flex min-w-0 items-center gap-1.5 text-sm">
            <li class="min-w-0 shrink truncate">
              <button type="button" class="max-w-full truncate rounded text-slate-500 transition hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" data-studio-workflow @click="emit('close')">{{ workflowTitle }}</button>
            </li>
            <li class="text-slate-300" aria-hidden="true">›</li>
            <li class="flex min-w-0 shrink-[2] items-center gap-1.5" aria-current="page">
              <StepIcon name="transform" class="size-4 shrink-0 text-slate-500" />
              <h1 class="truncate font-semibold text-slate-900" data-studio-step>{{ stepTitle }}</h1>
            </li>
          </ol>
        </nav>
        <p class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" aria-live="polite">
          <span class="text-slate-500">Mapping</span>
          <span class="text-slate-300" aria-hidden="true">·</span>
          <span v-if="appliedMapping" class="inline-flex items-center gap-1 font-medium text-emerald-700" :title="`${label(appliedMapping.input)} → ${label(appliedMapping.output)}`" data-studio-applied>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="size-3.5" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" /></svg>
            In use: v{{ appliedMapping.version }}
          </span>
          <span v-else class="text-slate-500" data-studio-applied="none">Nothing applied yet</span>
          <span class="text-slate-300" aria-hidden="true">·</span>
          <span :class="unsaved ? 'font-medium text-amber-700' : notice?.kind === 'applied' && !dirty ? 'font-medium text-emerald-700' : 'text-slate-500'" data-studio-draft>{{ standing }}</span>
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
      <button v-if="saved.mappings.length" type="button" class="btn-icon btn-compact rounded-full" :class="{ 'bg-slate-100 text-slate-900': versionsOpen }" :aria-pressed="versionsOpen" aria-label="Applied versions" title="Applied versions" data-studio-versions @click="versionsOpen = !versionsOpen">
        <DefinitionsIcon name="list" class="size-4" />
      </button>
      <!-- The draft's state in a word, with what's left on demand -->
      <div v-if="draft.output" ref="detailsRoot" class="relative max-sm:hidden">
        <button type="button" class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap ring-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :class="toneChip[state.tone]" :aria-expanded="detailsOpen" :data-studio-state="assessment.state" @click="detailsOpen = !detailsOpen">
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
      <template v-if="mayEdit && draft.output">
        <button type="button" class="btn-secondary btn-compact" :disabled="!canSave" :aria-busy="saving" data-studio-save @click="save">
          <Spinner v-if="saving" /><span class="sm:hidden">Save</span><span class="max-sm:hidden">Save draft</span>
        </button>
        <button type="button" class="btn-primary btn-compact" :disabled="!canApply" :aria-busy="applying" :title="canApply ? (dirty ? 'Save the draft, then apply it' : 'Apply the saved draft') : state.words" data-studio-apply @click="apply">
          <Spinner v-if="applying || (saving && canApply)" />Apply
        </button>
      </template>
    </div>

    <!-- Only what needs saying: why something wasn't done, and what to do about it -->
    <div v-if="notice?.kind === 'saved_not_applied' || refusals.length || stale !== null || latestFailed || (held && busy) || lastUsed !== null" class="border-t border-slate-100 px-3 py-2 text-sm sm:px-4" role="status" aria-live="polite" data-studio-message>
      <p v-if="notice?.kind === 'saved_not_applied'" class="font-medium text-amber-800" data-studio-not-applied>Your draft is saved (revision {{ notice.revision }}), but it wasn’t applied.<template v-if="appliedMapping"> Mapping v{{ appliedMapping.version }} is still in use.</template></p>
      <ul v-if="refusals.length" class="mt-0.5 flex flex-col gap-0.5 text-red-700" data-studio-refusal><li v-for="r in refusals" :key="r">{{ r }}</li></ul>
      <p v-if="latestFailed" class="text-red-700">The latest draft couldn’t be loaded. Your changes are still here.</p>
      <p v-if="held && busy" class="text-slate-600">Still saving. You can leave once Orbit has answered.</p>
      <p v-if="lastUsed !== null" class="text-slate-600">Mapping v{{ lastUsed }} is in the draft now. Undo takes it back; Apply would use it.</p>
      <button v-if="stale !== null" type="button" class="link mt-1 text-sm" :disabled="loadingLatest" data-studio-load-latest @click="unsaved ? (confirmingLatest = true) : loadLatest()">
        {{ loadingLatest ? 'Loading…' : `Load the latest (revision ${stale})` }}
      </button>
    </div>
  </header>

  <!-- Nothing says what it builds yet: one question -->
  <CreateDefinition
    v-if="creating && !draft.output"
    ref="creatingRef"
    :workspace-id="workspaceId"
    :workspace-name="workspaceName"
    :catalogue="catalogue"
    :arriving="incoming"
    :held="held"
    @created="created"
    @cancel="stopCreating()"
  />
  <BuildQuestion
    v-else-if="!draft.output"
    :catalogue="catalogue"
    :input="draft.input"
    :arriving="incoming"
    :from="from"
    :editable="mayEdit"
    :may-create="mayCreateDefinitions"
    :preview-input="(r) => previewSwitch({ input: r, output: draft.output })"
    @build="chooseOutput"
    @read="chooseInput"
    @create="creating = true"
  />

  <div
    v-else
    class="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)] 2xl:grid-cols-[minmax(0,1fr)_minmax(22rem,28rem)]"
    data-studio-body
  >
    <!-- What it builds: the main surface -->
    <section class="min-h-0 min-w-0 overflow-y-auto" aria-labelledby="studio-builds" data-studio-builds>
      <div class="mx-auto w-full max-w-4xl px-3 pt-4 pb-16 sm:px-6 lg:pt-8">
        <!-- What it builds, as one surface: its heading, then its properties -->
        <div class="card" data-studio-output>
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-100 px-3 py-3 sm:px-5 sm:py-4">
          <h2 id="studio-builds" class="sr-only">What it builds</h2>
          <ContractChooser role="builds" large :current="draft.output" :catalogue="catalogue" :editable="mayEdit" :preview="(r) => previewSwitch({ input: draft.input, output: r })" @choose="chooseOutput" />
          <span class="flex-1" aria-hidden="true" />
          <span class="inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 sm:hidden" :class="toneChip[state.tone]" data-studio-state-phone>{{ state.words }}</span>
          <button type="button" class="btn-secondary btn-compact lg:hidden" data-studio-browse @click="browsing = true">
            {{ draft.input ? `From ${label(draft.input)}` : 'What it reads' }}
          </button>
        </div>

        <div class="px-2 py-1.5 sm:px-3">
        <input v-if="outputs.length > 12" v-model="buildsQuery" type="search" class="field-sm my-2" placeholder="Find a property" aria-label="Find a property in what it builds" autocomplete="off" spellcheck="false">
        <div>
          <BuildsTree :nodes="shownOutputs" :label="label" :selected="selected" :expanded="expanded" :open-all="!!buildsQuery" @open="open" @fold="fold">
            <template #editor="{ node: n }">
              <PlaceInspector v-if="output" :path="n.path" :node="n" :properties="draft.properties" :output="output" :next="next" @close="closeInspector" />
            </template>
          </BuildsTree>
        </div>
        <p v-if="buildsQuery && !shownOutputs.length" class="px-2 text-sm text-slate-500">Nothing in the output by that name.</p>
        <p v-if="!output" class="px-2 py-1 text-sm text-red-700">{{ label(draft.output!) }} can’t be found here.</p>
        </div>
        </div>

        <!-- Made, but not part of what it builds -->
        <div v-if="extras.length" class="mt-6 rounded-2xl bg-amber-50/70 p-4 text-sm" data-studio-extras>
          <p class="font-medium text-slate-900">Not part of {{ label(draft.output!) }}</p>
          <ul class="mt-1.5 flex flex-col gap-1.5">
            <li v-for="x in extras" :key="x.name" class="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span class="min-w-0 flex-1 text-xs text-amber-900"><span class="font-mono font-semibold">{{ x.name || 'Unnamed' }}</span> ← {{ describeSource(x.source, operations) }}</span>
              <button v-if="mayEdit" type="button" class="link text-xs" @click="setAsideExtra(x.name)">Set aside</button>
            </li>
          </ul>
        </div>

        <!-- Set aside: kept exactly, never assessed or applied -->
        <div v-if="draft.aside.length" class="mt-6 rounded-2xl bg-white/70 p-4 ring-1 ring-slate-200/70" data-studio-aside>
          <button type="button" class="flex w-full items-center gap-2 text-left text-sm font-medium text-slate-900" :aria-expanded="asideOpen" @click="asideOpen = !asideOpen">
            <DefinitionsIcon name="chevron" class="size-3 text-slate-400 transition-transform" :class="{ 'rotate-90': asideOpen }" />
            Set aside ({{ draft.aside.length }})
          </button>
          <template v-if="asideOpen">
            <p class="mt-1 text-xs text-slate-500">Kept exactly as they were, never checked or applied, until they’re restored.</p>
            <ul class="mt-2 flex flex-col divide-y divide-slate-200/70">
              <li v-for="row in asideRows" :key="row.i" class="py-2" :data-aside="row.p.name">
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

    <!-- What it builds from, supporting it: beside it on wide screens, over it on narrow ones when asked for -->
    <aside
      class="flex min-h-0 min-w-0 flex-col border-slate-200/80 bg-white lg:border-l max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:z-[60] max-lg:w-[min(26rem,100vw)] max-lg:shadow-overlay"
      :class="{ 'max-lg:hidden': !browsing }"
      data-studio-source
    >
      <VersionsPanel v-if="versionsOpen" :mappings="saved.mappings" :applied="saved.applied" @use="useVersion" @close="versionsOpen = false" />
      <SourcePanel v-else :nodes="inputs" :label="label" :highlight="highlight" :reveal="reveal" :target="target" :selected="selected ? selected.join(' › ') : null" closable @close="browsing = false">
        <template #header>
          <div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1" data-studio-reads>
            <ContractChooser role="reads" compact :current="draft.input" :catalogue="catalogue" :editable="mayEdit" :arriving="incoming" :preview="(r) => previewSwitch({ input: r, output: draft.output })" @choose="chooseInput" />
            <span v-if="!arriving && from && draft.input" class="text-xs text-slate-500">arrives from {{ from }}</span>
          </div>
          <p v-if="arriving && mayEdit" class="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-slate-50 px-3 py-1.5 text-xs text-slate-600" data-studio-arriving>
            <span>{{ label(arriving) }} arrives here<template v-if="from"> from {{ from }}</template></span>
            <template v-if="confirmingArriving">
              <span class="text-amber-800">Reading it sets aside {{ arrivingMoves!.setAside.join(', ') }}.</span>
              <button type="button" class="link text-xs" data-arriving-confirm @click="useArriving">Read it anyway</button>
              <button type="button" class="link text-xs text-slate-500" @click="confirmingArriving = false">Keep {{ draft.input ? label(draft.input) : 'as it is' }}</button>
            </template>
            <button v-else type="button" class="link text-xs" data-arriving-use @click="useArriving">Read it instead</button>
          </p>
        </template>
      </SourcePanel>
    </aside>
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
    :open="discardingNew"
    title="Discard this new Definition?"
    text="Nothing of it has been created yet. Nothing else changes."
    confirm="Discard it"
    @stay="discardingNew = false"
    @discard="stopCreating(true)"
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
