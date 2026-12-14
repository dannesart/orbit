// A Workflow draft's graph: its steps, where they're drawn, and how they connect. Orbit's model of
// it, shared by the server (which decides) and the Designer (which edits and explains before asking).
// Pure and storage-free.
//
// Steps. Each has its own identity: a UUID made when it's added, never derived from its name, its
// position or its place in any list, and never changed by moving or connecting it. What a step is,
// is explicit:
//   'input'    The Workflow's Input: where its journey begins. It says what information the Workflow
//              expects, as an exact Definition version (or nothing yet: unconfigured), never where that
//              information comes from: the Value itself is supplied when a run starts (M9.2). It may
//              hold a sample (authored as Example data was, exampleData.ts): illustrative only, for
//              everyone in the workspace to see, and never what a run starts with unless someone
//              deliberately uses it. A transitional bridge to Test cases (M9.3), not a domain concept
//              of its own. At most one per Workflow, and nothing hands on to it.
//   'feature'  A Feature, by its exact identity and version, as Orbit's Feature catalogue has it
//              (featureCatalogue.ts): any version it resolves, offered for new steps or not. Today
//              Orbit.Console v1 (observes what reaches it) or Orbit.Transform v1 (makes new
//              information from it).
//   'example'  Example data, as Workflows started before M9.2: superseded by Input. Still read and
//              accepted while the transition is staged (a draft saved by an older client), and turned
//              into an Input exactly as migration 022 turns it (inputFromExample): the same identity,
//              position and connections; its Definition version; its values, as the sample. Never
//              offered for new steps. Recorded runs that started from Example data stay readable for
//              good: that's executions', not this model's (server/execution/run.ts).
// A step may be unconfigured.
//
// Connections. A connection says that a step hands on to another, by their identities. For now,
// one path only: a step receives from at most one step and hands on to at most one, nothing hands
// on to a start step, no step to itself, no repeats and no loops. Both ends must be steps of this
// graph. Disconnected steps and unfinished paths are fine in a draft: nothing has to be able to run.
// What runs, and in what order, is decided by connections, never by positions or list order.
//
// Whether what one step hands on fits the next is a separate, later question (contracts): nothing
// here judges it, and connecting never changes either step.
//
// Positions are where steps are drawn: draft content, kept with the draft, but never meaning.
//
// Anything that isn't exactly this model is refused, never tidied or dropped.

import type { DefinitionRef } from './definitions'
import { type AuthoredObject, type ExampleConfig, parseExampleConfig } from './exampleData'
import { type FeatureRef, featureKey, resolvableWords, resolveFeature } from './featureCatalogue'

export { featureKey }

export const WORKFLOW_STEPS_MAX = 100
/** How far from the origin a step may be drawn, in canvas units, either way. */
export const POSITION_LIMIT = 100_000

/** A Feature version a step invokes: its exact identity. */
export interface StepFeature { id: string; version: number }

export interface StepPosition { x: number; y: number }

/** The Workflow's Input. `definition` absent: unconfigured. `sample` only with a Definition, and never empty. */
export interface InputStep { id: string; kind: 'input'; position: StepPosition; definition?: DefinitionRef; sample?: AuthoredObject }

export type WorkflowStep =
  | InputStep
  | { id: string; kind: 'feature'; feature: StepFeature; position: StepPosition }
  /** Superseded by Input (see above). `example` absent: unconfigured. */
  | { id: string; kind: 'example'; position: StepPosition; example?: ExampleConfig }

export interface WorkflowConnection {
  /** The step that hands on. */
  source: string
  /** The step it hands on to. */
  target: string
}

/** What a draft arranges: its steps, and how they connect. */
export interface WorkflowGraph {
  steps: WorkflowStep[]
  connections: WorkflowConnection[]
}

/** A new Workflow's graph: nothing in it, and nothing wrong with that. */
export const emptyGraph = (): WorkflowGraph => ({ steps: [], connections: [] })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const isStepId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)
export const connectionKey = (c: WorkflowConnection) => `${c.source}->${c.target}`
/** Where a Workflow starts: its Input (or, until the transition ends, Example data). */
export const isStartStep = (step: WorkflowStep) => step.kind === 'input' || step.kind === 'example'

/**
 * Example data as an Input, exactly as migration 022 turns it: the same identity and position; its
 * Definition version, when it had one; its authored values as the sample, when there were any.
 */
