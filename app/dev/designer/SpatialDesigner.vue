<script setup lang="ts">
// Experiment #2: the Feature playground's chain on a canvas. Disposable: it exists to find out
// whether a spatial view makes Orbit better, not to become the workflow designer.
// Experiment #5: the same Designer in Orbit's own design language: a floating toolbar, a floating
// inspector for understanding a step. Editing the Transform's Mapping is Mapping Studio's.
//
// Development and Deploy Previews only (registered by nuxt.config.ts, like /dev/features). It runs
// the same in-memory experiment as the list playground: same fixtures, same boundary (invoke), same
// editors. Nothing is fetched, saved or logged, and the layout isn't kept either.
//
// Experiment #8: the arrows mean something. Connections (flow.ts) decide which steps run and in
// what order; they're made, moved and removed on the canvas, and checked against the Features'
// own contracts. Positions are only where nodes are drawn.
import {
  Background, type Connection as FlowConnection, type ConnectEndEvent, ControlButton, Controls, type EdgeReconnectEndEvent,
  type EdgeChangeset, type EdgeReconnectEvent, Panel, VueFlow, type Node, type Padding, type VueFlowInstance,
} from '@xyflow/vue'
import '@xyflow/vue/dist/style.css'
import { type Data, type DefinitionRef, sameDefinition, validate } from '#shared/features/definitions'
import { type FeatureRef, contractCompatibility, mappingCompatibility } from '#shared/features/features'
import {
  A1, CONSOLES, DEFINITIONS, PINS, RECORD_ID, TRANSFORMS, WORKSPACE, type Step,
  definitionLabel, featureKey, featureVersionWords, outcomeLabel, parseRecordData, shapeOf,
} from '../features/experiment'
import RunResult from './RunResult.vue'
import DesignerToolbar from './DesignerToolbar.vue'
import LeaveDialog from './LeaveDialog.vue'
import { draftLoses, workAtRisk } from './session'
import { appliedPreview, applyDraft, transformView } from './view'
import { lastWorkspace, shelfOf } from '../definitions/store'
import { DESIGNER_WORKSPACE, designerWorkspace, offeredIn, placeIn, requestedOutput, runsIn as workspaceIn } from '../definitions/designer'
import FeatureVersions, { type VersionChoice } from './FeatureVersions.vue'
import { RECORD_NAME, SIMPLE, WORKFLOW_RISK, type WorkflowPreset, type WorkflowRisk, recordOf } from './workflows'
import MappingStudio from './MappingStudio.vue'
import type { AppliedPreview, IncomingView, StudioOpening } from './studio'
import TransformInspector from './TransformInspector.vue'
import StepNode, { type StepView } from './StepNode.vue'
import DesignerIcon from './DesignerIcon.vue'
import ObservedTree from './ObservedTree.vue'
import { drawEdges, initialNodes, nodeLabel, resetPositions } from './graph'
import {
  type Connection, type Contracts, type FeatureStep, type FlowRun, type StepFeatures, type StepId, checkConnection, connectionKey,
  connectionStatuses, flowOutcome, handsOn, incomingTo, pathOf, runFlow, stepBadge, stepTitle,
} from './flow'
import { arriving, configureFor, firstInput, inputContracts } from './contextual'
import { READING, readingOf } from './reading'
import { reconcile } from './switching'
import {
  type ApplyContext, type Configuration, type RunRecord, type TransformDraft, allDefinitions, appliedOf, catalogue, draftFrom, findMapping, inputIn, scopeOf,
  initialConfiguration, labelOf, outputOf,
} from './config'

// The page's title follows where you are (Mapping Studio, below).

// --- The workflow: where this Designer starts (workflows.ts). The page (DesignerWorkflows.vue) keeps
// one Designer per workflow alive while you switch, so everything below is this workflow's own. ---
const props = withDefaults(defineProps<{ workflow?: WorkflowPreset; workflows?: readonly WorkflowPreset[] }>(), { workflow: () => SIMPLE, workflows: () => [SIMPLE] })
const emit = defineEmits<{ switch: [id: string] }>()
const preset = props.workflow
/** Whether this workflow is the one on screen: a kept-alive Designer reacts to nothing while it's away. */
const active = ref(true)
onActivated(() => (active.value = true))
onDeactivated(() => (active.value = false))

// --- The experiment's state: as on the list playground (FeaturePlayground.vue), except that the
// Transform's configuration (its output Definition and its Mapping) is edited as a draft and only
// Apply makes versions (Experiments #3 and #4) ---
// The Records this workflow may run with, each with its own data as typed (and, for Record A only,
// the Definition it's pinned to, re-pinnable on purpose: PINS). Choosing a Record chooses which one
// runs; it never changes a Record's Definition, the Mapping or a run already made.
interface RecordState { readonly pinKey: string; readonly text: string }
const pinOf = (id: string) => (id === RECORD_ID ? 'a1' : id)
const initialRecords = (): Record<string, RecordState> => Object.fromEntries(preset.records.map((id) => [id, { pinKey: pinOf(id), text: JSON.stringify(recordOf(id).data, null, 2) }]))
const recordStates = ref<Record<string, RecordState>>(initialRecords())
const selectedRecord = ref(preset.record)
const currentRecord = computed(() => recordOf(selectedRecord.value))
const setRecord = (change: Partial<RecordState>) => (recordStates.value = { ...recordStates.value, [selectedRecord.value]: { ...recordStates.value[selectedRecord.value]!, ...change } })
const pinKey = computed({ get: () => recordStates.value[selectedRecord.value]!.pinKey, set: (pinKey: string) => setRecord({ pinKey }) })
const recordText = computed({ get: () => recordStates.value[selectedRecord.value]!.text, set: (text: string) => setRecord({ text }) })
// The exact Feature version each step invokes (featureKey). Each changes only when someone picks another.
const stepFeatures = ref<Record<FeatureStep, string>>({ ...preset.features })
const consoleOf = (key: string) => CONSOLES.find((c) => featureKey(c.feature) === key)!
const transformOf = (key: string) => TRANSFORMS.find((t) => featureKey(t.feature) === key)!
const features = computed<StepFeatures>(() => ({
  'console-in': consoleOf(stepFeatures.value['console-in']).feature,
  'transform': transformOf(stepFeatures.value.transform).feature,
  'console-out': consoleOf(stepFeatures.value['console-out']).feature,
}))
const featureWords = (step: FeatureStep) => (step === 'transform' ? transformOf(stepFeatures.value.transform) : consoleOf(stepFeatures.value[step])).label
// Experiment #7: the workspace this Designer works in (when opened from one of its pages in this
// tab), and the Definition versions it may use besides its samples: those made there, and those
// Orbit provides. Fixed for this visit; Definitions are made in their own place, not here.
const workspace = designerWorkspace(safeDestination(useRoute().query.back), lastWorkspace())
provide(DESIGNER_WORKSPACE, workspace)
const offered = offeredIn(workspace, workspace ? shelfOf(workspace.id).made : [])
const runsIn = workspaceIn(workspace)
const requested = requestedOutput(useRoute().query.output, offered)
/** How this workflow's Transform starts: its own Mapping, applied. */
const startConfig = initialConfiguration(offered, preset.mapping)
const config = shallowRef<Configuration>(startConfig)
/** The design's connections: which step hands on to which. Only the Record's path runs. */
const connections = shallowRef<readonly Connection[]>(preset.connections)
const shown = shallowRef<FlowRun>({ path: [], steps: {} })
const runs = shallowRef<RunRecord[]>([])
const ranWith = ref('')
const runNumber = ref(0)

/** What the chosen Record is pinned to: Record A's chosen pin, or a Candidate's own Definition version. */
/** The Record's data, readable in its inspector when it's an object; otherwise only as JSON, to fix. */
const recordData = computed(() => {
  const record = parseRecordData(recordText.value)
  return 'data' in record && typeof record.data === 'object' && record.data !== null && !Array.isArray(record.data) ? record.data as Record<string, unknown> : null
})
const editJson = ref(false)
const pinnedShape = computed(() => DEFINITIONS.find((d) => d.id === pin.value.ref.id && d.version === pin.value.ref.version) ?? null)
const recordQuery = ref('')
const pin = computed(() => PINS.find((p) => p.key === pinKey.value) ?? { key: currentRecord.value.id, ref: currentRecord.value.definition, note: currentRecord.value.note, example: undefined })
const parsed = computed(() => parseRecordData(recordText.value))
/** The applied Mapping version; null while the Transform isn't configured (Mission #55B). */
const appliedMapping = computed(() => appliedOf(config.value))
const label = (ref: DefinitionRef) => labelOf(config.value, ref)
/**
 * Exactly the version named, as a run in this workspace resolves it (scopeOf: the boundary's own
 * resolver, over the versions runs here use). Apply, the preview and runs all resolve this way.
 */
