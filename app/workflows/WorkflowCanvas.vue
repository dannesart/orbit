<!--
  The Designer's canvas (@xyflow/vue, as in the approved experiment's SpatialDesigner): the draft's
  steps where they're drawn, and its connections as quiet arrows. It draws the graph it's given and
  says what the person did; it never changes the graph itself. Every change is Orbit's own graph edit
  (shared/features/workflowGraph.ts), made by the Designer, so the canvas library never decides what's
  allowed: a connection the model refuses is refused here with its reason, whatever the library thinks.

  What changes the draft: a step moved (once, when the move ends: dragging, or arrow keys on a
  selected step), a connection made, moved by its end, or removed. What never does: selecting, panning,
  zooming, hovering. View-only: steps can be selected and the canvas moved, nothing else.

  Keyboard: Tab reaches steps and arrows. A selected step moves with the arrow keys; Delete on a step
  asks to remove it; Delete on an arrow removes it. Connecting by keyboard is in the step's inspector.
-->
<script setup lang="ts">
import {
  Background, type ConnectEndEvent, type Connection as FlowConnection, Controls, type EdgeChangeset, type EdgeMarker,
  type EdgeReconnectEndEvent, type EdgeReconnectEvent, type Edge, type Node, type NodeChangeset, VueFlow, type VueFlowInstance,
} from '@xyflow/vue'
import '@xyflow/vue/dist/style.css'
import {
  type StepPosition, type WorkflowConnection, type WorkflowGraph, checkConnection, connectionKey, isStartStep, stepLabel,
} from '#shared/features/workflowGraph'
import StepNode from './StepNode.vue'
import { committedMoves, stepCard } from './steps'

const props = defineProps<{ graph: WorkflowGraph; editable: boolean; selected: string | null }>()
const emit = defineEmits<{
  select: [id: string | null]
  move: [moves: Map<string, StepPosition>]
  connect: [candidate: WorkflowConnection]
  reconnect: [old: WorkflowConnection, next: WorkflowConnection]
  disconnect: [keys: string[]]
  remove: [id: string]
  refuse: [reason: string]
}>()

const flow = shallowRef<VueFlowInstance>()
const connecting = ref(false)

const label = (id: string) => stepLabel(props.graph, id)
function build(): Node[] {
  return props.graph.steps.map((s) => ({
    id: s.id,
    type: 'step',
    position: { ...s.position },
    data: {},
    deletable: false,
    selected: s.id === props.selected,
    draggable: props.editable,
    connectable: props.editable,
    ariaLabel: `${label(s.id)}, ${stepCard(props.graph, s).badge === '–' ? 'not on the path from the start' : stepCard(props.graph, s).badge === 'Start' ? 'where the flow starts' : `step ${stepCard(props.graph, s).badge}`}`,
  }))
}
const nodes = ref<Node[]>(build())
watch(() => [props.graph, props.selected, props.editable], () => { nodes.value = build() })

const edges = computed<Edge[]>(() => {
  const arrow = { type: 'arrowclosed', width: 18, height: 18 } as EdgeMarker
  return props.graph.connections.map((c) => ({
    id: connectionKey(c),
    source: c.source,
    target: c.target,
    markerEnd: arrow,
    deletable: props.editable,
    reconnectable: props.editable,
    // Reachable with Tab; the library's own camel-cased tabIndex does nothing on an SVG element.
    domAttributes: { tabindex: 0 },
    class: 'workflow-edge',
    ariaLabel: `${label(c.source)} hands on to ${label(c.target)}`,
  }))
})

// --- Moving: kept once a move ends, as whole canvas units ---
function nodesChange(changeset: NodeChangeset) {
  const changes = changeset.toArray()
  for (const c of changes) {
    if (c.type !== 'select') continue
    if (c.selected) emit('select', c.id)
    else if (props.selected === c.id) emit('select', null)
  }
  if (!props.editable) return
  const moves = committedMoves(changes as Parameters<typeof committedMoves>[0], props.graph)
  if (moves.size) emit('move', moves)
}

