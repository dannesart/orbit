<!--
  A Workflow's Designer: the whole screen, in the approved experiment's language (d166c65,
  SpatialDesigner and DesignerToolbar): Orbit's distant orbits behind a dotted canvas, and a floating
  glass toolbar with the way back, the Workflow's identity, and how its draft stands.

  What's here is what works today: adding steps (Add step), selecting, moving, connecting and
  removing them on the canvas (WorkflowCanvas, through Orbit's graph edits), inspecting a step
  (StepInspector), its name and description (Details), and Save draft. The Input is configured here:
  what the Workflow starts with, a Definition chosen from the workspace's own (DefinitionPicker) and
  pinned to an exact version, and its optional sample (SamplePanel). Changing the Definition of an
  Input that has a sample asks first: the sample is cleared, never reinterpreted for another version.
  A Workflow saved before the Input (with Example data) opens with the Input it has become
  (draftEditor.ts, withInput). Running and publishing happen elsewhere, and nothing here offers them.
  View-only: the canvas can be looked around and steps inspected; nothing changes.

  The draft as saved and the edits here are kept apart (draftEditor.ts): the toolbar always says
  which you're looking at. Unsaved edits are protected like any unsaved work (definitions/leaving.ts):
  leaving, reloading, closing the tab and signing out ask first; a save that's with the server holds
  them; a failed or refused save keeps every edit, and edits made while a save is with the server stay
  (as unsaved changes to what it saved). If someone else saved meanwhile, nothing is merged: you choose
  to load the latest, and the Designer holds still until it's here. If they only applied a Mapping, it's
  kept, your save goes through, and that's said quietly.

  How each step stands is said only once it's known: while the Definitions or the Mappings' summaries
  are on their way, the cards say they're loading; if they couldn't be loaded, they say that.
-->
<script setup lang="ts">
import type { WorkflowDetail } from '~~/server/utils/workflows'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import { momentOf } from '~/executions/words'
import { type DraftSaved, createDraftEditor } from './draftEditor'
import { workflowPath, workflowsKey } from './library'
import {
  type InputStep, type StepPosition, type WorkflowConnection, addStep, configureInput, connect, connectionsOf, disconnect, moveSteps, reconnect, removeStep, stepLabel,
} from '#shared/features/workflowGraph'
import type { DefinitionRef } from '#shared/features/definitions'
import type { AuthoredObject } from '#shared/features/exampleData'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import { definitionCatalogue } from '~/definitions/catalogue'
import { catalogueKey } from '~/definitions/library'
import CanvasToolbar from './CanvasToolbar.vue'
import SamplePanel from './SamplePanel.vue'
import SaveDraftButton from './SaveDraftButton.vue'
import StepCatalogue from './StepCatalogue.vue'
import StepIcon from './StepIcon.vue'
import StepInspector from './StepInspector.vue'
import { type StepChoice, type StepLook, newStepId, placeNewStep } from './steps'
import WorkflowCanvas from './WorkflowCanvas.vue'
import WorkflowTile from './WorkflowTile.vue'
import type { MappingStepSummary } from '~~/server/utils/mappings'
import MappingStudio from '~/mappings/MappingStudio.vue'
import { mappingStanding } from '~/mappings/standing'
import { incomingContract } from './exampleEditor'

const props = defineProps<{ workflow: WorkflowDetail; workspace: { id: string; name: string } }>()

const url = `/api/workspaces/${props.workspace.id}/workflows/${props.workflow.id}`
const editor = createDraftEditor({
  saved: props.workflow,
  // (A plain string: the typed router would otherwise narrow this path to its GET.)
  save: (request) => $fetch<DraftSaved>(`${url}/draft` as string, { method: 'PUT', body: request }),
})
const { saved, name, description, graph, saving, stale, dirty, commentable, shown, ready, status } = editor
const mayEdit = computed(() => saved.value.mayEdit)
/** Whether the draft can be changed right now: not while the latest is on its way (see loadLatest). */
const editable = computed(() => mayEdit.value && !loadingLatest.value)
const title = computed(() => name.value.trim() || saved.value.draft.name)
useHead({ title: () => `${saved.value.draft.name} · ${props.workspace.name} · Orbit` })

const standing = computed(() => {
  if (status.value === 'saving') return 'Saving…'
  if (status.value === 'unsaved') return 'Unsaved changes'
  return mayEdit.value ? `Draft, saved ${momentOf(saved.value.draft.updatedAt)}` : 'Draft · view only'
})
const madeBy = computed(() => (saved.value.createdBy.you ? 'you' : saved.value.createdBy.name ?? 'someone in this workspace'))

// Details: the name and description, in a floating panel (a sheet on phones).
const detailsOpen = ref(false)
const nameInput = useTemplateRef<HTMLInputElement>('nameInput')
const detailsButton = useTemplateRef<HTMLButtonElement>('detailsButton')
function openDetails() {
  detailsOpen.value = !detailsOpen.value
  if (detailsOpen.value) selected.value = null // one floating panel at a time (both are sheets on phones)
  if (detailsOpen.value) nextTick(() => nameInput.value?.focus())
}
function closeDetails() {
  detailsOpen.value = false
  detailsButton.value?.focus()
}

// Protection: only someone who may change it has anything to lose.
const guard = createLeaveGuard(() => ({ dirty: mayEdit.value && dirty.value, saving: saving.value, saved: false }))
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
watch(dirty, (now) => { if (now) guard.rearm() })

async function save(comment?: string): Promise<boolean> {
  meanwhile.value = null
  const answer = await editor.submit(comment)
  if (!answer) return false
  clearNuxtData(workflowsKey(props.workspace.id)) // the Library asks again next time
  if (answer.appliedMeanwhile?.length) {
    void refreshMappings()
    acknowledge(answer.appliedMeanwhile.map((a) => `${a.by.name ?? 'Someone'} applied Mapping v${a.version} to ${stepLabel(graph.value, a.stepId)}`).join('. '))
  }
  return true
}
/** What others applied while this was being edited, kept with the save: said quietly, then it goes. */
const meanwhile = ref<string | null>(null)
let meanwhileTimer: ReturnType<typeof setTimeout> | undefined
function acknowledge(what: string) {
  meanwhile.value = `${what} while you were editing. It’s kept.`
  clearTimeout(meanwhileTimer)
  meanwhileTimer = setTimeout(() => { meanwhile.value = null }, 12_000)
}
onBeforeUnmount(() => clearTimeout(meanwhileTimer))

// --- The graph: every change is one of Orbit's graph edits, kept here until Save draft ---
const canvas = useTemplateRef<InstanceType<typeof WorkflowCanvas>>('canvas')
/** The selected step: the page's, never draft content. */
const selected = ref<string | null>(null)
watch(graph, (now) => { if (selected.value && !now.steps.some((s) => s.id === selected.value)) selected.value = null })
watch(selected, (now) => { if (now) detailsOpen.value = false })
// Guidance, not a sequence: a Workflow that doesn't say what it starts with yet opens at its Input, where
// the question is. Anything else can still be done first.
onMounted(() => {
  const input = graph.value.steps.find((s) => s.kind === 'input')
  if (mayEdit.value && input?.kind === 'input' && !input.definition) selected.value = input.id
})
/** Why something just couldn't be done on the canvas, briefly; then it goes. */
const refusal = ref<string | null>(null)
let refusalTimer: ReturnType<typeof setTimeout> | undefined
function refuse(reason: string) {
  refusal.value = reason
  clearTimeout(refusalTimer)
  refusalTimer = setTimeout(() => { refusal.value = null }, 6000)
}
function change(next: typeof graph.value) {
  if (!editable.value) return // (the Designer holds still while the latest is on its way: nothing offers a change then)
  refusal.value = null
  editor.edit({ graph: next })
}

// Add step: from the canvas toolbar, or the empty canvas.
const catalogueOpen = ref<'canvas' | 'empty' | null>(null)
let catalogueFrom: HTMLElement | null = null
function openCatalogue(where: 'canvas' | 'empty', event: Event) {
  catalogueFrom = event.currentTarget as HTMLElement
  catalogueOpen.value = catalogueOpen.value === where ? null : where
}
function closeCatalogue() {
  catalogueOpen.value = null
  catalogueFrom?.focus()
}
function add(choice: StepChoice) {
  catalogueOpen.value = null
  const near: StepPosition = canvas.value?.centre() ?? { x: 0, y: 0 }
  const id = newStepId()
  change(addStep(graph.value, choice.step, id, placeNewStep(graph.value, near)))
  selected.value = id
  canvas.value?.reveal(id)
}
function onMove(moves: Map<string, StepPosition>) { change(moveSteps(graph.value, moves)) }
function onConnect(candidate: WorkflowConnection) {
  const result = connect(graph.value, candidate)
  if (result.ok) change(result.graph)
  else refuse(result.reason)
}
function onReconnect(old: WorkflowConnection, next: WorkflowConnection) {
  const result = reconnect(graph.value, old, next)
  if (result.ok) change(result.graph)
  else refuse(result.reason)
}
function onDisconnect(keys: string[]) { change(disconnect(graph.value, keys)) }

// Removing a step: with its connections, as one edit. A connected step says first what goes with it.
const removing = ref<string | null>(null)
const removingWhat = computed(() => {
  const id = removing.value
  if (!id) return ''
  const links = connectionsOf(graph.value, id)
  const words = links.map((c) => (c.source === id ? `to ${stepLabel(graph.value, c.target)}` : `from ${stepLabel(graph.value, c.source)}`))
  const what = links.length === 1 ? `Its connection (${words[0]}) goes` : `Its ${links.length} connections (${words.join(', ')}) go`
  return `${what} with it. Nothing is saved until you save the draft.`
})
function askRemove(id: string) {
  if (!editable.value) return
  if (connectionsOf(graph.value, id).length) removing.value = id
  else finishRemove(id)
}
function finishRemove(id: string) {
  removing.value = null
  change(removeStep(graph.value, id))
  selected.value = null
}
// --- Example data: this workspace's Definitions, and the step's configuration ---
const { data: catalogueAnswer, error: catalogueError, refresh: refreshCatalogue } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${props.workspace.id}/definitions/catalogue`, {
  key: catalogueKey(props.workspace.id),
  lazy: true,
})
const catalogue = computed(() => (catalogueAnswer.value ? definitionCatalogue(props.workspace.id, catalogueAnswer.value) : null))
// --- Transform steps' Mappings: how each stands (the server's summary), and Mapping Studio ---
const { data: mappingAnswer, error: mappingError, refresh: refreshMappings } = useFetch<{ steps: MappingStepSummary[] }>(() => `${url}/mappings`, {
  key: `workflow-mappings:${props.workflow.id}`,
  lazy: true,
  getCachedData: () => undefined,
})
const summaryOf = (stepId: string) => mappingAnswer.value?.steps.find((s) => s.stepId === stepId) ?? null
const standingOf = (stepId: string) => {
  if (!mappingAnswer.value) return mappingError.value ? { note: 'Its Mapping couldn’t be loaded', tone: 'problem' as const, draft: null, builds: null, started: true } : null
  return mappingStanding(summaryOf(stepId))
}
/** What a Transform step builds once it has applied a Mapping: what it hands on. */
const appliedOutput = (stepId: string) => summaryOf(stepId)?.applied?.output ?? null
// While the Definitions are on their way there's no look (each card says it's loading); if they couldn't
// be loaded, the cards say so (and Mappings still stand as their own summary says).
const look = computed<StepLook | undefined>(() => {
  const c = catalogue.value
  if (c) return { resolve: c.resolve, label: c.label, appearance: (ref) => c.find(ref.id)?.appearance ?? null, mapping: standingOf }
  if (catalogueError.value) return { failed: true, resolve: () => null, label: (ref) => `v${ref.version}`, appearance: () => null, mapping: standingOf }
  return undefined
})
const route = useRoute()
const router = useRouter()
/** The step whose Mapping is open in Mapping Studio: the page's address says (?mapping=), so Back closes it. */
const mappingStep = computed(() => (typeof route.query.mapping === 'string' ? route.query.mapping : null))
const mappingTitle = computed(() => (mappingStep.value && graph.value.steps.some((s) => s.id === mappingStep.value) ? stepLabel(graph.value, mappingStep.value) : 'Transform'))
const mappingIncoming = computed(() => {
  if (!mappingStep.value || !graph.value.steps.some((s) => s.id === mappingStep.value)) return null
  const incoming = incomingContract(graph.value, mappingStep.value, appliedOutput)
  return incoming.kind === 'known' ? incoming.definition : null
})
/** The step what arrives at the Mapping's step comes from, by its title (context in Mapping Studio). */
const mappingFrom = computed(() => {
  if (!mappingStep.value || !graph.value.steps.some((s) => s.id === mappingStep.value)) return null
  const incoming = incomingContract(graph.value, mappingStep.value, appliedOutput)
  return incoming.kind !== 'none' && 'from' in incoming && incoming.from ? stepLabel(graph.value, incoming.from) : null
})
/** Whether a step is in the Workflow's draft as saved (Mapping Studio works with the saved Workflow). */
const isSaved = (stepId: string) => saved.value.draft.graph.steps.some((s) => s.id === stepId)
function openMapping() {
  if (selected.value) router.push({ query: { ...route.query, mapping: selected.value } })
}
function closeMapping() {
  const { mapping: _closed, ...rest } = route.query
  const here = router.resolve({ query: rest }).fullPath
  // Opened from here: back to where it was opened. Opened by its address: to the Designer.
  if (import.meta.client && window.history.state?.back === here) router.back()
  else router.replace({ query: rest })
}
/** The selected Input's sample is open (a panel the page's, never draft content). */
const sampleOpen = ref(false)
watch(selected, () => { sampleOpen.value = false })
const selectedStep = computed(() => graph.value.steps.find((s) => s.id === selected.value))
const selectedInput = computed<InputStep | undefined>(() => (selectedStep.value?.kind === 'input' ? selectedStep.value : undefined))
/** The selected Input's sample, as edited (an emptied sample is no sample). */
function setSample(sample: AuthoredObject) {
  const input = selectedInput.value
  if (input?.definition) change(configureInput(graph.value, input.id, { definition: input.definition, sample }))
}
/** What the selected Input starts with: pinned exactly. Clearing a sample asks first; it's never reinterpreted. */
const replacing = ref<DefinitionRef | null>(null)
function chooseDefinition(ref: DefinitionRef) {
  if (selectedInput.value?.sample) return (replacing.value = ref)
  useDefinition(ref)
}
function useDefinition(ref: DefinitionRef) {
  replacing.value = null
  if (selectedInput.value) change(configureInput(graph.value, selectedInput.value.id, { definition: { id: ref.id, version: ref.version } }))
}
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`

function revertAll() {
  editor.revert()
  refusal.value = null
}

// Someone else saved meanwhile: load theirs, after asking (it replaces the edits here). While it's on its
// way the Designer holds still (`editable`): anything done meanwhile would be on top of the draft being
// replaced. Once it's here, what was known about the earlier composition (its Definitions and how its
// Mappings stand) is set aside and asked for again; the cards say they're loading meanwhile.
const confirmingLatest = ref(false)
const loadingLatest = ref(false)
const latestFailed = ref(false)
async function loadLatest() {
  confirmingLatest.value = false
  loadingLatest.value = true
  latestFailed.value = false
  try {
    editor.reset(await $fetch<WorkflowDetail>(url))
    clearNuxtData([catalogueKey(props.workspace.id), `workflow-mappings:${props.workflow.id}`])
    void Promise.all([refreshCatalogue(), refreshMappings()])
  } catch {
    latestFailed.value = true
  } finally {
    loadingLatest.value = false
  }
}
</script>

<template>
  <div class="designer relative h-dvh overflow-clip bg-slate-50" data-workflow-designer>
    <!-- While Mapping Studio is open, the Designer stays exactly as it is, out of reach beneath it. -->
    <div class="contents" :inert="!!mappingStep">
    <!-- Orbit's distant orbits, far behind the canvas; they never move. -->
    <div class="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
      <div class="size-[56rem] rounded-full border border-accent-100/60" />
      <div class="absolute size-[36rem] rounded-full border border-violet-100/50" />
    </div>

    <!-- The canvas: the draft's steps and connections, where they're drawn. -->
    <section class="absolute inset-0" aria-label="The Workflow, as a canvas" data-workflow-canvas>
      <WorkflowCanvas
        ref="canvas"
        :graph="graph"
        :editable="editable"
        :selected="selected"
        :look="look"
        @select="selected = $event"
        @move="onMove"
        @connect="onConnect"
        @reconnect="onReconnect"
        @disconnect="onDisconnect"
        @remove="askRemove"
        @refuse="refuse"
      />
      <!-- Empty: what's true, and the one thing to do -->
      <div v-if="!graph.steps.length" class="pointer-events-none absolute inset-0 grid place-items-center px-4">
        <div class="pointer-events-auto relative flex max-w-sm animate-rise flex-col items-center gap-3 rounded-3xl surface-glass px-8 py-7 text-center" data-workflow-empty>
          <WorkflowTile />
          <h2 class="text-base font-semibold text-slate-900">No steps yet</h2>
          <p class="text-sm text-pretty text-slate-500">{{ mayEdit ? 'Every journey begins with an Input. Add one, then what happens next.' : 'Nothing has been added to this Workflow yet.' }}</p>
          <div v-if="mayEdit" class="relative mt-1">
            <button type="button" class="btn-primary" aria-haspopup="menu" :aria-expanded="catalogueOpen === 'empty'" :disabled="!editable" data-empty-add-step @click="openCatalogue('empty', $event)">
              <StepIcon name="plus" class="size-4" />
              Add step
            </button>
            <StepCatalogue v-if="catalogueOpen === 'empty'" :graph="graph" class="absolute top-full left-1/2 z-40 mt-2 -translate-x-1/2" @choose="add" @close="closeCatalogue" />
          </div>
        </div>
      </div>
    </section>

    <!-- The selected step: what it is, and what can be done with it today -->
    <!-- The Input's sample: a focused panel in the inspector's place -->
    <SamplePanel
      v-if="sampleOpen && selectedInput?.definition && catalogue"
      :key="`sample-${selected}`"
      :definition="selectedInput.definition"
      :sample="selectedInput.sample"
      :catalogue="catalogue"
      :editable="editable"
      @back="sampleOpen = false"
      @change="setSample"
    />
    <StepInspector
      v-else-if="selected && graph.steps.some((s) => s.id === selected)"
      :key="selected"
      :graph="graph"
      :id="selected"
      :editable="editable"
      :workspace-id="workspace.id"
      :catalogue="catalogue"
      :catalogue-failed="!!catalogueError"
      :look="look"
      :mapping="selected ? standingOf(selected) : null"
      :saved="selected ? isSaved(selected) : true"
      :applied="appliedOutput"
      @close="selected = null"
      @choose="chooseDefinition"
      @edit-sample="sampleOpen = true"
      @connect="onConnect({ source: selected!, target: $event })"
      @disconnect="onDisconnect([$event])"
      @remove="askRemove(selected!)"
      @open-mapping="openMapping"
    />

    <!-- The toolbar: the way back, the Workflow and how its draft stands, Details, and Save draft. -->
    <header class="pointer-events-none absolute inset-x-0 top-0 z-30 flex p-3 sm:p-4">
      <div class="pointer-events-auto flex max-w-full min-w-0 animate-pill-in items-center gap-1 rounded-full surface-glass p-1.5">
        <NuxtLink
          :to="workflowPath(workspace.id, saved.id)"
          class="grid size-9 shrink-0 place-items-center rounded-full text-accent-600 transition hover:bg-accent-50 hover:text-accent-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          :aria-label="`Back to ${saved.draft.name}`"
          :title="`Back to ${saved.draft.name}`"
          data-back-to-overview
        >
          <WorkspaceNavIcon name="back" class="size-5" />
        </NuxtLink>
        <span class="mx-1 h-6 w-px shrink-0 bg-slate-900/10 max-[22.5rem]:hidden" aria-hidden="true" />
        <div class="min-w-0 px-2 max-[22.5rem]:px-0">
          <h1 class="truncate text-sm font-semibold text-slate-900" data-workflow-name>{{ title }}</h1>
          <p class="truncate text-xs text-slate-500" aria-live="polite" data-draft-status="status">
            <span class="hidden sm:inline">{{ workspace.name }} · </span>
            <span :class="{ 'font-medium text-amber-700': status === 'unsaved' }">{{ standing }}</span>
          </p>
        </div>
        <button
          ref="detailsButton"
          type="button"
          class="btn-icon btn-compact rounded-full"
          :class="{ 'bg-slate-100 text-slate-900': detailsOpen }"
          aria-label="Details"
          title="Details"
          :aria-expanded="detailsOpen"
          aria-controls="workflow-details"
          data-open-details
          @click="openDetails"
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="size-4">
            <path d="M10.9 2.7a1.5 1.5 0 0 1 2.1 2.1L5.6 12.3l-2.8.7.7-2.8 7.4-7.5Z" /><path d="m9.8 3.8 2.3 2.3" />
          </svg>
        </button>
        <button v-if="mayEdit && dirty" type="button" class="btn-icon btn-compact rounded-full" aria-label="Revert to the saved draft" title="Revert to the saved draft" :disabled="loadingLatest" data-revert-all @click="revertAll">
          <StepIcon name="undo" class="size-4" />
        </button>
        <SaveDraftButton v-if="mayEdit" :ready="ready" :saving="saving" :commentable="commentable" :save="save" />
      </div>
    </header>

    <!-- Details: floating beside the toolbar; a sheet on phones. -->
    <aside
      v-show="detailsOpen"
      id="workflow-details"
      aria-labelledby="workflow-details-title"
      class="fixed inset-x-0 bottom-0 z-20 flex max-h-[80dvh] flex-col overflow-y-auto rounded-t-3xl border border-slate-200/80 bg-white shadow-overlay sm:absolute sm:inset-x-auto sm:top-20 sm:bottom-auto sm:left-4 sm:w-[24rem] sm:rounded-3xl sm:shadow-float"
      data-workflow-details
      @keydown.escape="closeDetails"
    >
      <div class="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-200 sm:hidden" aria-hidden="true" />
      <div class="flex items-center justify-between gap-3 px-5 pt-3 sm:pt-4">
        <h2 id="workflow-details-title" class="text-sm font-semibold text-slate-900">Details</h2>
        <button type="button" class="btn-icon btn-sm" aria-label="Close details" @click="closeDetails">✕</button>
      </div>
      <div class="px-5 pt-3 pb-5">
        <template v-if="mayEdit">
          <label for="workflow-name" class="block text-sm font-medium text-slate-700">Name</label>
          <input id="workflow-name" ref="nameInput" :value="name" type="text" maxlength="64" autocomplete="off" class="field" :readonly="loadingLatest" data-workflow-name-input @input="editor.edit({ name: ($event.target as HTMLInputElement).value })">
          <label for="workflow-description" class="mt-4 flex items-baseline justify-between text-sm font-medium text-slate-700">
            <span>Description <span class="font-normal text-slate-400">Optional</span></span>
            <span class="text-xs font-normal text-slate-400" aria-hidden="true">{{ [...description].length }}/280</span>
          </label>
          <textarea id="workflow-description" :value="description" rows="3" maxlength="280" class="field resize-none" placeholder="What it’s for, in a sentence" :readonly="loadingLatest" data-workflow-description-input @input="editor.edit({ description: ($event.target as HTMLTextAreaElement).value })" />
          <!-- Phones: what the floating message says, here in the sheet that would cover it -->
          <div v-if="shown.length || latestFailed" class="mt-3 rounded-2xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 sm:hidden" data-details-problems>
            <ul class="flex flex-col gap-1"><li v-for="p in shown" :key="p">{{ p }}</li></ul>
            <p v-if="latestFailed">The latest draft couldn’t be loaded. Your changes are still here.</p>
            <button v-if="stale !== null" type="button" class="link mt-2 text-sm" :disabled="loadingLatest" data-load-latest @click="dirty ? (confirmingLatest = true) : loadLatest()">
              {{ loadingLatest ? 'Loading…' : 'Load the latest' }}
            </button>
          </div>
          <p v-if="held && saving" class="mt-3 text-sm text-slate-600 sm:hidden">Still saving. You can leave once Orbit has answered.</p>
          <p class="mt-3 flex items-center gap-3 text-xs text-slate-500">
            <span>Changes are kept here until you save the draft.</span>
          </p>
        </template>
        <dl v-else class="grid gap-4 text-sm" data-workflow-details-view>
          <div>
            <dt class="text-xs font-medium text-slate-500">Name</dt>
            <dd class="mt-1 text-slate-900">{{ saved.draft.name }}</dd>
          </div>
          <div>
            <dt class="text-xs font-medium text-slate-500">Description</dt>
            <dd class="mt-1 whitespace-pre-line text-slate-700">{{ saved.draft.description || '—' }}</dd>
          </div>
          <p class="text-xs text-slate-500">Only its maker, the owner and stewards can change it.</p>
        </dl>
        <dl class="mt-5 grid gap-1 border-t border-slate-100 pt-4 text-xs text-slate-500" data-workflow-facts>
          <div class="flex gap-1"><dt>Draft saved</dt><dd>{{ momentOf(saved.draft.updatedAt) }}</dd></div>
          <div class="flex gap-1"><dt>Made by</dt><dd>{{ madeBy }}, {{ momentOf(saved.createdAt) }}</dd></div>
        </dl>
      </div>
    </aside>

    <!-- Why a save didn't happen: what was refused, and, if someone else saved meanwhile, the way on. -->
    <!-- The bottom of the screen: why something couldn't be done, then the canvas tools. Phones: out of the
         way while a sheet (the inspector, or Details) is open. -->
    <div class="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex flex-col items-center gap-2 p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] sm:p-4" :class="{ 'lg:pr-[34rem]': sampleOpen }">
      <!-- Why something couldn't be done on the canvas, briefly -->
      <p v-if="refusal" class="pointer-events-auto flex w-[min(34rem,100%)] items-center gap-2 rounded-full border border-red-200 bg-white/95 py-1.5 pr-1.5 pl-4 text-xs text-red-700 shadow-lg shadow-slate-900/[0.06] backdrop-blur-md" role="status" aria-live="polite" data-canvas-refusal>
        <span class="min-w-0 flex-1">{{ refusal }}</span>
        <button type="button" class="btn-icon btn-sm rounded-full" aria-label="Dismiss" @click="refusal = null"><StepIcon name="close" class="size-3.5" /></button>
      </p>
      <!-- What others applied meanwhile, kept with this save -->
      <p v-if="meanwhile" class="pointer-events-auto flex max-w-[min(34rem,100%)] animate-rise items-center gap-2 rounded-2xl border border-slate-200/80 bg-white/95 py-1.5 pr-1.5 pl-4 text-xs text-slate-600 shadow-float backdrop-blur-md" role="status" data-applied-meanwhile>
        <span class="min-w-0 flex-1">{{ meanwhile }}</span>
        <button type="button" class="btn-icon btn-sm rounded-full" aria-label="Dismiss" @click="meanwhile = null"><StepIcon name="close" class="size-3.5" /></button>
      </p>
      <div
        v-if="shown.length || held || latestFailed"
        id="workflow-problems"
        class="pointer-events-auto w-[min(34rem,100%)] rounded-2xl border bg-white/95 px-4 py-3 text-sm shadow-lg shadow-slate-900/[0.06] backdrop-blur-md"
        :class="[shown.length || latestFailed ? 'border-red-200 text-red-800' : 'border-slate-200 text-slate-600', { 'max-sm:hidden': detailsOpen }]"
        role="alert"
        data-workflow-problems
      >
        <ul v-if="shown.length" class="flex flex-col gap-1"><li v-for="p in shown" :key="p">{{ p }}</li></ul>
        <p v-if="latestFailed">The latest draft couldn’t be loaded. Your changes are still here.</p>
        <p v-if="held && saving" class="text-slate-600" data-still-saving>Still saving. You can leave once Orbit has answered.</p>
        <button v-if="stale !== null" type="button" class="link mt-2 text-sm" :disabled="loadingLatest" data-load-latest @click="dirty ? (confirmingLatest = true) : loadLatest()">
          {{ loadingLatest ? 'Loading…' : 'Load the latest' }}
        </button>
      </div>
      <CanvasToolbar
        class="pointer-events-auto"
        :class="{ 'max-lg:hidden': selected, 'max-sm:hidden': detailsOpen }"
        :graph="graph"
        :editable="editable"
        :open="catalogueOpen === 'canvas'"
        @toggle="openCatalogue('canvas', $event)"
        @choose="add"
        @close="closeCatalogue"
        @zoom-in="canvas?.zoomIn()"
        @zoom-out="canvas?.zoomOut()"
        @fit="canvas?.fit()"
      />
    </div>

    <DiscardDialog
      :open="asking"
      :title="`Discard changes to ${saved.draft.name}?`"
      text="Its steps, connections, name and description stay as they were last saved."
      confirm="Discard changes"
      @stay="guard.answer(false)"
      @discard="editor.revert(); guard.answer(true)"
    />
    <DiscardDialog
      :open="!!removing"
      :title="removing ? `Remove ${stepLabel(graph, removing)}?` : ''"
      :text="removingWhat"
      confirm="Remove step"
      @stay="removing = null"
      @discard="removing && finishRemove(removing)"
    />
    <DiscardDialog
      :open="!!replacing"
      :title="replacing ? `Use ${label(replacing)}?` : ''"
      :text="selectedInput?.definition ? `Its sample for ${label(selectedInput.definition)} is cleared: it isn’t reinterpreted for another Definition or version. Revert brings it back until you save.` : ''"
      confirm="Use it and clear the sample"
      @stay="replacing = null"
      @discard="replacing && useDefinition(replacing)"
    />
    <DiscardDialog
      :open="confirmingLatest"
      title="Load the latest draft?"
      text="It replaces your unsaved changes here."
      confirm="Load the latest"
      @stay="confirmingLatest = false"
      @discard="loadLatest"
    />
    </div>

    <MappingStudio
      v-if="mappingStep"
      :key="mappingStep"
      :workspace-id="workspace.id"
      :workflow-id="workflow.id"
      :step-id="mappingStep"
      :workflow-title="title"
      :step-title="mappingTitle"
      :from="mappingFrom"
      :workspace-name="workspace.name"
      :may-create-definitions="!!catalogueAnswer?.mayCreate"
      :refresh-catalogue="() => refreshCatalogue()"
      :catalogue="catalogue"
      :catalogue-failed="!!catalogueError"
      :incoming="mappingIncoming"
      @close="closeMapping"
      @changed="refreshMappings()"
    />
  </div>
</template>