const scope = computed(() => scopeOf(config.value, runsIn))
const resolve = (ref: DefinitionRef) => scope.value.resolve(ref)
/** The contracts connections are judged by: Record A's pinned Definition and the applied Mapping's. */
const contracts = computed<Contracts>(() => ({
  record: pin.value.ref,
  recordName: currentRecord.value.name,
  transform: appliedMapping.value ? { reads: appliedMapping.value.from, makes: appliedMapping.value.to } : null,
  // Resolved and named exactly as this workspace's runs resolve them (scopeOf): what can't be resolved
  // here is never judged compatible, and another workspace's version is never named.
  resolve,
  label: (ref: DefinitionRef) => scope.value.label(ref),
  features: features.value,
  featureLabel: featureWords,
}))
const path = computed(() => pathOf(connections.value))
/** Each connection's status (compatible, incompatible, pending), from the whole graph as it is now: never stored. */
const statuses = computed(() => connectionStatuses(connections.value, contracts.value))
// What a run depends on. The draft isn't part of it: runs use the applied versions.
const snapshot = computed(() => JSON.stringify([selectedRecord.value, pinKey.value, recordText.value, stepFeatures.value, config.value.mapping, connections.value.map(connectionKey)]))
const stale = computed(() => snapshot.value !== ranWith.value)

// --- The draft: edited freely, previewed, and only applied on purpose ---
// "Use in the Designer" asks for one exact version: it starts as the draft's output, unapplied.
const draft = shallowRef<TransformDraft>(requested && preset === SIMPLE ? requestedDraft(requested) : draftFrom(config.value))
/** The requested version as the draft's output, with only the mappings that fit it (switching.ts). */
function requestedDraft(output: DefinitionRef): TransformDraft {
  const next: TransformDraft = { ...draftFrom(config.value), use: 'catalogue', catalogue: output }
  // At setup, before the review exists: read as the step's Transform version reads.
  return reconcile(next, inputIn(next, scope.value).definition, outputOf(config.value, next, scope.value).definition, readingOf(features.value.transform, resolve))
}
const history = shallowRef<TransformDraft[]>([])
let lastEdit = 0
/** Every change to the draft can be undone. Typing in one box counts as one change. */
function setDraft(next: TransformDraft, coalesce = true) {
  const now = Date.now()
  if (!coalesce || now - lastEdit > 800 || !history.value.length) history.value = [...history.value, draft.value].slice(-50)
  lastEdit = coalesce ? now : 0
  draft.value = next
}
function undo() {
  const previous = history.value.at(-1)
  if (!previous) return
  history.value = history.value.slice(0, -1)
  lastEdit = 0
  draft.value = previous
}
/**
 * Whether the draft may be applied, and why not: the one authoritative assessment (config.ts), made
 * with the Transform version this step invokes. Every surface's review, problems and Apply
 * availability come from it, and Apply itself enforces it again (applyConfiguration).
 */
const step = computed<ApplyContext>(() => ({ feature: features.value.transform, workspaceId: runsIn }))
/** Everything the inspector and Mapping Studio show, derived in one place (view.ts). */
const view = computed(() => transformView(config.value, draft.value, step.value, recordText.value, currentRecord.value.name))
const assessment = computed(() => view.value.assessment)
const target = computed(() => view.value.target)
const structure = computed(() => view.value.structure)
/** What the draft reads: Definition A · v1 unless another was chosen in Structure. */
const input = computed(() => view.value.input)
// Review, preview and the source picker follow the Transform version this step invokes.
provide(READING, computed(() => view.value.reading))
// Whose data the previews show: the chosen Record.
provide(RECORD_NAME, computed(() => currentRecord.value.name))
const example = computed(() => view.value.example)
const review = computed(() => view.value.review)
const output = computed(() => view.value.output)
/**
 * The applied Mapping, previewed the same way with the same Record A (Mapping Studio's Preview
 * shows it beside the draft's). A preview, never a run: runs are what made the evidence.
 */
const applied = computed<AppliedPreview | null>(() => appliedPreview(config.value, step.value, recordText.value, currentRecord.value.name))
const plan = computed(() => view.value.plan)
/** What the step's Transform version refuses of the complete draft (its pre-run check), in words. */
const boundary = computed(() => view.value.boundary)
/**
 * Apply, from every surface: the authoritative operation decides (view.ts, applyDraft), with the same
 * assessment every surface shows. A refused draft changes nothing: the applied configuration, its
 * versions and the draft stay as they are.
 */
function apply() {
  const next = applyDraft(config.value, draft.value, step.value)
  if (!next) return
  config.value = next.config
  setDraft(next.draft, false)
}

// Discard and Start over reset the draft on purpose. When that would lose work someone wrote
// (session.ts, draftLoses), they ask first, with the same dialog as leaving; otherwise they just
// happen. Either way the draft's reset can be undone.
interface Reset { readonly title: string; readonly intro: string; readonly confirm: string; readonly losing: readonly string[]; readonly act: () => void }
const resetting = shallowRef<Reset | null>(null)
function resetAfterAsking(reset: Reset) {
  if (reset.losing.length) resetting.value = reset
  else reset.act()
}
function confirmReset() {
  const act = resetting.value?.act
  resetting.value = null
  act?.()
}
/** A run needs something to run: Record A has to hand on to a step. */
const canRun = computed(() => !('error' in parsed.value) && path.value.length > 1)
function run() {
  const record = parsed.value
  if ('error' in record || !canRun.value) return
  // Runs use the applied versions only. Running never makes one (only apply does). What runs is
  // Record A's path through the connections, and nothing else on the canvas.
  const applied = config.value
  shown.value = runFlow(
    placeIn({
      definitions: allDefinitions(applied),
      records: [{ id: selectedRecord.value, workspaceId: WORKSPACE, definition: pin.value.ref, data: record.data as Data }],
      mappings: applied.mappings,
    }, runsIn),
    connections.value,
    { features: features.value, mapping: applied.mapping, workspaceId: runsIn, record: selectedRecord.value },
  )
  ranWith.value = snapshot.value
  runNumber.value++
  const evidence = shown.value.steps.transform?.evidence
  const used = evidence?.mapping ? findMapping(applied, evidence.mapping) : null
  runs.value = [...runs.value, Object.freeze({ number: runNumber.value, outcome: evidence?.outcome ?? null, feature: evidence?.feature ?? null, mapping: evidence?.mapping ?? null, output: used?.to ?? null, path: shown.value.path, recordName: currentRecord.value.name })]
}

const connectionsChanged = computed(() => connections.value.map(connectionKey).join() !== preset.connections.map(connectionKey).join())
const recordsChanged = computed(() => JSON.stringify(recordStates.value) !== JSON.stringify(initialRecords()))
function startOver() {
  const to = { ...draftFrom(startConfig), local: draft.value.local }
  const record = recordsChanged.value ? ['Your edits to the Records'] : []
  const versions = JSON.stringify(stepFeatures.value) !== JSON.stringify(preset.features) ? ['The Feature versions you chose for its steps'] : []
  resetAfterAsking({
    title: 'Start over?', intro: 'The Records, the Feature versions, the connections and the Transform’s draft go back to how this workflow started. Applied versions stay. Starting over forgets:', confirm: 'Start over',
    losing: [...record, ...versions, ...(connectionsChanged.value ? ['Your connections'] : []), ...draftLoses(draft.value, to)],
    act: () => {
      recordStates.value = initialRecords()
      selectedRecord.value = preset.record
      stepFeatures.value = { ...preset.features }
      connections.value = preset.connections
      setDraft(to, false)
    },
  })
}

run()

// --- The canvas ---
// Where this workflow's steps are first drawn (workflows.ts); moved freely after that, and kept.
const nodes = ref<Node[]>(initialNodes(path.value, preset.layout, currentRecord.value.name))
const flow = shallowRef<VueFlowInstance>()
/** The arrow that's selected (to remove with Delete), kept here: the arrows are drawn from the connections. */
const selectedEdge = ref<string | null>(null)
const edges = computed(() => drawEdges(connections.value, shown.value, statuses.value, currentRecord.value.name).map((e) => ({ ...e, selected: e.id === selectedEdge.value })))
/** The selected arrow, when it doesn't fit or its input isn't known: said in full where the hint sits, with what can be done. */
/** The arrow under the pointer, and the arrow with keyboard focus: why one doesn't fit is shown for them too. */
const hoveredEdge = ref<string | null>(null)
const focusedEdge = ref<string | null>(null)
/**
 * The arrow whose explanation is shown: the selected one, with what can be done about it; otherwise
 * one that's hovered or focused, with why only (it goes when the pointer or focus does, so it offers
 * no actions: selecting the arrow does). Only an arrow that doesn't fit, or whose input isn't known.
 */