export function inputFromExample(step: Extract<WorkflowStep, { kind: 'example' }>): InputStep {
  const made: InputStep = { id: step.id, kind: 'input', position: { ...step.position } }
  if (step.example) {
    made.definition = { id: step.example.definition.id, version: step.example.definition.version }
    if (Object.keys(step.example.values).length) made.sample = JSON.parse(JSON.stringify(step.example.values)) as AuthoredObject
  }
  return made
}

/** The graph with any Example data step as the Input it now is (inputFromExample). Connections are untouched. */
export const withInput = (graph: WorkflowGraph): WorkflowGraph => ({
  steps: graph.steps.map((s) => (s.kind === 'example' ? inputFromExample(s) : s)),
  connections: graph.connections,
})

/** What a Workflow expects to start with, read from its Input (or Example data, until the transition ends): null without one. */
export interface WorkflowEntry { id: string; definition: DefinitionRef | null; sample: AuthoredObject | null }
export function workflowEntry(graph: WorkflowGraph): WorkflowEntry | null {
  const start = graph.steps.find(isStartStep)
  if (!start) return null
  const input = start.kind === 'example' ? inputFromExample(start) : start
  return { id: input.id, definition: input.definition ?? null, sample: input.sample ?? null }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k))

// --- What a step is called, for people ---

/** What a step is called: Example data, or the name its Feature version was published with (its identity, should it not resolve). */
export const stepTitle = (step: WorkflowStep) => (step.kind === 'input' ? 'Input' : step.kind === 'example' ? 'Example data' : resolveFeature(step.feature)?.version.name ?? featureKey(step.feature))
/** A step's title, told apart from others of its kind by its place in the list when it has to be: "Console 2". */
export function stepLabel(graph: WorkflowGraph, id: string): string {
  const step = graph.steps.find((s) => s.id === id)
  if (!step) return 'A step'
  const title = stepTitle(step)
  const same = graph.steps.filter((s) => stepTitle(s) === title)
  return same.length > 1 ? `${title} ${same.indexOf(step) + 1}` : title
}

// --- Connections ---

export type Verdict = { ok: true } | { ok: false; reason: string }

/**
 * Whether `candidate` may join the graph's connections (`replacing` one of them, when an arrow's end
 * is moved): the one-path rules, in words. Never judges whether what's handed on fits.
 */
export function checkConnection(graph: WorkflowGraph, candidate: WorkflowConnection, replacing?: WorkflowConnection): Verdict {
  const others = replacing ? graph.connections.filter((c) => connectionKey(c) !== connectionKey(replacing)) : graph.connections
  const { source, target } = candidate
  const no = (reason: string): Verdict => ({ ok: false, reason })
  const from = graph.steps.find((s) => s.id === source)
  const to = graph.steps.find((s) => s.id === target)
  if (!from || !to) return no('Connections are between steps of this Workflow.')
  if (source === target) return no('A step can’t hand on to itself.')
  if (isStartStep(to)) return no(`${stepLabel(graph, target)} is where the flow starts. Nothing hands on to it.`)
  if (others.some((c) => c.source === source && c.target === target)) return no('They’re already connected.')
  const out = others.find((c) => c.source === source)
  if (out) return no(`${stepLabel(graph, source)} already hands on to ${stepLabel(graph, out.target)}. One path only: disconnect that first.`)
  const into = others.find((c) => c.target === target)
  if (into) return no(`${stepLabel(graph, target)} already receives from ${stepLabel(graph, into.source)}. A step takes one input.`)
  // A loop: following the target onwards leads back to the source.
  for (let at: string | undefined = target, seen = 0; at !== undefined && seen <= graph.steps.length; at = others.find((c) => c.source === at)?.target, seen++) {
    if (at === source) return no('That would make a loop. The flow runs one way.')
  }
  return { ok: true }
}

/** The path from the start step, in order (connections only): empty without a start step. */
export function pathFrom(graph: WorkflowGraph): string[] {
  const start = graph.steps.find(isStartStep)
  if (!start) return []
  const path = [start.id]
  for (;;) {
    const next = graph.connections.find((c) => c.source === path.at(-1))?.target
    if (!next || path.includes(next)) return path
    path.push(next)
  }
}

// --- Edits: each returns a new graph, never changing the one given ---

/** A new step, with its own new identity, drawn at `position`. */
export function addStep(graph: WorkflowGraph, step: { kind: 'input' } | { kind: 'feature'; feature: FeatureRef }, id: string, position: StepPosition): WorkflowGraph {
  const made: WorkflowStep = step.kind === 'input'
    ? { id, kind: 'input', position: { ...position } }
    : { id, kind: 'feature', feature: { id: step.feature.id, version: step.feature.version }, position: { ...position } }
  return { steps: [...graph.steps, made], connections: [...graph.connections] }
}

