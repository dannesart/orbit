// A Workflow draft's graph (shared/features/workflowGraph.ts): steps with their own identities and
// exact kinds, where they're drawn, and one-path connections. Edits never change what they're given,
// moving never changes identity or connections, removing a step takes its connections with it, every
// structural refusal has its reason, and anything that isn't the model is refused, never tidied.
import { describe, expect, it } from 'vitest'
import {
  POSITION_LIMIT, WORKFLOW_STEPS_MAX, type WorkflowGraph, addStep, canonicalGraph, checkConnection, connect, connectionKey, disconnect,
  configureInput, emptyGraph, inputFromExample, moveSteps, parseGraph, pathFrom, reconnect, removeStep, stepLabel, withInput, workflowEntry,
} from '../shared/features/workflowGraph'
import { sameDraft } from '../shared/features/workflows'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const CONSOLE = { kind: 'feature', feature: { id: 'orbit.console', version: 1 } } as const
const TRANSFORM = { kind: 'feature', feature: { id: 'orbit.transform', version: 1 } } as const
const INPUT = { kind: 'input' } as const
/** Input (1) → Console (2) → Transform (3), and a Console (4) on its own. */
function sample(): WorkflowGraph {
  let g = emptyGraph()
  g = addStep(g, INPUT, ID(1), { x: 0, y: 0 })
  g = addStep(g, CONSOLE, ID(2), { x: 300, y: 0 })
  g = addStep(g, TRANSFORM, ID(3), { x: 600, y: 0 })
  g = addStep(g, CONSOLE, ID(4), { x: 300, y: 200 })
  for (const [s, t] of [[1, 2], [2, 3]] as const) {
    const r = connect(g, { source: ID(s), target: ID(t) })
    if (!r.ok) throw new Error(r.reason)
    g = r.graph
  }
  return g
}
const frozen = <T>(value: T): T => JSON.parse(JSON.stringify(value))

describe('Steps', () => {
  it('each has its own identity and exact kind; adding never changes the graph it was given', () => {
    const before = emptyGraph()
    const after = addStep(before, CONSOLE, ID(7), { x: 10, y: 20 })
    expect(before).toEqual(emptyGraph())
    expect(after.steps).toEqual([{ id: ID(7), kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 10, y: 20 } }])
    expect(addStep(after, INPUT, ID(8), { x: 0, y: 0 }).steps[1]).toEqual({ id: ID(8), kind: 'input', position: { x: 0, y: 0 } })
  })

  it('moving changes only where a step is drawn: its identity, kind and connections stay exactly as they were', () => {
    const g = sample()
    const moved = moveSteps(g, new Map([[ID(2), { x: -500, y: 900 }]]))
    const step = moved.steps.find((s) => s.id === ID(2))!
    expect(step).toEqual({ ...g.steps[1], position: { x: -500, y: 900 } })
    expect(moved.connections).toEqual(g.connections)
    expect(pathFrom(moved)).toEqual(pathFrom(g)) // order comes from connections, never positions
    expect(g.steps[1]!.position).toEqual({ x: 300, y: 0 })
  })

  it('titles tell steps of one kind apart, by their place in the list', () => {
    const g = sample()
    expect([1, 2, 3, 4].map((n) => stepLabel(g, ID(n)))).toEqual(['Input', 'Console 1', 'Transform', 'Console 2'])
  })

  it('removing a step takes every connection to or from it, as one edit: nothing is left dangling', () => {
    const g = sample()
    const removed = removeStep(g, ID(2))
    expect(removed.steps.map((s) => s.id)).toEqual([ID(1), ID(3), ID(4)])
    expect(removed.connections).toEqual([])
    expect(parseGraph(removed)).toEqual({ graph: removed })
    expect(removeStep(g, ID(3)).connections).toEqual([{ source: ID(1), target: ID(2) }])
    expect(g.connections).toHaveLength(2)
  })
})