const selectedStatus = computed(() => {
  const selected = !!selectedEdge.value && statuses.value.get(selectedEdge.value)?.kind !== 'compatible'
  const key = selected ? selectedEdge.value : focusedEdge.value ?? hoveredEdge.value
  const status = key ? statuses.value.get(key) : undefined
  if (!key || !status || status.kind === 'compatible') return null
  const [source, target] = key.split('->') as [StepId, StepId]
  return { key, source, target, status, selected }
})
function arrowFocus(event: FocusEvent) {
  const id = (event.target as Element | null)?.closest?.('.vue-flow__edge')?.getAttribute('data-id') ?? null
  focusedEdge.value = event.type === 'focusin' ? id : null
}
onMounted(() => { document.addEventListener('focusin', arrowFocus); document.addEventListener('focusout', arrowFocus) })
onBeforeUnmount(() => { document.removeEventListener('focusin', arrowFocus); document.removeEventListener('focusout', arrowFocus) })
// A node's name says its place on the path, which follows the connections.
watch([path, () => currentRecord.value.name], ([p, name]) => (nodes.value = nodes.value.map((n) => ({ ...n, ariaLabel: nodeLabel(n.id as StepId, p, name) }))))

// Connecting, moving a connection's end, and disconnecting. Each is checked (flow.ts) before it
// changes anything; a refusal says why, briefly, where the hint sits. Nothing else changes: no
// contract, Mapping or configuration is touched by connecting or disconnecting.
const refusal = ref<string | null>(null)
let refusalTimer: ReturnType<typeof setTimeout> | undefined
function refuse(reason: string) {
  refusal.value = reason
  clearTimeout(refusalTimer)
  refusalTimer = setTimeout(() => (refusal.value = null), 6000)
}
onBeforeUnmount(() => clearTimeout(refusalTimer))
const connecting = ref(false)
/**
 * How forgiving a grab is, kept about the same on screen at any zoom (the canvas library measures
 * in canvas units, which shrink as you zoom out): a dot answers about 32px around it, and a dragged
 * connection snaps to a dot within ~32px. An arrow's end answers up to ~36px out from where it meets
 * its step, but never more than 40 canvas units, so the two ends of an arrow between steps at their
 * usual spacing (80 apart) never overlap.
 */
const zoom = ref(1)
const grip = computed(() => {
  const z = zoom.value
  return {
    dot: Math.min(30, Math.max(6, (32 / z - 6) / 2)),
    arrowEnd: Math.min(20, Math.max(14, 18 / z)),
    snap: Math.min(80, Math.max(28, 32 / z)),
  }
})
/** The connection whose end is being moved, if any: it doesn't count against its own new place. */
let moving: Connection | undefined
const asConnection = (c: { source: string; target: string }): Connection => ({ source: c.source as StepId, target: c.target as StepId })
const verdict = (c: Connection) => checkConnection(connections.value, c, contracts.value, moving)
/**
 * For the canvas library, which also asks about the arrows it's given: an existing connection is
 * always drawn (one that stopped fitting is drawn as a problem, never hidden); a new one must fit.
 */
const isValidConnection = (c: { source: string; target: string }) =>
  connections.value.some((x) => connectionKey(x) === connectionKey(asConnection(c))) || verdict(asConnection(c)).ok

/**
 * The connections after a change. Made as intended even when what arrives doesn't fit (or isn't
 * known yet): that arrow is then selected, so why, and what can be done, is said straight away.
 */
function made(next: readonly Connection[], changed: Connection) {
  connections.value = next
  refusal.value = null
  if (statuses.value.get(connectionKey(changed))?.kind !== 'compatible') selectedEdge.value = connectionKey(changed)
}
function connect(c: FlowConnection) {
  const candidate = asConnection(c)
  if (connections.value.some((x) => connectionKey(x) === connectionKey(candidate))) return
  const result = verdict(candidate)
  if (result.ok) made([...connections.value, candidate], candidate)
  else refuse(result.reason)
}
/** The step under where a gesture ended, if any (a drop anywhere on a step counts, not only on its dot). */
function stepAt(event: MouseEvent | TouchEvent): StepId | undefined {
  const point = 'changedTouches' in event ? event.changedTouches[0] : event
  if (!point) return undefined
  return document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>('.vue-flow__node')?.dataset.id as StepId | undefined
}
/**
 * A connection dropped on a step: made if it fits (when it wasn't already), or refused with why.
 * The library also ends a moved arrow's end here, just before reconnectEnd. That one is left to
 * reconnectEnd: taken here as well, the connection being moved would be added a second time.
 */
function connectEnd({ event, connectionState }: ConnectEndEvent) {
  connecting.value = false
  if (moving) return
  if (connectionState.isValid || !connectionState.fromNode || !event) return
  const from = connectionState.fromNode.id as StepId
  const to = (connectionState.toNode?.id as StepId | undefined) ?? stepAt(event)
  if (!to || to === from) return
  const candidate = connectionState.fromHandle?.type === 'target' ? { source: to, target: from } : { source: from, target: to }
  const result = verdict(candidate)
  if (result.ok) made([...connections.value, candidate], candidate)
  else refuse(result.reason)
}
function reconnectStart(edge: { source: string; target: string }) {
  moving = asConnection(edge)
  connecting.value = true
}
function reconnect({ edge, connection }: EdgeReconnectEvent) {
  const old = asConnection(edge)
  const next = asConnection(connection)
  const result = verdict(next)
  if (!result.ok) return refuse(result.reason)
  made(connections.value.map((c) => (connectionKey(c) === connectionKey(old) ? next : c)), next)
}
/** Dropped away from any step: the connection is removed. Dropped on one that can't take it: kept, and why. */
function reconnectEnd({ event, edge, connectionState }: EdgeReconnectEndEvent) {
  const old = moving
  moving = undefined
  connecting.value = false
  if (connectionState.isValid || !old) return
  const to = (connectionState.toNode?.id as StepId | undefined) ?? (event ? stepAt(event) : undefined)
  if (!to) return disconnect([edge])
  if (to === old.source || to === old.target) return
  const keepSource = connectionState.fromHandle?.type === 'source'
  const next = keepSource ? { source: old.source, target: to } : { source: to, target: old.target }
  const result = checkConnection(connections.value, next, contracts.value, old)
  if (result.ok) made(connections.value.map((c) => (connectionKey(c) === connectionKey(old) ? next : c)), next)
  else refuse(result.reason)
}
function disconnect(removed: readonly { id: string }[]) {
  const ids = new Set(removed.map((e) => e.id))
  connections.value = connections.value.filter((c) => !ids.has(connectionKey(c)))
  if (selectedEdge.value && ids.has(selectedEdge.value)) selectedEdge.value = null
}
/**
 * From the keyboard: Tab to an arrow, then Delete (or Backspace) removes it, and Enter (or Space)
 * selects it, as a click does. The canvas library's own key handling on an arrow never fires (it
 * binds "onKeyDown" on an SVG element, which listens for no real event; its tabIndex likewise does
 * nothing, hence the tabindex given in graph.ts), so the page handles both. An arrow that doesn't
 * fit, or whose input isn't known, then explains itself; focus moves to what can be done about it,
 * and Escape there comes back to the arrow.
 */
function focusedArrowKeys(event: KeyboardEvent) {
  if (!active.value) return
  const arrow = (event.target as Element | null)?.closest?.('.vue-flow__edge')
  const id = arrow?.getAttribute('data-id')
  if (!id) return
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault()
    selectedEdge.value = id
    nextTick(() => document.querySelector<HTMLElement>('[data-connection-detail] button')?.focus())
    return
  }
  if (event.key !== 'Delete' && event.key !== 'Backspace') return
  event.preventDefault()
  disconnect([{ id }])
  // Focus stays where you were: on the step the arrow came from.
  const source = id.split('->')[0]
  nextTick(() => document.querySelector<HTMLElement>(`.vue-flow__node[data-id="${source}"]`)?.focus())
}
onMounted(() => document.addEventListener('keydown', focusedArrowKeys))
onBeforeUnmount(() => document.removeEventListener('keydown', focusedArrowKeys))
/** Leaving an arrow's explanation from the keyboard: back to the arrow it's about. */
function closeArrowDetail() {
  const id = selectedEdge.value
  selectedEdge.value = null
  if (id) nextTick(() => document.querySelector<HTMLElement>(`.vue-flow__edge[data-id="${CSS.escape(id)}"]`)?.focus())
}
/** Selecting an arrow, and removing it (Delete or Backspace once it's selected). */
function edgesChange(changeset: EdgeChangeset) {
  const changes = changeset.toArray()
  for (const c of changes) {
    if (c.type === 'select') selectedEdge.value = c.selected ? c.id : selectedEdge.value === c.id ? null : selectedEdge.value
  }
  const removed = changes.filter((c) => c.type === 'remove')
  if (removed.length) disconnect(removed)
}

