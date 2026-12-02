// The canvas's picture of the flow (Experiment #8): nodes where they're drawn and the connections
// (flow.ts) as arrows. A node's position is only where it is drawn: dragging changes positions,
// never connections, numbering or what runs. Types only from @xyflow/vue, so this file (and its
// tests) never load the canvas library.
import type { Edge, EdgeMarker, Node, XYPosition } from '@xyflow/vue'
import { type Connection, type ConnectionStatus, type FlowRun, STEPS, type StepId, connectionKey, stepBadge, stepTitle } from './flow'

/** Where each step is first drawn. Only a starting picture: every workflow may have its own (workflows.ts). */
export type Layout = Readonly<Record<StepId, XYPosition>>
/** Left to right, as the playground starts: every card is the same width (StepNode), evenly spaced. */
export const INITIAL_POSITIONS: Layout = Object.freeze({
  'record': { x: 0, y: 0 },
  'console-in': { x: 320, y: 0 },
  'transform': { x: 640, y: 0 },
  'console-out': { x: 960, y: 0 },
})

/** What a node is called for assistive technology: its place on the path, or that it has none. */
export function nodeLabel(id: StepId, path: readonly StepId[], recordName?: string): string {
  if (id === 'record') return `${stepTitle('record', recordName)}, where the flow starts`
  const badge = stepBadge(id, path)
  return badge === '–' ? `${stepTitle(id)}, not connected to the flow` : `Step ${badge}, ${stepTitle(id)}`
}

/** Nodes may be dragged, selected and connected; never deleted. */
export function initialNodes(path: readonly StepId[], layout: Layout = INITIAL_POSITIONS, recordName?: string): Node[] {
  return STEPS.map((id) => ({
    id,
    type: 'step',
    position: { ...layout[id] },
    data: {},
    deletable: false,
    ariaLabel: nodeLabel(id, path, recordName),
  }))
}

/** Back to the starting picture, keeping which node is selected. */
export const resetPositions = (nodes: readonly Node[], layout: Layout = INITIAL_POSITIONS): Node[] =>
  nodes.map((n) => ({ ...n, position: { ...layout[n.id as StepId] } }))

/** The red of an arrow that doesn't fit, arrowhead included (Tailwind's red-500 in sRGB: a marker is drawn with a plain colour). */
export const PROBLEM_RED = '#fb2c36'

/**
 * The connections as arrows, by their status (flow.ts connectionStatuses): an incompatible one is
 * red, arrowhead and all, with no label on the canvas (why is in its accessible name, and shown on
 * hover, on keyboard focus and when it's selected); a pending one, whose input isn't known yet, is
 * dotted; a compatible one stays quiet, dashed when nothing travelled along it in the shown run (it
 * wasn't on that run's path, or its target wasn't invoked). Each can be selected, deleted or moved by its end.
 */
export function drawEdges(connections: readonly Connection[], shown: FlowRun, statuses: ReadonlyMap<string, ConnectionStatus>, recordName?: string): Edge[] {
  const arrow = { type: 'arrowclosed', width: 18, height: 18 } as EdgeMarker
  const redArrow = { ...arrow, color: PROBLEM_RED } as EdgeMarker
  return connections.map((c) => {
    const key = connectionKey(c)
    const at = shown.path.indexOf(c.source)
    const travelled = at >= 0 && shown.path[at + 1] === c.target && c.target !== 'record' && !!shown.steps[c.target]
    const status = statuses.get(key) ?? { kind: 'compatible' }
    const said = `${stepTitle(c.source, recordName)} hands on to ${stepTitle(c.target, recordName)}`
    return {
      id: key,
      source: c.source,
      target: c.target,
      markerEnd: status.kind === 'incompatible' ? redArrow : arrow,
      deletable: true,
      reconnectable: true,
      // Reachable with Tab, to select (Enter) and remove (Delete). The library's own camel-cased
      // tabIndex does nothing on an SVG element, so the attribute is given as SVG spells it.
      domAttributes: { tabindex: 0, 'data-connection-status': status.kind },
      class: status.kind === 'incompatible' ? 'designer-edge designer-edge--problem'
        : status.kind === 'pending' ? 'designer-edge designer-edge--pending'
          : travelled ? 'designer-edge' : 'designer-edge designer-edge--unused',
      ariaLabel: status.kind !== 'compatible' ? `${said}. ${status.reason}` : travelled ? said : `${said}. Nothing travelled along it in the shown run`,
    }
  })
}