describe('Connections', () => {
  it('are made between steps of the graph, and removed by their key', () => {
    const g = sample()
    const r = connect(g, { source: ID(3), target: ID(4) })
    if (!r.ok) throw new Error(r.reason)
    expect(pathFrom(r.graph)).toEqual([ID(1), ID(2), ID(3), ID(4)])
    expect(disconnect(r.graph, [connectionKey({ source: ID(2), target: ID(3) })]).connections).toEqual([{ source: ID(1), target: ID(2) }, { source: ID(3), target: ID(4) }])
  })

  it('refuse each thing that would break one path, with why', () => {
    const g = sample()
    const why = (source: number | string, target: number | string) => {
      const v = checkConnection(g, { source: typeof source === 'number' ? ID(source) : source, target: typeof target === 'number' ? ID(target) : target })
      return v.ok ? 'ok' : v.reason
    }
    expect(why(4, 4)).toBe('A step can’t hand on to itself.')
    expect(why(4, 1)).toBe('Input is where the flow starts. Nothing hands on to it.')
    expect(why(1, 2)).toBe('They’re already connected.')
    expect(why(1, 4)).toBe('Input already hands on to Console 1. One path only: disconnect that first.')
    expect(why(4, 2)).toBe('Console 1 already receives from Input. A step takes one input.')
    expect(why(3, 'nowhere')).toBe('Connections are between steps of this Workflow.')
    expect(why('nowhere', 4)).toBe('Connections are between steps of this Workflow.')
    expect(why(3, 4)).toBe('ok')
    // A loop, once the start is out of the way: Console 1 → Transform → Console 2 → Console 1.
    let h = disconnect(g, [connectionKey({ source: ID(1), target: ID(2) })])
    const r = connect(h, { source: ID(3), target: ID(4) })
    if (!r.ok) throw new Error(r.reason)
    h = r.graph
    expect(checkConnection(h, { source: ID(4), target: ID(2) })).toEqual({ ok: false, reason: 'That would make a loop. The flow runs one way.' })
  })

  it('never change either step: connecting is only a connection', () => {
    const g = sample()
    const r = connect(g, { source: ID(3), target: ID(4) })
    if (!r.ok) throw new Error(r.reason)
    expect(r.graph.steps).toEqual(g.steps)
  })

  it('move by an end, judged without the connection being moved', () => {
    const g = sample()
    const old = { source: ID(2), target: ID(3) }
    const r = reconnect(g, old, { source: ID(2), target: ID(4) })
    if (!r.ok) throw new Error(r.reason)
    expect(r.graph.connections).toEqual([{ source: ID(1), target: ID(2) }, { source: ID(2), target: ID(4) }])
    expect(reconnect(g, old, { source: ID(2), target: ID(1) })).toMatchObject({ ok: false })
  })
})

describe('Unfinished drafts', () => {
  it('are legitimate: empty, without a start, disconnected, or with an unfinished path', () => {
    for (const graph of [
      emptyGraph(),
      addStep(emptyGraph(), TRANSFORM, ID(1), { x: 0, y: 0 }),
      removeStep(sample(), ID(1)),
      sample(),
    ]) expect(parseGraph(frozen(graph))).toEqual({ graph })
  })

  it('accept every draft saved before steps existed', () => {
    expect(parseGraph({ steps: [], connections: [] })).toEqual({ graph: emptyGraph() })
    expect(parseGraph({ connections: [], steps: [] })).toEqual({ graph: emptyGraph() })
  })
})