const selectedId = computed(() => nodes.value.find((n) => n.selected)?.id as StepId | undefined)
const select = (id: StepId | undefined) => (nodes.value = nodes.value.map((n) => ({ ...n, selected: n.id === id })))
/** Never enlarged past 100%: four nodes shouldn't be blown up just because there's room. */
const FIT = { padding: { x: '48px', top: '104px', bottom: '64px' }, maxZoom: 1 } as const
const small = () => !window.matchMedia('(min-width: 1024px)').matches
function fit() {
  if (!small()) return flow.value?.fitView({ ...FIT, duration: 250 })
  // Phones: the whole chain, fitted to 390px, is too small to read. Show the selected step (or the
  // start of the chain) at a readable size instead, above the sheet when one is open; the rest
  // is a swipe away. Transform's sheet covers nearly all of it (editing comes first): leave it be.
  const ids = selectedId.value ? [selectedId.value] : ['record', 'console-in']
  // Above the sheet as it actually is (its height depends on its content), below the toolbar.
  const sheetTop = selectedId.value ? document.querySelector('aside[data-floating-surface]')?.getBoundingClientRect().top : undefined
  const bottom = sheetTop ? Math.round(innerHeight - sheetTop + 12) : 24
  const padding: Padding = { x: '24px', top: '80px', bottom: `${bottom}px` }
  return flow.value?.fitView({ nodes: ids.map((id) => ({ id })), padding, minZoom: 0.45, maxZoom: 0.9, duration: 250 })
}
function resetLayout() {
  nodes.value = resetPositions(nodes.value, preset.layout)
  nextTick(fit)
}

/**
 * The Record's configuration now: its data as typed against the exact version it's pinned to (the
 * boundary's own validate, resolved as runs here resolve). Only what's worth saying on its card.
 */
const recordStatus = computed<StepView['config']>(() => {
  const record = parsed.value
  if ('error' in record) return { label: 'Its data isn’t valid JSON', tone: 'problem' }
  const definition = resolve(pin.value.ref)
  if (!definition) return { label: 'Its Definition can’t be found here', tone: 'problem' }
  if (validate(definition, record.data, resolve).length) return { label: `Its data doesn’t fit ${definitionLabel(pin.value.ref)}`, tone: 'problem' }
  return pinKey.value === pinOf(selectedRecord.value) ? null : { label: 'Pinned to a different Definition', tone: 'info' }
})
/**
 * The Transform's applied configuration now, as the version the step invokes would judge it before
 * running (the boundary's own checks: contractCompatibility, mappingCompatibility). Apart from any
 * run: an earlier success says nothing about this.
 */
const transformStatus = computed<StepView['config']>(() => {
  const feature = features.value.transform
  // Not configured: a state of its own, not a problem; and whether a draft is under way.
  const mapping = appliedMapping.value
  if (!mapping || !config.value.output) return { label: plan.value.changes ? 'Not configured · unapplied changes' : 'Not configured', tone: 'todo' }
  const input = resolve(mapping.from)
  const output = resolve(config.value.output)
  if (!input || !output) return { label: 'A contract it uses can’t be found here', tone: 'problem' }
  if ([...contractCompatibility(feature, input), ...contractCompatibility(feature, output, 'output')].length) return { label: `${featureWords('transform')} can’t take these contracts`, tone: 'problem' }
  if (mappingCompatibility(feature, mapping, input, output, resolve).length) return { label: `${featureWords('transform')} would refuse this Mapping`, tone: 'problem' }
  return plan.value.changes ? { label: 'Unapplied changes', tone: 'info' } : null
})

/** The shown run's result for a node: null for Record A, and for a step that run didn't invoke. */
const stepOf = (id: StepId): Step => (id === 'record' ? null : shown.value.steps[id] ?? null)
/** The status of the connection into a step (none when nothing is connected into it). */
const statusInto = (id: StepId) => {
  const into = connections.value.find((c) => c.target === id)
  return into ? statuses.value.get(connectionKey(into)) ?? null : null
}
/**
 * What arrives at a step, for its card, when it doesn't fit or isn't known yet: a few words, and why
 * in full. The Transform says what it receives (what it reads is on the card already); a Console
 * says what it can't take.
 */
const inputInto = (id: StepId): StepView['input'] => {
  const status = statusInto(id)
  if (!status || status.kind === 'compatible') return null
  // Into an unconfigured Transform: its own "Not configured" line says it; no second line for it.
  if (status.kind === 'pending' && status.notConfigured && id === 'transform') return null
  if (status.kind === 'pending') return { kind: 'pending', label: 'Input not known yet', reason: status.reason }
  const what = scope.value.label(status.receives)
  if (status.unresolved) return { kind: 'incompatible', label: `${what} not found here`, reason: status.reason }
  return { kind: 'incompatible', label: id === 'transform' ? `Receives ${what}` : `Can’t take ${what}`, reason: status.reason }
}
/**
 * Whether everything before a step on the path fits, so a run could reach it. A Console still says
 * what it would observe when something before it doesn't fit (compatibility is judged connection by
 * connection), but never that it observes it: a run stops at the first step it refuses.
 */
const reachable = (id: StepId) => {
  const p = path.value
  const at = p.indexOf(id)
  return at > 0 && p.slice(0, at + 1).every((step, i) => i === 0 || statusInto(step)?.kind === 'compatible')
}

const views = computed<Record<StepId, StepView>>(() => {
  const outcome = (id: StepId): StepView['outcome'] => {
    const step = stepOf(id)
    if (!step) return { label: 'Not invoked', tone: 'none' }
    const kind = step.evidence.outcome.kind
    return { label: outcomeLabel(step.evidence.outcome), tone: kind === 'succeeded' ? 'ok' : kind === 'failed' ? 'bad' : 'warn' }
  }
  const p = path.value
  const known = handsOn(connections.value, contracts.value)
  const count = (n: number) => (n === 1 ? '1 property' : `${n} properties`)
  // The exact version, briefly, as the inspector's header says it; the full identity on hover.
  const versionWords = (f: FeatureRef & { readonly provisional?: true }) => `Feature v${f.version}${f.provisional ? ' (provisional)' : ''}`
  // A Console: what it observes (what reaches it along the path), and that it hands it on unchanged.
  const consoleView = (step: 'console-in' | 'console-out'): StepView => {
    const observes = p.includes(step) ? known.get(step) : undefined
    return {
      badge: stepBadge(step, p), icon: 'eye', title: stepTitle(step),
      flow: { text: !observes ? 'Nothing arrives yet' : reachable(step) ? `Observes ${scope.value.label(observes)}` : `Would observe ${scope.value.label(observes)}` },
      // Never that anything passed: it can't take what arrives, or a step before it can't take its own.
      detail: !observes || reachable(step) ? 'Hands it on unchanged'
        : statusInto(step)?.kind !== 'compatible' ? 'Nothing passes while it can’t take its input' : 'Nothing reaches it while a step before it can’t take its input',
      meta: versionWords(features.value[step]), metaTitle: `${featureWords(step)} · ${stepFeatures.value[step]}`,
      config: features.value[step].id.startsWith('orbit.') ? null : { label: 'Misbehaving on purpose', tone: 'info' },
      input: inputInto(step), outcome: outcome(step), stale: stale.value,
    }
  }
  const pinned = resolve(pin.value.ref)
  const mapping = appliedMapping.value
  const output = config.value.output ? resolve(config.value.output) : null
  const mapped = output && mapping ? output.fields.filter((f) => mapping.properties.some((m) => m.name === f.name)).length : 0
  // Unconfigured: what arrives, when known, and an output nobody has chosen yet.
  const arrivingRef = arrivingAtTransform.value.ref
  const transformFlow = mapping && config.value.output
    ? { from: label(mapping.from), to: label(config.value.output) }
    : { from: arrivingRef ? scope.value.label(arrivingRef) : 'Nothing known arrives', to: 'Unknown output' }
  const mappingWords = config.value.mapping ? `Mapping v${config.value.mapping.version}` : 'no Mapping'
  return {
    'record': {
      badge: stepBadge('record', p), icon: 'record', title: currentRecord.value.name,
      // As this workspace may see it: a version it can't resolve is named by its identity only.
      flow: { text: scope.value.label(pin.value.ref) }, detail: pinned ? count(pinned.fields.length) : null,
      meta: 'Record · in memory', config: recordStatus.value, input: null, outcome: null, stale: false,
    },
    'console-in': consoleView('console-in'),
    'transform': {
      badge: stepBadge('transform', p), icon: 'transform', title: stepTitle('transform'),
      flow: transformFlow,
      detail: output ? `${mapped} of ${count(output.fields.length)} mapped` : null,
      meta: `${versionWords(features.value.transform)} · ${mappingWords}`,
      metaTitle: `${featureWords('transform')} · ${stepFeatures.value.transform} · ${mappingWords}`,
      config: transformStatus.value, input: inputInto('transform'), outcome: outcome('transform'), stale: stale.value,
    },
    'console-out': consoleView('console-out'),
  }
})