/** Where a new Workflow's Input is first drawn. */
export const FIRST_INPUT_POSITION: StepPosition = Object.freeze({ x: 0, y: 0 })

/** Moves steps (by identity) to where they're now drawn: nothing else about them, or any connection, changes. */
export function moveSteps(graph: WorkflowGraph, moves: ReadonlyMap<string, StepPosition>): WorkflowGraph {
  return {
    steps: graph.steps.map((s) => (moves.has(s.id) ? { ...s, position: { ...moves.get(s.id)! } } : s)),
    connections: graph.connections,
  }
}

/**
 * Says what an Input starts with (an exact Definition version, or nothing: unconfigured) and its
 * sample (none when nothing is authored: an empty sample isn't one). A sample needs a Definition.
 * Nothing else about the step, or any connection, changes.
 */
export function configureInput(graph: WorkflowGraph, id: string, input: { definition?: DefinitionRef; sample?: AuthoredObject }): WorkflowGraph {
  return {
    steps: graph.steps.map((s) => {
      if (s.id !== id || s.kind !== 'input') return s
      const made: InputStep = { id: s.id, kind: 'input', position: s.position }
      if (input.definition) {
        made.definition = { id: input.definition.id, version: input.definition.version }
        if (input.sample && Object.keys(input.sample).length) made.sample = JSON.parse(JSON.stringify(input.sample)) as AuthoredObject
      }
      return made
    }),
    connections: graph.connections,
  }
}

/** Removes a step and every connection to or from it, as one edit: nothing is ever left dangling. */
export function removeStep(graph: WorkflowGraph, id: string): WorkflowGraph {
  return {
    steps: graph.steps.filter((s) => s.id !== id),
    connections: graph.connections.filter((c) => c.source !== id && c.target !== id),
  }
}

/** The connections to or from a step. */
export const connectionsOf = (graph: WorkflowGraph, id: string) => graph.connections.filter((c) => c.source === id || c.target === id)

export function connect(graph: WorkflowGraph, candidate: WorkflowConnection): { ok: true; graph: WorkflowGraph } | { ok: false; reason: string } {
  const verdict = checkConnection(graph, candidate)
  if (!verdict.ok) return verdict
  return { ok: true, graph: { steps: graph.steps, connections: [...graph.connections, { source: candidate.source, target: candidate.target }] } }
}

export function reconnect(graph: WorkflowGraph, old: WorkflowConnection, next: WorkflowConnection): { ok: true; graph: WorkflowGraph } | { ok: false; reason: string } {
  const verdict = checkConnection(graph, next, old)
  if (!verdict.ok) return verdict
  return { ok: true, graph: { steps: graph.steps, connections: graph.connections.map((c) => (connectionKey(c) === connectionKey(old) ? { ...next } : c)) } }
}

export function disconnect(graph: WorkflowGraph, keys: Iterable<string>): WorkflowGraph {
  const gone = new Set(keys)
  return { steps: graph.steps, connections: graph.connections.filter((c) => !gone.has(connectionKey(c))) }
}

// --- Reading a graph from a request ---

function parsePosition(raw: unknown): StepPosition | null {
  if (!isPlainObject(raw) || !exactKeys(raw, ['x', 'y'])) return null
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && Math.abs(n) <= POSITION_LIMIT
  return ok(raw.x) && ok(raw.y) ? { x: raw.x, y: raw.y } : null
}

/**
 * A graph from a request: exactly Orbit's model, at every level, and sound as a graph (every rule
 * above, checked in order as each connection would be made). Problems are said, never repaired.
 */