describe('Reading a graph from a request', () => {
  const step = (over: Record<string, unknown> = {}) => ({ id: ID(1), kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 0, y: 0 }, ...over })
  const problems = (graph: unknown) => {
    const r = parseGraph(graph)
    return 'problems' in r ? r.problems : []
  }

  it('refuses shapes that aren’t a graph', () => {
    for (const graph of [null, [], {}, { steps: [] }, { steps: {}, connections: [] }, { steps: [], connections: [], layout: {} }]) {
      expect(problems(graph)).toEqual(['Send its graph as its steps and connections.'])
    }
  })

  it('refuses steps Orbit doesn’t have, exactly: unknown kinds, Features or versions, extra or missing parts', () => {
    expect(problems({ steps: [step({ kind: 'record' })], connections: [] })).toEqual(['Step 1 isn’t a kind of step Orbit has: an Input, or a Feature.'])
    const unknown = ['Step 1 must invoke a Feature Orbit has, exactly: Console v1 or Transform v1.']
    expect(problems({ steps: [step({ feature: { id: 'orbit.email', version: 1 } })], connections: [] })).toEqual(unknown)
    expect(problems({ steps: [step({ feature: { id: 'orbit.transform', version: 4 } })], connections: [] })).toEqual(unknown)
    // Versions are numbers now, not only 1, but still exactly ones Orbit has: never text, a fraction, or a name's case changed.
    for (const feature of [{ id: 'orbit.console', version: '1' }, { id: 'orbit.console', version: 1.5 }, { id: 'orbit.console', version: 0 }, { id: 'Orbit.Console', version: 1 }, { id: 'orbit.console', version: Number.MAX_SAFE_INTEGER + 1 }]) {
      expect(problems({ steps: [step({ feature })], connections: [] }), JSON.stringify(feature)).toEqual(unknown)
    }
    expect(problems({ steps: [step({ feature: { id: 'orbit.console', version: 1, latest: true } })], connections: [] })).toHaveLength(1)
    expect(problems({ steps: [step({ feature: undefined })], connections: [] })).toHaveLength(1)
    expect(problems({ steps: [step({ config: {} })], connections: [] })).toEqual(['Step 1 has something steps don’t have: config.'])
    expect(problems({ steps: [{ id: ID(1), kind: 'input', position: { x: 0, y: 0 }, feature: { id: 'orbit.console', version: 1 } }], connections: [] }))
      .toEqual(['Step 1 has something steps don’t have: feature.'])
  })

  it('refuses identities that aren’t a step’s own', () => {
    for (const id of ['console-1', '', 42, null, 'ABCDEF00-0000-4000-8000-000000000001']) expect(problems({ steps: [step({ id })], connections: [] })).toEqual(['Step 1 needs its own identity.'])
    expect(problems({ steps: [step(), step({ position: { x: 300, y: 0 } })], connections: [] })).toEqual(['Each step needs its own identity: two steps share one.'])
  })

  it('refuses places that aren’t whole numbers within the canvas', () => {
    for (const position of [{ x: 0.5, y: 0 }, { x: 0 }, { x: 0, y: 0, z: 0 }, { x: '0', y: 0 }, { x: POSITION_LIMIT + 1, y: 0 }, { x: Number.NaN, y: 0 }, null]) {
      expect(problems({ steps: [step({ position })], connections: [] })).toHaveLength(1)
    }
    expect(problems({ steps: [step({ position: { x: -POSITION_LIMIT, y: POSITION_LIMIT } })], connections: [] })).toEqual([])
  })

  it('refuses a second Input (or Example data beside one), and more steps than a Workflow may have', () => {
    expect(problems({ steps: [step({ kind: 'input' }), step({ id: ID(2), kind: 'input' })].map(({ feature: _f, ...s }) => s), connections: [] }))
      .toEqual(['A Workflow has one Input: it starts in one place.'])
    expect(problems({ steps: [step({ kind: 'input' }), step({ id: ID(2), kind: 'example' })].map(({ feature: _f, ...s }) => s), connections: [] }))
      .toEqual(['A Workflow has one Input: it starts in one place.'])
    const many = Array.from({ length: WORKFLOW_STEPS_MAX + 1 }, (_, i) => step({ id: ID(i + 1) }))
    expect(problems({ steps: many, connections: [] })).toEqual([`A Workflow has at most ${WORKFLOW_STEPS_MAX} steps.`])
    expect(problems({ steps: many.slice(1), connections: [] })).toEqual([])
  })

  it('refuses every connection the one-path rules refuse, naming which', () => {
    const g = frozen(sample())
    const withConnections = (connections: unknown[]) => problems({ steps: g.steps, connections })
    expect(withConnections([{ source: ID(4), target: ID(4) }])).toEqual(['Connection 1: A step can’t hand on to itself.'])
    expect(withConnections([{ source: ID(4), target: ID(1) }])).toEqual(['Connection 1: Input is where the flow starts. Nothing hands on to it.'])
    expect(withConnections([{ source: ID(2), target: ID(3) }, { source: ID(2), target: ID(3) }])).toEqual(['Connection 2: They’re already connected.'])
    expect(withConnections([{ source: ID(2), target: ID(3) }, { source: ID(2), target: ID(4) }])).toEqual(['Connection 2: Console 1 already hands on to Transform. One path only: disconnect that first.'])
    expect(withConnections([{ source: ID(2), target: ID(3) }, { source: ID(4), target: ID(3) }])).toEqual(['Connection 2: Transform already receives from Console 1. A step takes one input.'])
    expect(withConnections([{ source: ID(2), target: ID(3) }, { source: ID(3), target: ID(4) }, { source: ID(4), target: ID(2) }])).toEqual(['Connection 3: That would make a loop. The flow runs one way.'])
    expect(withConnections([{ source: ID(2), target: ID(9) }])).toEqual(['Connection 1: Connections are between steps of this Workflow.'])
    expect(withConnections([{ from: ID(2), to: ID(3) }])).toEqual(['Connection 1 must name the step it’s from and the step it’s to.'])
    expect(withConnections([{ source: ID(2), target: ID(3), label: 'x' }])).toEqual(['Connection 1 must name the step it’s from and the step it’s to.'])
  })
})

describe('Comparing drafts', () => {
  it('is about what the graph says: the order of keys, steps or connections doesn’t make a change', () => {
    const g = sample()
    const shuffled: WorkflowGraph = { steps: [...g.steps].reverse(), connections: [...g.connections].reverse() }
    expect(canonicalGraph(shuffled)).toBe(canonicalGraph(g))
    const draft = (graph: WorkflowGraph) => ({ name: 'W', description: '', graph })
    expect(sameDraft(draft(g), draft(shuffled))).toBe(true)
    expect(sameDraft(draft(g), draft(moveSteps(g, new Map([[ID(4), { x: 301, y: 200 }]]))))).toBe(false) // a place is content
    expect(sameDraft(draft(g), draft(disconnect(g, [connectionKey(g.connections[0]!)])))).toBe(false)
  })
})