// --- The inspector ---
// It floats over the canvas, so opening or closing it never resizes it and never moves a node.
// The one deliberate exception: a step you select that would sit underneath is brought into view
// by panning, without zooming, on wide screens; on phones, where it's a sheet, the selected step is
// fitted above the sheet. Nothing is edited in it: editing the Transform is Mapping Studio's.

// --- Mapping Studio (Phase 4.5A) ---
// Its own view, over the Designer rather than instead of it: this page stays as it is underneath
// (the canvas, positions, connections, Feature versions, runs and the draft), so going there and
// back loses nothing and applies nothing. Where you are is in the address (?studio=mapping), so the
// browser's Back returns to the canvas too. Leaving Orbit from the Studio is guarded as from here.
const route = useRoute()
const router = useRouter()
const studio = computed(() => route.query.studio === 'mapping')
useHead({ title: () => (studio.value ? 'Mapping Studio (experiment) · Orbit' : 'Spatial designer (experiment) · Orbit') })
let pushed = false
/** Where the Studio opens (a segment, or a property's editor), and the inspector row it was opened from. */
const studioStart = shallowRef<StudioOpening | null>(null)
let studioOrigin: string | null = null
function openStudio(at: StudioOpening | null = null) {
  studioStart.value = at
  studioOrigin = at?.property ?? null
  pushed = true
  router.push({ query: { ...route.query, studio: 'mapping' } })
}
function closeStudio() {
  if (pushed) {
    pushed = false
    return router.back()
  }
  const { studio: _, ...rest } = route.query
  router.replace({ query: rest })
}
// Back on the canvas: focus returns to where the Studio was opened from (a property's row, or the pencil).
watch(studio, (open) => {
  if (open || !active.value) return
  nextTick(() => {
    const row = studioOrigin === null ? null : document.querySelector<HTMLElement>(`[data-property-row="${CSS.escape(studioOrigin)}"]`)
    ;(row ?? document.querySelector<HTMLElement>('[data-edit-mapping]'))?.focus()
  })
})
/** Cancel discards the draft on purpose (asking first when that loses work), then returns. */
function cancelStudio() {
  const to = draftFrom(config.value)
  resetAfterAsking({
    title: 'Cancel your changes?', intro: 'The Mapping goes back to what’s applied. Cancelling forgets:', confirm: 'Discard changes',
    losing: draftLoses(draft.value, to, config.value.mappings), act: () => { setDraft(to, false); closeStudio() },
  })
}
const inspector = ref<HTMLElement>()
function closeInspector() {
  const id = selectedId.value
  select(undefined)
  if (id) nextTick(() => document.querySelector<HTMLElement>(`.vue-flow__node[data-id="${id}"]`)?.focus())
}
/** Pans (never zooms) so the selected step isn't hidden under a floating surface. */
function reveal(id: StepId) {
  if (small() || !flow.value) return
  requestAnimationFrame(() => {
    const node = document.querySelector(`.vue-flow__node[data-id="${id}"]`)?.getBoundingClientRect()
    const surface = document.querySelector('[data-floating-surface]')?.getBoundingClientRect()
    if (!node || !surface || !flow.value) return
    const margin = 24
    const overlap = node.right + margin - surface.left
    if (overlap <= 0) return
    const shift = Math.min(overlap, node.left - margin)
    if (shift <= 0) return
    const viewport = flow.value.getViewport()
    flow.value.setViewport({ ...viewport, x: viewport.x - shift }, { duration: 300 })
  })
}
watch(selectedId, (id) => {
  if (!id) return
  if (small()) nextTick(() => requestAnimationFrame(() => fit()))
  else nextTick(() => reveal(id))
})
const panelTitle = computed(() => (selectedId.value ? views.value[selectedId.value] : null))
const runLabel = computed(() => `Run ${runNumber.value}${stale.value ? ' · the setup has changed since' : ''}`)
const descriptions: Record<StepId, string> = {
  'record': workspace
    ? `The in-memory Record the flow starts from: sample data, placed in ${workspace.name} for this tab’s runs only.`
    : 'The in-memory Record the flow starts from.',
  'console-in': 'Shows what arrives, and passes it on unchanged.',
  'transform': 'Builds a new Value, property by property, from the one it receives.',
  'console-out': 'Shows what arrives, and passes it on unchanged.',
}
/** The shown run as a whole, never better than it went: it stopped where a step didn't succeed. */
const runWords = computed(() => {
  const outcome = flowOutcome(shown.value)
  // Where, and how (not attempted, or failed); why in full is that step's own evidence, in its inspector.
  if (outcome.kind === 'stopped') {
    const how = shown.value.steps[outcome.at]?.evidence.outcome
    return `Run ${runNumber.value} stopped at ${stepTitle(outcome.at)}${how ? ` · ${outcomeLabel(how).toLowerCase()}` : ''}`
  }
  if (outcome.kind === 'nothing') return `Nothing ran in run ${runNumber.value}`
  return `Up to date · run ${runNumber.value}`
})
const toolbarStatus = computed(() => {
  if ('error' in parsed.value) return `Fix ${currentRecord.value.name}’s data to run`
  if (path.value.length < 2) return `Connect ${currentRecord.value.name} to a step to run`
  return stale.value ? `Changed since run ${runNumber.value}` : runWords.value
})
const showHint = ref(true)
// Where "back" goes: the place you came from (the workspace's Workflows place), when it's a path
// within Orbit (safeDestination; it grants nothing, the page is authorized as usual), else Orbit.
const back = computed(() => safeDestination(useRoute().query.back))