export function parseGraph(input: unknown): { graph: WorkflowGraph } | { problems: string[] } {
  if (!isPlainObject(input) || !exactKeys(input, ['steps', 'connections']) || !Array.isArray(input.steps) || !Array.isArray(input.connections)) {
    return { problems: ['Send its graph as its steps and connections.'] }
  }
  if (input.steps.length > WORKFLOW_STEPS_MAX) return { problems: [`A Workflow has at most ${WORKFLOW_STEPS_MAX} steps.`] }
  const problems: string[] = []
  const steps: WorkflowStep[] = []
  input.steps.forEach((raw, i) => {
    const where = `Step ${i + 1}`
    if (!isPlainObject(raw)) return problems.push(`${where} isn’t a step Orbit understands.`)
    const keys = raw.kind === 'input' ? ['id', 'kind', 'position', 'definition', 'sample'] : raw.kind === 'example' ? ['id', 'kind', 'position', 'example']
      : raw.kind === 'feature' ? ['id', 'kind', 'feature', 'position'] : null
    if (!keys) return problems.push(`${where} isn’t a kind of step Orbit has: an Input, or a Feature.`)
    const extra = Object.keys(raw).find((k) => !keys.includes(k))
    if (extra !== undefined) return problems.push(`${where} has something steps don’t have: ${extra.slice(0, 64)}.`)
    if (!isStepId(raw.id)) return problems.push(`${where} needs its own identity.`)
    const position = parsePosition(raw.position)
    if (!position) return problems.push(`${where} needs a place on the canvas: whole numbers within ${POSITION_LIMIT.toLocaleString('en')} of the middle.`)
    if (raw.kind === 'input') {
      if (!Object.hasOwn(raw, 'definition')) {
        if (Object.hasOwn(raw, 'sample')) return problems.push(`${where}: a sample needs the Definition version it follows.`)
        return steps.push({ id: raw.id, kind: 'input', position })
      }
      // The Definition and the sample are read exactly as Example data's were (the same model, the same bounds).
      const hasSample = Object.hasOwn(raw, 'sample')
      if (hasSample && (typeof raw.sample !== 'object' || raw.sample === null || Array.isArray(raw.sample) || !Object.keys(raw.sample).length)) {
        return problems.push(`${where}: its sample holds what’s authored for its Definition, or isn’t there at all.`)
      }
      const parsed = parseExampleConfig({ definition: raw.definition, values: hasSample ? raw.sample : {} }, where, hasSample ? 'its sample' : 'its Input')
      if ('problems' in parsed) return problems.push(...parsed.problems)
      const made: InputStep = { id: raw.id, kind: 'input', position, definition: parsed.config.definition }
      if (hasSample) made.sample = parsed.config.values
      return steps.push(made)
    }
    if (raw.kind === 'example') {
      if (!Object.hasOwn(raw, 'example')) return steps.push({ id: raw.id, kind: 'example', position })
      const parsed = parseExampleConfig(raw.example, where)
      if ('problems' in parsed) return problems.push(...parsed.problems)
      return steps.push({ id: raw.id, kind: 'example', position, example: parsed.config })
    }
    const feature = raw.feature
    // Any version Orbit's catalogue resolves, offered for new steps or not: withdrawing one never invalidates a draft.
    const known = isPlainObject(feature) && exactKeys(feature, ['id', 'version']) && typeof feature.id === 'string'
      && Number.isSafeInteger(feature.version) && resolveFeature({ id: feature.id, version: feature.version })
    if (!known) return problems.push(`${where} must invoke a Feature Orbit has, exactly: ${resolvableWords()}.`)
    steps.push({ id: raw.id, kind: 'feature', feature: { id: known.version.id, version: known.version.version }, position })
  })
  const ids = steps.map((s) => s.id)
  if (new Set(ids).size !== ids.length) problems.push('Each step needs its own identity: two steps share one.')
  if (steps.filter(isStartStep).length > 1) problems.push('A Workflow has one Input: it starts in one place.')
  if (problems.length) return { problems: [...new Set(problems)] }

  const graph: WorkflowGraph = { steps, connections: [] }
  input.connections.forEach((raw, i) => {
    const where = `Connection ${i + 1}`
    if (!isPlainObject(raw) || !exactKeys(raw, ['source', 'target']) || typeof raw.source !== 'string' || typeof raw.target !== 'string') {
      return problems.push(`${where} must name the step it’s from and the step it’s to.`)
    }
    const candidate = { source: raw.source, target: raw.target }
    const verdict = checkConnection(graph, candidate)
    if (!verdict.ok) return problems.push(`${where}: ${verdict.reason}`)
    graph.connections.push(candidate)
  })
  return problems.length ? { problems: [...new Set(problems)] } : { graph }
}

/** JSON with every object's keys in order: the same value always reads the same. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isPlainObject(value)) return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  return JSON.stringify(value)
}

/** A graph written the same way whatever the order of its keys, steps or connections: what it says, compared. */
export function canonicalGraph(graph: WorkflowGraph): string {
  const steps = [...graph.steps].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const connections = graph.connections.map((c) => connectionKey(c)).sort()
  return canonical({ steps, connections })
}

/** Every Definition version an Input (or Example data) names (for resolving them in the workspace). */
export const startDefinitions = (graph: WorkflowGraph): DefinitionRef[] =>
  graph.steps.flatMap((s) => (s.kind === 'input' && s.definition ? [s.definition] : s.kind === 'example' && s.example ? [s.example.definition] : []))