// --- Connecting: only what Orbit's model allows (checkConnection), with its reason otherwise ---
let moving: WorkflowConnection | undefined
const exists = (c: WorkflowConnection) => props.graph.connections.some((x) => connectionKey(x) === connectionKey(c))
/**
 * For the canvas library, which also asks about the arrows it's given to draw: an existing connection is
 * always valid (view-only included, or it wouldn't be drawn); a new one only when editing, and only if Orbit allows it.
 */
const isValidConnection = (c: { source: string; target: string }) =>
  exists(c) || (props.editable && checkConnection(props.graph, { source: c.source, target: c.target }, moving).ok)

function tryConnect(candidate: WorkflowConnection) {
  if (exists(candidate)) return
  const verdict = checkConnection(props.graph, candidate)
  if (verdict.ok) emit('connect', candidate)
  else emit('refuse', verdict.reason)
}
function onConnect(c: FlowConnection) {
  tryConnect({ source: c.source, target: c.target })
}
/** The step under where a gesture ended (anywhere on a step counts, not only its dot). */
function stepAt(event: MouseEvent | TouchEvent): string | undefined {
  const point = 'changedTouches' in event ? event.changedTouches[0] : event
  if (!point) return undefined
  return document.elementFromPoint(point.clientX, point.clientY)?.closest<HTMLElement>('.vue-flow__node')?.dataset.id
}
/** Dropped on a step rather than its dot: made if Orbit allows it, or refused with why. */
function connectEnd({ event, connectionState }: ConnectEndEvent) {
  connecting.value = false
  if (moving || connectionState.isValid || !connectionState.fromNode || !event) return
  const from = connectionState.fromNode.id
  const to = connectionState.toNode?.id ?? stepAt(event)
  if (!to || to === from) return
  tryConnect(connectionState.fromHandle?.type === 'target' ? { source: to, target: from } : { source: from, target: to })
}
function reconnectStart(edge: { source: string; target: string }) {
  moving = { source: edge.source, target: edge.target }
  connecting.value = true
}
function onReconnect({ edge, connection }: EdgeReconnectEvent) {
  const old = { source: edge.source, target: edge.target }
  const next = { source: connection.source, target: connection.target }
  const verdict = checkConnection(props.graph, next, old)
  if (verdict.ok) emit('reconnect', old, next)
  else emit('refuse', verdict.reason)
}
/** An arrow's end dropped away from any step removes the connection; dropped on one that can't take it, it stays, and why is said. */
function reconnectEnd({ event, edge, connectionState }: EdgeReconnectEndEvent) {
  const old = moving
  moving = undefined
  connecting.value = false
  if (connectionState.isValid || !old) return
  const to = connectionState.toNode?.id ?? (event ? stepAt(event) : undefined)
  if (!to) return emit('disconnect', [edge.id])
  if (to === old.source || to === old.target) return
  const next = connectionState.fromHandle?.type === 'source' ? { source: old.source, target: to } : { source: to, target: old.target }
  const verdict = checkConnection(props.graph, next, old)
  if (verdict.ok) emit('reconnect', old, next)
  else emit('refuse', verdict.reason)
}
function edgesChange(changeset: EdgeChangeset) {
  const removed = changeset.toArray().filter((c) => c.type === 'remove').map((c) => c.id)
  if (removed.length && props.editable) emit('disconnect', removed)
}

/** Delete or Backspace on a focused step asks to remove it; on a focused arrow, removes it (the library's own handler never fires on an arrow). */
function onKey(event: KeyboardEvent) {
  if (!props.editable || (event.key !== 'Delete' && event.key !== 'Backspace')) return
  const target = event.target as Element | null
  if (target?.closest?.('input, textarea, select, [contenteditable]')) return
  const arrow = target?.closest?.('.vue-flow__edge')?.getAttribute('data-id')
  if (arrow) {
    event.preventDefault()
    const source = arrow.split('->')[0]
    emit('disconnect', [arrow])
    nextTick(() => document.querySelector<HTMLElement>(`.vue-flow__node[data-id="${CSS.escape(source!)}"]`)?.focus())
    return
  }
  const step = target?.closest?.('.vue-flow__node')?.getAttribute('data-id')
  if (step) {
    event.preventDefault()
    emit('remove', step)
  }
}
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))