// --- Leaving ---
// Everything here lives in memory only, applied versions included. Leaving with work in it asks
// first (Stay in Designer / Leave and discard); an untouched playground just leaves. One guard
// covers every way out inside Orbit (the back action, List view, the browser's back button); a
// reload or closing the tab gets the browser's own question, only when there's work to lose.
// Every Record's edits count, whichever is chosen; choosing one isn't work.
const START = { pinKey: '', recordText: JSON.stringify(initialRecords()), features: preset.features } as const
const ownRisk = computed(() => [
  ...workAtRisk({ pinKey: '', recordText: JSON.stringify(recordStates.value), features: stepFeatures.value, config: config.value, unapplied: plan.value.changes }, START, startConfig),
  ...(connectionsChanged.value ? ['Your connections'] : []),
])
// Leaving Orbit leaves every workflow: the page gathers each one's work (DesignerWorkflows.vue).
const workflowRisk = inject<WorkflowRisk | null>(WORKFLOW_RISK, null)
const atRisk = computed(() => [...ownRisk.value, ...(workflowRisk?.others(preset.id) ?? [])])
workflowRisk?.set(preset.id, () => ownRisk.value)
onBeforeUnmount(() => workflowRisk?.set(preset.id, null))
const leaving = ref<string | null>(null)
let discardConfirmed = false
onBeforeRouteLeave((to) => {
  if (!active.value || discardConfirmed || !atRisk.value.length) return true
  leaving.value = to.fullPath
  return false
})
function stay() {
  leaving.value = null
  nextTick(() => document.querySelector<HTMLElement>('header a')?.focus())
}
function leave() {
  const to = leaving.value
  discardConfirmed = true
  leaving.value = null
  if (to) navigateTo(to)
}
function onBeforeUnload(event: BeforeUnloadEvent) {
  if (discardConfirmed || !ownRisk.value.length) return
  event.preventDefault()
  event.returnValue = ''
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
// Arriving with a requested version: Mapping Studio's General, where that choice shows.
onMounted(() => {
  if (requested) nextTick(() => { select('transform'); openStudio({ segment: 'general' }) })
  // Arriving in Mapping Studio: the Transform is what it's about, so that's where the way back leads.
  if (studio.value) nextTick(() => select('transform'))
})
onBeforeUnmount(() => window.removeEventListener('beforeunload', onBeforeUnload))

// --- Feature versions: a development-only control (FeatureVersions.vue), apart from the inspectors.
// A step's version changes only when someone pins another there; nothing upgrades on its own.
const versionsOpen = ref(false)
const option = (c: { feature: FeatureRef; label: string }) => ({ key: featureKey(c.feature), label: c.label })
const consoleGroups = [
  { label: 'Orbit', options: CONSOLES.filter((c) => c.feature.id.startsWith('orbit.')).map(option) },
  { label: 'Misbehaving on purpose', options: CONSOLES.filter((c) => !c.feature.id.startsWith('orbit.')).map(option) },
]
const versionChoices = computed<VersionChoice[]>(() => (['console-in', 'transform', 'console-out'] as const).map((id) => ({
  step: id,
  name: `Step ${stepBadge(id, path.value)} · ${stepTitle(id)}`,
  groups: id === 'transform' ? [{ label: 'Orbit', options: TRANSFORMS.map(option) }] : consoleGroups,
})))
function pinVersion(step: string, key: string) {
  stepFeatures.value = { ...stepFeatures.value, [step as FeatureStep]: key }
}
// Also development only: the Definition version the Transform's Mapping reads, chosen directly, so
// the experiment can still exercise composed inputs. In the product a Transform doesn't choose its
// input (General shows it read-only, beside what reaches the step); how a Mapping comes to read
// what a connection brings is a decision not made yet, so nothing here reconciles the two. Choosing
// changes the draft only, like any edit: undoable, and applied only by Apply.
const keyOfRef = (ref: DefinitionRef) => `${ref.id}@${ref.version}`
const inputChoices = computed(() => catalogue(config.value.offered).filter((d) => resolve(d) !== null).map((d) => ({ key: keyOfRef(d), label: label(d) })))
const readsKey = computed(() => { const ref = inputIn(draft.value, scope.value).ref; return ref ? keyOfRef(ref) : '' })
function chooseInput(key: string) {
  const d = catalogue(config.value.offered).find((x) => keyOfRef(x) === key)
  if (!d || key === readsKey.value) return
  const next: TransformDraft = { ...draft.value, input: sameDefinition(d, A1) ? undefined : { id: d.id, version: d.version } }
  setDraft(reconcile(next, inputIn(next, scope.value).definition, outputOf(config.value, next, scope.value).definition, view.value.reading), false)
}

// --- What reaches the Transform along its connections, for General's Input (flow.ts) ---
// Three contracts, kept apart (contextual.ts): what arrives, what the applied Mapping reads, and
// what the draft reads. When what arrives is known and the draft doesn't read it yet, "Configure for
// …" is offered (or why it can't be): the canvas inspector, the selected arrow and General all offer
// the same one. Choosing it changes the draft only, undoably; Apply decides, as ever.
const arrivingAtTransform = computed(() => incomingTo('transform', connections.value, contracts.value))
const transformInput = computed(() => inputContracts(arriving(arrivingAtTransform.value), config.value, draft.value))
const configureOffer = computed(() => {
  const { incoming, incomingFitsDraft } = transformInput.value
  if (!incoming || incomingFitsDraft) return null
  return configureFor(config.value, draft.value, incoming, step.value)
})
/** Configure for what arrives: the draft only, as one undoable change; then Mapping Studio's General, where it shows. */
function configureInput() {
  const offer = configureOffer.value
  if (!offer?.ok) return
  setDraft(offer.draft, false)
  selectedEdge.value = null
  select('transform')
  if (!studio.value) openStudio({ segment: 'general' })
}
/**
 * An unconfigured Transform's first input follows what arrives (contextual.ts firstInput): only while
 * nothing is applied, the input wasn't chosen, and nothing is mapped yet; otherwise the draft is kept
 * and reconciling is explicit. Taking an input from what arrives isn't an edit of yours, so it isn't
 * an undo step either; nothing arriving (disconnecting) never clears it.
 */
watch([() => arrivingAtTransform.value.ref, () => config.value.mapping, () => draft.value.input === null, () => draft.value.properties.length, () => step.value.feature], () => {
  const next = firstInput(config.value, draft.value, arrivingAtTransform.value.ref, step.value)
  if (next) draft.value = next
}, { immediate: true })
const incoming = computed<IncomingView>(() => {
  const { from, ref } = arrivingAtTransform.value
  const offer = configureOffer.value
  const configure = offer ? (offer.ok ? { ok: true as const, label: offer.label } : { ok: false as const, label: offer.label, reason: offer.reason }) : null
  if (!from) return { step: null, ref, configure }
  const badge = stepBadge(from, path.value)
  const title = stepTitle(from, currentRecord.value.name)
  return { step: from === 'record' || badge === '–' ? title : `${title} · Step ${badge}`, ref, configure }
})
const control = 'rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 shadow-xs outline-none transition focus:border-accent-500 focus:ring-2 focus:ring-accent-100'
</script>

<template>
  <div class="designer relative h-dvh overflow-hidden bg-slate-50" :class="{ 'designer--connecting': connecting }" :style="{ '--designer-grip': `${grip.dot}px` }">
    <!-- Orbit's distant orbits, far behind the canvas; they never move. -->
    <div class="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
      <div class="size-[56rem] rounded-full border border-accent-100/60" />
      <div class="absolute size-[36rem] rounded-full border border-accent-secondary-100/50" />
    </div>

    <DesignerToolbar
      :inert="studio || undefined"
      :back="back"
      :status="toolbarStatus"
      :attention="plan.changes ? 'Transform has unapplied changes' : null"
      :can-run="canRun"
      :workflow="preset.id"
      :workflows="workflows"
      @switch="emit('switch', $event)"
      @run="run"
      @start-over="startOver"
      @versions="versionsOpen = true"
    />

    <div class="absolute inset-0" :inert="studio || undefined">
      <ClientOnly>
        <VueFlow
          v-model:nodes="nodes"
          :edges="edges"
          :is-valid-connection="isValidConnection"
          :connection-radius="grip.snap"
          :reconnect-radius="grip.arrowEnd"
          :delete-key-code="['Backspace', 'Delete']"
          :selection-key-code="null"
          :multi-selection-key-code="null"
          :node-drag-threshold="6"
          :zoom-on-double-click="false"
          :min-zoom="0.3"
          :max-zoom="1.75"
          fit-view
          :fit-view-options="FIT"
          aria-label="The flow, as a canvas"
          @init="flow = $event; zoom = $event.getViewport().zoom"
          @viewport-change="zoom = $event.zoom"
          @nodes-initialized="small() && fit()"
          @connect-start="connecting = true"
          @connect="connect"
          @connect-end="connectEnd"
          @reconnect-start="reconnectStart($event.edge)"
          @reconnect="reconnect"
          @reconnect-end="reconnectEnd"
          @edges-change="edgesChange"
          @edge-mouse-enter="hoveredEdge = $event.edge.id"
          @edge-mouse-leave="hoveredEdge = null"
        >
          <template #node-step="node">
            <StepNode :view="views[node.id as StepId]" :selected="node.selected" :start="node.id === 'record'" :hands-on="connections.some((c) => c.source === node.id)" />
          </template>
          <Background :gap="22" :size="1.2" pattern-color="#cbd5e1" />
          <Controls :show-interactive="false" position="bottom-left" :class="{ 'designer-controls--away': selectedId || selectedStatus }">
            <ControlButton title="Reset layout" aria-label="Reset layout" @click="resetLayout">
              <span aria-hidden="true" class="text-sm leading-none">↺</span>
            </ControlButton>
          </Controls>
          <!-- Why a connection wasn't made, briefly, where the hint sits; then it goes. -->
          <Panel position="bottom-center">
            <p role="status" aria-live="polite">
              <span v-if="refusal" class="flex items-center gap-2 rounded-full border border-red-200 bg-white/90 py-1.5 pr-1.5 pl-4 text-xs text-red-700 shadow-lg shadow-slate-900/[0.06] backdrop-blur-md">
                {{ refusal }}
                <button type="button" class="grid size-7 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="Dismiss" @click="refusal = null">✕</button>
              </span>
            </p>
            <!-- The selected arrow, when what arrives doesn't fit or isn't known: why, and what can be done -->
            <div
              v-if="selectedStatus && !refusal"
              class="flex w-[min(34rem,calc(100vw-2rem))] items-start gap-2.5 rounded-2xl border bg-white/95 py-2.5 pr-1.5 pl-3.5 text-xs shadow-lg shadow-slate-900/[0.06] backdrop-blur-md"
              :class="[selectedStatus.status.kind === 'incompatible' ? 'border-red-200' : 'border-slate-200', { 'max-lg:hidden': selectedId }]"
              role="group"
              :aria-label="`${stepTitle(selectedStatus.source, currentRecord.name)} to ${stepTitle(selectedStatus.target)}`"
              :data-connection-detail="selectedStatus.status.kind"
              :data-connection-selected="selectedStatus.selected || undefined"
              @keydown.escape.stop="closeArrowDetail"
            >
              <DesignerIcon :name="selectedStatus.status.kind === 'incompatible' ? 'error' : 'clock'" class="mt-0.5 size-4 shrink-0" :class="selectedStatus.status.kind === 'incompatible' ? 'text-red-600' : 'text-slate-400'" />
              <div class="min-w-0 flex-1">
                <p class="font-medium text-slate-800">{{ selectedStatus.status.kind === 'pending' ? 'Not known yet' : selectedStatus.status.unresolved ? 'Not found here' : 'Doesn’t fit' }}</p>
                <p class="mt-0.5 [overflow-wrap:anywhere] text-slate-600">{{ selectedStatus.status.reason }}</p>
                <p v-if="!selectedStatus.selected" class="mt-1 text-slate-500" data-connection-preview>Select the arrow, or press Enter on it, for what you can do.</p>
                <p v-if="selectedStatus.selected && selectedStatus.target === 'transform' && configureOffer && !configureOffer.ok" class="mt-1 [overflow-wrap:anywhere] text-slate-500" data-configure-unavailable>{{ configureOffer.reason }}</p>
                <div v-if="selectedStatus.selected" class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <button v-if="selectedStatus.target === 'transform' && configureOffer?.ok" type="button" class="rounded-2xl bg-accent-600 px-3 py-1 text-left font-medium text-white transition hover:bg-accent-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2" data-configure-input @click="configureInput">Configure for {{ configureOffer.label }}</button>
                  <button type="button" class="link" data-disconnect @click="disconnect([{ id: selectedStatus.key }])">Disconnect</button>
                </div>
              </div>
              <button v-if="selectedStatus.selected" type="button" class="grid size-7 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="Close" @click="closeArrowDetail">✕</button>
            </div>
            <p v-if="showHint && !refusal && !selectedStatus" class="flex items-center gap-2 rounded-full border border-white/80 bg-white/75 py-1.5 pr-1.5 pl-4 text-xs text-slate-600 shadow-lg shadow-slate-900/[0.06] ring-1 ring-slate-900/5 backdrop-blur-md" :class="{ 'max-lg:hidden': selectedId }">
              The arrows are the order. Drag from a dot to connect; drag an arrow’s end away to disconnect.
              <button type="button" class="grid size-7 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="Hide this hint" @click="showHint = false">✕</button>
            </p>
          </Panel>
        </VueFlow>
        <template #fallback>
          <p class="p-6 pt-24 text-sm text-slate-500">Loading the canvas…</p>
        </template>
      </ClientOnly>
    </div>

    <!-- The inspector: contextual, floating. Phones: a sheet with one scroll and a clear way back. -->
    <aside
      v-if="selectedId && panelTitle"
      ref="inspector"
      :inert="studio || undefined"
      data-floating-surface
      :aria-label="`${panelTitle.title}: inspector`"
      class="fixed inset-x-0 bottom-0 z-20 flex animate-rise flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white shadow-2xl shadow-slate-900/15 lg:absolute lg:inset-x-auto lg:top-4 lg:right-4 lg:w-[26rem] lg:rounded-3xl lg:shadow-xl lg:shadow-slate-900/10"
      :class="selectedId === 'transform' ? 'max-h-[75dvh] lg:bottom-4 lg:max-h-none' : 'max-h-[60dvh] lg:max-h-[calc(100%-2rem)]'"
      @keydown.escape="closeInspector"
    >
      <div class="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-200 lg:hidden" aria-hidden="true" />
      <!-- The Transform has its own compact header (TransformInspector); the other steps share this one. -->
      <div v-if="selectedId !== 'transform'" class="flex items-start gap-3 px-5 pt-3 pb-3 lg:pt-4">
        <span class="mt-0.5 flex h-7 min-w-7 items-center justify-center rounded-full bg-accent-600 px-2 text-xs font-semibold text-white" aria-hidden="true">{{ panelTitle.badge }}</span>
        <div class="min-w-0 flex-1">
          <h2 class="text-base leading-tight font-semibold text-slate-900">{{ panelTitle.title }}</h2>
          <p v-if="selectedId === 'record'" class="text-xs text-slate-500">Record · in memory</p>
          <p v-else class="text-xs text-slate-500" data-step-versions :title="stepFeatures[selectedId]">{{ featureVersionWords(features[selectedId]) }}</p>
          <p class="mt-1.5 text-xs text-slate-500">{{ descriptions[selectedId] }}</p>
        </div>
        <button type="button" class="grid size-10 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :aria-label="`Close the ${panelTitle.title} inspector`" @click="closeInspector">✕</button>
      </div>

      <TransformInspector
        v-if="selectedId === 'transform'"
        :badge="panelTitle.badge"
        :draft="draft"
        :config="config"
        :target="target"
        :plan="plan"
        :structure="structure"
        :review="review"
        :output="output"
        :example="example"
        :input="input"
        :assessment="assessment"
        :step="stepOf('transform')"
        :stale="stale"
        :run-number="runNumber"
        :runs="runs"
        :feature="featureVersionWords(features.transform)"
        :feature-key="stepFeatures.transform"
        :arrival="{ contracts: transformInput, from: incoming.step, configure: incoming.configure, label: scope.label }"
        @configure="configureInput"
        @studio="openStudio"
        @close="closeInspector"
      />
      <div v-else class="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
        <section v-if="selectedId === 'record'" aria-labelledby="setup-heading" class="mb-5">
          <h3 id="setup-heading" class="text-sm font-semibold text-slate-900">Setup</h3>
          <p class="mt-0.5 text-xs text-slate-500">Changes take effect the next time you run.</p>

          <div class="mt-3">
            <template v-if="preset.records.length > 1">
              <label for="record-choice" class="block text-xs font-medium text-slate-600">Record</label>
              <select id="record-choice" v-model="selectedRecord" :class="[control, 'mt-1 mb-4 w-full']" data-record-choice>
                <option v-for="id in preset.records" :key="id" :value="id">{{ recordOf(id).name }}</option>
              </select>
            </template>
            <label for="pin" class="block text-xs font-medium text-slate-600">Pinned to</label>
            <select v-if="selectedRecord === RECORD_ID" id="pin" v-model="pinKey" :class="[control, 'mt-1 w-full']">
              <option v-for="p in PINS" :key="p.key" :value="p.key">{{ definitionLabel(p.ref) }}</option>
            </select>
            <p v-else id="pin" class="mt-1 text-sm font-medium text-slate-800" data-record-definition>{{ definitionLabel(pin.ref) }}</p>
            <p class="mt-1.5 text-xs text-slate-500">
              {{ pin.note }}
              <!-- A small Definition's shape in one line; a large one by its size (its data, readable, is just below) -->
              <span v-if="pinnedShape && pinnedShape.fields.length <= 8" class="font-mono text-slate-600">{{ shapeOf(pinnedShape) }}</span>
              <span v-else-if="pinnedShape" class="text-slate-600">{{ pinnedShape.fields.length }} properties.</span>
            </p>
            <!-- Data only changes on purpose: an example is offered, never swapped in. -->
            <button v-if="pin.example && recordText !== JSON.stringify(pin.example, null, 2)" type="button" class="link mt-1.5 text-xs" data-use-example @click="recordText = JSON.stringify(pin.example, null, 2)">Use example data for {{ definitionLabel(pin.ref) }}</button>
            <!-- Its data, readable (every name and value whole, nested values opening on their own); as JSON to edit -->
            <div class="mt-4 flex items-center gap-2">
              <h4 class="text-xs font-medium text-slate-600">Data</h4>
              <button v-if="recordData" type="button" class="ml-auto rounded-md px-1.5 text-xs text-slate-500 transition hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :aria-pressed="editJson" data-record-json @click="editJson = !editJson">{{ editJson ? 'Show as properties' : 'Edit as JSON' }}</button>
            </div>
            <template v-if="recordData && !editJson">
              <label v-if="Object.keys(recordData).length > 12" class="relative mt-1.5 block">
                <span class="sr-only">Find a property in {{ currentRecord.name }}</span>
                <input v-model="recordQuery" type="search" autocomplete="off" spellcheck="false" placeholder="Find a property" :class="[control, 'w-full pl-8']" data-record-search>
                <svg class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.25" /><path d="m10.25 10.25 3 3" stroke-linecap="round" /></svg>
              </label>
              <div class="mt-1.5 rounded-xl bg-white px-3 py-1 ring-1 ring-slate-200/80" data-record-tree>
                <ObservedTree :data="recordData" :fields="resolve(pin.ref)?.fields ?? null" :resolve="resolve" :label="label" :query="recordQuery" />
              </div>
            </template>
            <template v-else>
              <label for="record-data" class="sr-only">Data as JSON</label>
              <textarea id="record-data" v-model="recordText" rows="5" spellcheck="false" autocomplete="off" :aria-invalid="'error' in parsed" aria-describedby="record-data-hint" class="field mt-1.5 font-mono text-sm" />
              <p id="record-data-hint" class="mt-2 text-xs" :class="'error' in parsed ? 'text-red-700' : 'text-slate-500'" aria-live="polite">
                {{ 'error' in parsed ? parsed.error : 'Edit freely, even into something its Definition wouldn’t allow, to see what the boundary does.' }}
              </p>
            </template>
          </div>

        </section>

        <!-- A Console's input, when what arrives doesn't fit or isn't known yet: why, in full. A Console
             needs no configuration; what would resolve it is another connection or another version. -->
        <section v-if="selectedId !== 'record' && views[selectedId].input" class="mb-4 rounded-2xl p-4 ring-1" :class="views[selectedId].input!.kind === 'incompatible' ? 'bg-red-50/60 ring-red-200' : 'bg-slate-50 ring-slate-200/70'" :data-step-input-detail="views[selectedId].input!.kind">
          <h3 class="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <DesignerIcon :name="views[selectedId].input!.kind === 'incompatible' ? 'error' : 'clock'" class="size-4" :class="views[selectedId].input!.kind === 'incompatible' ? 'text-red-600' : 'text-slate-400'" />
            {{ views[selectedId].input!.kind === 'incompatible' ? 'Its input doesn’t fit' : 'Its input isn’t known yet' }}
          </h3>
          <p class="mt-1 text-xs [overflow-wrap:anywhere] text-slate-700">{{ views[selectedId].input!.reason }}</p>
          <p v-if="views[selectedId].input!.kind === 'incompatible'" class="mt-1 text-xs text-slate-500">A run stops here, and nothing after it runs.</p>
        </section>

        <!-- What happened: read-only, from an actual run. -->
        <section aria-labelledby="run-heading" class="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-200/70">
          <div class="flex flex-wrap items-baseline justify-between gap-2">
            <h3 id="run-heading" class="text-sm font-semibold text-slate-900">What happened</h3>
            <p class="text-xs text-slate-500">{{ runLabel }}</p>
          </div>
          <p v-if="selectedId === 'record'" class="mt-2 text-sm text-slate-600">
            {{ currentRecord.name }} isn’t a Feature, so it never runs.
            {{ shown.path.length > 1 ? `Step 1, ${stepTitle(shown.path[1]!)}, read it.` : 'Nothing read it: it wasn’t connected to a step.' }}
          </p>
          <RunResult v-else :step="stepOf(selectedId)" :stale="stale" pass-through :label="label" :resolve="resolve" />
        </section>
      </div>
    </aside>

    <!-- Mapping Studio: its own view, over the Designer, which stays as it is underneath -->
    <div v-if="studio" class="fixed inset-0 z-40 overflow-y-auto bg-slate-50" data-studio-view>
      <main class="mx-auto w-full max-w-[96rem] px-3 pt-4 pb-8 sm:px-6 sm:pt-6 lg:px-8 lg:pt-8">
        <MappingStudio
          :draft="draft"
          :config="config"
          :target="target"
          :plan="plan"
          :structure="structure"
          :review="review"
          :output="output"
          :example="example"
          :input="input"
          :can-undo="history.length > 0"
          :boundary="boundary"
          :assessment="assessment"
          :feature="featureWords('transform')"
          :applied="applied"
          :step="stepOf('transform')"
          :stale="stale"
          :run-number="runNumber"
          :runs="runs"
          :start="studioStart"
          :example-record="currentRecord.name"
          :incoming="incoming"
          @update:draft="setDraft"
          @apply="apply"
          @cancel="cancelStudio"
          @undo="undo"
          @back="closeStudio"
          @configure="configureInput"
        />
      </main>
    </div>

    <FeatureVersions :open="versionsOpen" :choices="versionChoices" :pinned="stepFeatures" :inputs="inputChoices" :reads="readsKey" @pin="pinVersion" @input="chooseInput" @close="versionsOpen = false" />
    <LeaveDialog :losing="leaving ? atRisk : null" @stay="stay" @leave="leave" />
    <LeaveDialog
      :losing="resetting?.losing ?? null"
      :title="resetting?.title"
      :intro="resetting?.intro"
      :confirm="resetting?.confirm"
      stay="Keep editing"
      @stay="resetting = null"
      @leave="confirmReset"
    />
  </div>
</template>

<style>
/* The canvas library's defaults, toned to Orbit. Connection dots: small, shown where a connection
   can start (hovering or selecting a step) or end (while connecting), pink to act on, red where it
   can't connect. Each answers a ring around it, invisibly (--designer-grip, about 32px across on
   screen at any zoom), and nothing else does: the step's body moves the step. The library places
   each dot with `transform`, so a hovered dot grows by a ring (box-shadow), which can't move it. */
.designer .vue-flow__handle {
  width: 10px; height: 10px; border: 2px solid var(--color-accent-500); background: white;
  opacity: 0; transition: opacity 120ms, box-shadow 120ms;
}
.designer .vue-flow__handle::before { content: ''; position: absolute; inset: calc(-1 * var(--designer-grip, 13px)); border-radius: 9999px; }
.designer .vue-flow__node:hover .vue-flow__handle.connectablestart,
.designer .vue-flow__node.selected .vue-flow__handle.connectablestart,
.designer .vue-flow__node:focus-visible .vue-flow__handle.connectablestart,
.designer.designer--connecting .vue-flow__handle.connectionindicator,
.designer .vue-flow__handle.connectingfrom { opacity: 1; }
.designer .vue-flow__handle.connectionindicator:hover, .designer .vue-flow__handle.connectingto.valid { background: var(--color-accent-500); box-shadow: 0 0 0 3px var(--color-accent-100); }
.designer .vue-flow__handle.connectingto:not(.valid) { border-color: var(--color-red-500); }
/* An arrow's ends: grabbed to move or remove the connection (the library's invisible circles just
   beyond each end, sized by grip.arrowEnd). Pink while hovered or moving, like the dots. */
.designer .vue-flow__edgeupdater { cursor: crosshair; }
.designer .vue-flow__edge:has(.vue-flow__edgeupdater:hover) .vue-flow__edge-path,
.designer .vue-flow__edge.updating .vue-flow__edge-path { stroke: var(--color-accent-500); }
.designer .vue-flow__connection-path { stroke: var(--color-accent-400); stroke-width: 2; stroke-dasharray: 6 6; }
.designer .vue-flow__node-step { border: 0; background: transparent; padding: 0; }
.designer .designer-edge .vue-flow__edge-path { stroke: var(--color-slate-400); stroke-width: 2; }
.designer .designer-edge--unused .vue-flow__edge-path { stroke: var(--color-slate-300); stroke-dasharray: 6 6; }
/* Incompatible: red, arrowhead and all (graph.ts PROBLEM_RED), no label; why shows on hover, focus and
   selection. Selected or focused, it stays red and grows heavier, so its colour still says what's wrong.
   Pending: dotted, quiet. */
.designer .vue-flow__edge.designer-edge--problem .vue-flow__edge-path { stroke: #fb2c36; }
.designer .vue-flow__edge.designer-edge--problem:is(.selected, :focus-visible, :hover) .vue-flow__edge-path { stroke: #fb2c36; stroke-width: 3; }
.designer .designer-edge--pending .vue-flow__edge-path { stroke: var(--color-slate-400); stroke-dasharray: 1.5 5; stroke-linecap: round; }
.designer .vue-flow__edge.selected .vue-flow__edge-path,
.designer .vue-flow__edge:focus-visible .vue-flow__edge-path { stroke: var(--color-accent-500); }
@media (pointer: coarse) {
  .designer .vue-flow__handle { width: 16px; height: 16px; }
}
/* Below lg, the zoom controls step aside for an open inspector or an arrow's explanation. A rule of
   its own: the library's unlayered `display: flex` would beat a Tailwind utility (max-lg:hidden). */
@media (max-width: 1023.98px) {
  .designer .vue-flow__controls.designer-controls--away { display: none; }
}
/* Zoom controls: the same floating glass as Orbit's navigation. */
.designer .vue-flow__controls {
  overflow: hidden; border-radius: 1.25rem; border: 1px solid rgb(255 255 255 / 0.8); padding: 0.25rem;
  background: rgb(255 255 255 / 0.75); backdrop-filter: blur(12px);
  box-shadow: 0 10px 15px -3px rgb(15 23 42 / 0.06), 0 0 0 1px rgb(15 23 42 / 0.05);
}
.designer .vue-flow__controls-button { width: 2.25rem; height: 2.25rem; border: 0; border-radius: 0.875rem; background: transparent; color: var(--color-slate-600); }
.designer .vue-flow__controls-button:hover { background: var(--color-accent-50); color: var(--color-accent-700); }
.designer .vue-flow__controls-button:focus-visible { outline: 2px solid var(--color-accent-500); outline-offset: -2px; }
.designer .vue-flow__attribution { background: transparent; color: var(--color-slate-400); }
/* Touch: nothing essential smaller than a fingertip. Checkboxes and radios are tapped by their labels. */
@media (pointer: coarse) {
  .designer :is(button, select, input[type="text"], input[type="number"], a[role="menuitem"]):not([data-action="insert"]) { min-height: 2.5rem; }
  .designer [data-action="insert"] { min-height: 1.75rem; top: -1rem; }
}
</style>