describe('The Input: where a journey begins (M9.2)', () => {
  const PERSON = { id: '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9d01', version: 3 }
  const at = { x: 0, y: 0 }
  const parsed = (step: Record<string, unknown>) => parseGraph({ steps: [{ id: ID(1), kind: 'input', position: at, ...step }], connections: [] })

  it('says what it expects (an exact Definition version), or nothing yet, with an optional sample: exactly that', () => {
    expect(parsed({})).toEqual({ graph: { steps: [{ id: ID(1), kind: 'input', position: at }], connections: [] } })
    expect(parsed({ definition: PERSON })).toEqual({ graph: { steps: [{ id: ID(1), kind: 'input', position: at, definition: PERSON }], connections: [] } })
    expect(parsed({ definition: PERSON, sample: { name: 'Sam', age: '7a', ok: true } })).toMatchObject({ graph: { steps: [{ sample: { name: 'Sam', age: '7a', ok: true } }] } })
    expect(parsed({ sample: { name: 'Sam' } })).toEqual({ problems: ['Step 1: a sample needs the Definition version it follows.'] })
    expect(parsed({ definition: PERSON, sample: {} })).toEqual({ problems: ['Step 1: its sample holds what’s authored for its Definition, or isn’t there at all.'] })
    expect(parsed({ definition: PERSON, sample: { age: 7 } })).toEqual({ problems: ['Step 1: its sample values are kept as authored: text, yes or no, or properties.'] })
    expect(parsed({ definition: { id: PERSON.id } })).toEqual({ problems: ['Step 1: its Input must name exactly one version of a Definition.'] })
    expect(parsed({ definition: PERSON, source: 'manual' })).toEqual({ problems: ['Step 1 has something steps don’t have: source.'] }) // never where its Value comes from
  })

  it('is configured without touching anything else: an emptied sample is no sample, and a sample needs a Definition', () => {
    const g: WorkflowGraph = { steps: [{ id: ID(1), kind: 'input', position: { x: 5, y: 6 } }, { id: ID(2), ...CONSOLE, position: at }], connections: [{ source: ID(1), target: ID(2) }] }
    const chosen = configureInput(g, ID(1), { definition: PERSON, sample: { name: 'Sam' } })
    expect(chosen.steps[0]).toEqual({ id: ID(1), kind: 'input', position: { x: 5, y: 6 }, definition: PERSON, sample: { name: 'Sam' } })
    expect(chosen.connections).toEqual(g.connections)
    expect(configureInput(chosen, ID(1), { definition: PERSON, sample: {} }).steps[0]).toEqual({ id: ID(1), kind: 'input', position: { x: 5, y: 6 }, definition: PERSON })
    expect(configureInput(chosen, ID(1), { sample: { name: 'Sam' } }).steps[0]).toEqual({ id: ID(1), kind: 'input', position: { x: 5, y: 6 } })
    expect(g.steps[0]).toEqual({ id: ID(1), kind: 'input', position: { x: 5, y: 6 } }) // never changes what it's given
  })

  it('is what Example data becomes, exactly as migration 022 turns it: the same identity, place and connections; its version; its values as the sample', () => {
    const example = { id: ID(1), kind: 'example' as const, position: { x: 7, y: 8 }, example: { definition: PERSON, values: { name: 'Ada' } } }
    expect(inputFromExample(example)).toEqual({ id: ID(1), kind: 'input', position: { x: 7, y: 8 }, definition: PERSON, sample: { name: 'Ada' } })
    expect(inputFromExample({ ...example, example: { definition: PERSON, values: {} } })).toEqual({ id: ID(1), kind: 'input', position: { x: 7, y: 8 }, definition: PERSON })
    expect(inputFromExample({ id: ID(1), kind: 'example', position: at })).toEqual({ id: ID(1), kind: 'input', position: at })
    const g: WorkflowGraph = { steps: [{ id: ID(2), ...CONSOLE, position: at }, example], connections: [{ source: ID(1), target: ID(2) }] }
    expect(withInput(g)).toEqual({ steps: [g.steps[0], inputFromExample(example)], connections: g.connections })
    // Read as an Input wherever a Workflow's start is asked for, until the transition ends.
    expect(workflowEntry(g)).toEqual({ id: ID(1), definition: PERSON, sample: { name: 'Ada' } })
    expect(workflowEntry(withInput(g))).toEqual(workflowEntry(g))
    expect(workflowEntry(emptyGraph())).toBeNull()
    // Still accepted in a draft (an older client may send it), never added by Orbit any more.
    expect(parseGraph(g)).toEqual({ graph: g })
  })
})