// --- The view: where the canvas looks (never draft content) ---
/**
 * Fitting the graph: on wide screens, all of it (never enlarged past 100%). On phones, a whole graph
 * fitted to 390px is too small to read, so fitting stops at a readable size and centres on it; the
 * rest is a swipe away (as the approved experiment decided).
 */
const WIDE = { padding: { x: '48px', top: '104px', bottom: '64px' }, maxZoom: 1 } as const
const NARROW = { padding: { x: '24px', top: '88px', bottom: '40px' }, minZoom: 0.7, maxZoom: 0.9 } as const
const FIT = shallowRef<typeof WIDE | typeof NARROW>(WIDE)
onMounted(() => { if (!window.matchMedia('(min-width: 1024px)').matches) FIT.value = NARROW })
function fit() {
  if (!props.graph.steps.length) return
  return flow.value?.fitView({ ...FIT.value, duration: 250 })
}
/** The middle of what's in view, in canvas units: where a new step goes. */
function centre(): StepPosition {
  const box = document.querySelector('[data-workflow-canvas]')?.getBoundingClientRect()
  const screen = box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: innerWidth / 2, y: innerHeight / 2 }
  return flow.value?.screenToFlowPosition(screen) ?? { x: 0, y: 0 }
}
/** Brings a step into view, and keyboard focus to it. */
function reveal(id: string) {
  nextTick(() => {
    const step = props.graph.steps.find((s) => s.id === id)
    if (step && flow.value) {
      const { zoom } = flow.value.getViewport()
      flow.value.setCenter(step.position.x + 112, step.position.y + 56, { zoom: Math.max(zoom, 0.75), duration: 250 })
    }
    document.querySelector<HTMLElement>(`.vue-flow__node[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
  })
}
defineExpose({ fit, centre, reveal })
const isStart = (id: string) => props.graph.steps.some((s) => s.id === id && isStartStep(s))
const handsOn = (id: string) => props.graph.connections.some((c) => c.source === id)
const stepOf = (id: string) => props.graph.steps.find((s) => s.id === id)!
</script>

<template>
  <div class="workflow-canvas absolute inset-0" :class="{ 'workflow-canvas--connecting': connecting }">
    <ClientOnly>
      <VueFlow
        v-model:nodes="nodes"
        :edges="edges"
        :nodes-draggable="editable"
        :nodes-connectable="editable"
        :edges-updatable="editable"
        :is-valid-connection="isValidConnection"
        :delete-key-code="editable ? ['Backspace', 'Delete'] : null"
        :selection-key-code="null"
        :multi-selection-key-code="null"
        :node-drag-threshold="6"
        :zoom-on-double-click="false"
        :min-zoom="0.3"
        :max-zoom="1.75"
        :connection-radius="40"
        fit-view
        :fit-view-options="FIT"
        aria-label="The Workflow, as a canvas"
        @init="flow = $event"
        @nodes-change="nodesChange"
        @edges-change="edgesChange"
        @connect="onConnect"
        @connect-start="connecting = true"
        @connect-end="connectEnd"
        @reconnect-start="reconnectStart($event.edge)"
        @reconnect="onReconnect"
        @reconnect-end="reconnectEnd"
        @pane-click="emit('select', null)"
      >
        <template #node-step="node">
          <StepNode :view="stepCard(graph, stepOf(node.id))" :selected="node.id === selected" :start="isStart(node.id)" :hands-on="handsOn(node.id)" :editable="editable" />
        </template>
        <Background :gap="22" :size="1.2" pattern-color="#cbd5e1" />
        <Controls v-if="graph.steps.length" :show-interactive="false" :fit-view-options="FIT" position="bottom-left" :class="{ 'workflow-controls--away': selected }" />
      </VueFlow>
      <template #fallback>
        <p class="p-6 pt-24 text-sm text-slate-500">Loading the canvas…</p>
      </template>
    </ClientOnly>
  </div>
</template>

<style>
/* The canvas library's defaults, toned to Orbit (from the approved experiment). Dots: small, shown
   where a connection can start (hovering or selecting a step) or end (while connecting). */
.workflow-canvas .vue-flow__handle {
  width: 10px; height: 10px; border: 2px solid var(--color-accent-500); background: white;
  opacity: 0; transition: opacity 120ms, box-shadow 120ms;
}
.workflow-canvas .vue-flow__handle::before { content: ''; position: absolute; inset: -13px; border-radius: 9999px; }
.workflow-canvas .vue-flow__node:hover .vue-flow__handle.connectablestart,
.workflow-canvas .vue-flow__node.selected .vue-flow__handle.connectablestart,
.workflow-canvas .vue-flow__node:focus-visible .vue-flow__handle.connectablestart,
.workflow-canvas.workflow-canvas--connecting .vue-flow__handle.connectionindicator,
.workflow-canvas .vue-flow__handle.connectingfrom { opacity: 1; }
.workflow-canvas .vue-flow__handle.connectionindicator:hover, .workflow-canvas .vue-flow__handle.connectingto.valid { background: var(--color-accent-500); box-shadow: 0 0 0 3px var(--color-accent-100); }
.workflow-canvas .vue-flow__handle.connectingto:not(.valid) { border-color: var(--color-red-500); }
/* View-only: the dots exist only so arrows can be drawn; never shown, never grabbed. */
.workflow-canvas .vue-flow__handle.step-dot--fixed { opacity: 0 !important; pointer-events: none; }
.workflow-canvas .vue-flow__edgeupdater { cursor: crosshair; }
.workflow-canvas .vue-flow__edge:has(.vue-flow__edgeupdater:hover) .vue-flow__edge-path,
.workflow-canvas .vue-flow__edge.updating .vue-flow__edge-path { stroke: var(--color-accent-500); }
.workflow-canvas .vue-flow__connection-path { stroke: var(--color-accent-400); stroke-width: 2; stroke-dasharray: 6 6; }
.workflow-canvas .vue-flow__node-step { border: 0; background: transparent; padding: 0; border-radius: 1rem; }
.workflow-canvas .vue-flow__node-step:focus-visible { outline: 2px solid var(--color-accent-500); outline-offset: 3px; }
/* Connections are quiet and neutral: whether what's handed on fits isn't known yet, so nothing claims it. */
.workflow-canvas .workflow-edge .vue-flow__edge-path { stroke: var(--color-slate-400); stroke-width: 2; }
.workflow-canvas .vue-flow__edge.selected .vue-flow__edge-path,
.workflow-canvas .vue-flow__edge:focus-visible .vue-flow__edge-path { stroke: var(--color-accent-500); }
.workflow-canvas .vue-flow__edge:focus-visible { outline: none; }
@media (pointer: coarse) {
  .workflow-canvas .vue-flow__handle { width: 16px; height: 16px; }
}
@media (max-width: 1023.98px) {
  .workflow-canvas .vue-flow__controls.workflow-controls--away { display: none; }
}
/* Zoom controls: the same floating glass as Orbit's navigation. */
.workflow-canvas .vue-flow__controls {
  overflow: hidden; border-radius: 1.25rem; border: 1px solid rgb(255 255 255 / 0.8); padding: 0.25rem;
  background: rgb(255 255 255 / 0.75); backdrop-filter: blur(12px);
  box-shadow: 0 10px 15px -3px rgb(15 23 42 / 0.06), 0 0 0 1px rgb(15 23 42 / 0.05);
}
.workflow-canvas .vue-flow__controls-button { width: 2.25rem; height: 2.25rem; border: 0; border-radius: 0.875rem; background: transparent; color: var(--color-slate-600); }
.workflow-canvas .vue-flow__controls-button:hover { background: var(--color-accent-50); color: var(--color-accent-700); }
.workflow-canvas .vue-flow__controls-button:focus-visible { outline: 2px solid var(--color-accent-500); outline-offset: -2px; }
.workflow-canvas .vue-flow__attribution { background: transparent; color: var(--color-slate-400); }
</style>
