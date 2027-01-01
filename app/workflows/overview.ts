// A Workflow's overview, apart from its page so it can be tested without a browser: the journey as
// saved, read-only, in the order information moves through it. Every word here comes from Orbit's own
// derivations, the same the Designer uses: the path from the Input (workflowGraph.ts, pathFrom), each
// step as its card says it (steps.ts, stepCard: what it is and how it stands), and what reaches each
// step by intention (exampleEditor.ts, incomingContract). Nothing is inferred about running: what a
// step receives is the contract established for it, never anything that has been received.
import { type DefinitionRef, sameDefinition } from '#shared/features/definitions'
import { type WorkflowGraph, pathFrom, withInput } from '#shared/features/workflowGraph'
import { incomingContract } from './exampleEditor'
import { type StepCardView, type StepLook, configuredByMapping, specOf, stepCard } from './steps'

export interface JourneyStep {
  id: string
  card: StepCardView
  /** What reaches it, where that's established: the Input's contract, handed on, or what an applied Mapping builds. */
  receives: DefinitionRef | null
  /** Its Mapping can be opened in Mapping Studio (a Transform step whose configuration Orbit can make). */
  mapping: boolean
  /**
   * How its card's contract is said: what the Input expects; what an applied Mapping builds; or, while
   * nothing is applied, what its Mapping's draft would build (the card shows the draft's output then).
   */
  contractWords: 'Expects' | 'Builds' | 'Its draft would build' | null
  /** What its Feature version does beyond handing on, as its specification says; empty for the Input. */
  effects: readonly string[]
}

export interface Journey {
  /** From the Input, along its connections. */
  path: JourneyStep[]
  /** Steps saved in the draft that aren't on that path (not connected to it). */
  apart: JourneyStep[]
}

/**
 * The saved journey. `applied` is what a configured step hands on once it has applied a Mapping (its
 * applied Mapping's output, from the server's summary). A draft saved before the Input is read as the
 * Input it has become, as the Designer reads it. `reads` is what an applied Mapping reads: where that
 * isn't exactly what reaches the step, its card says so, since a run would stop there.
 */
export function journeyOf(saved: WorkflowGraph, look?: StepLook, applied?: (stepId: string) => DefinitionRef | null, reads?: (stepId: string) => DefinitionRef | null): Journey {
  const graph = withInput(saved)
  const order = pathFrom(graph)
  const row = (id: string): JourneyStep => {
    const step = graph.steps.find((s) => s.id === id)!
    const incoming = step.kind === 'feature' ? incomingContract(graph, id, applied) : { kind: 'none' as const }
    const expects = reads?.(id) ?? null
    const fits = incoming.kind !== 'known' || !expects || sameDefinition(incoming.definition, expects)
    const said = stepCard(graph, step, look)
    const card: StepCardView = fits ? said : { ...said, note: `${said.note}, but it reads ${look?.label(expects) ?? `v${expects.version}`}`, tone: 'problem' }
    const contractWords = !card.contract ? null : step.kind !== 'feature' ? 'Expects' : applied?.(id) ? 'Builds' : 'Its draft would build'
    return { id, card, receives: incoming.kind === 'known' ? incoming.definition : null, mapping: configuredByMapping(step), contractWords, effects: specOf(step)?.effects ?? [] }
  }
  return {
    path: order.map(row),
    apart: graph.steps.filter((s) => !order.includes(s.id)).map((s) => row(s.id)),
  }
}

/** The draft as saved, said truthfully: a draft revision, never a published version. */
export function savedWords(revision: number, updatedAt: string): string {
  const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(updatedAt))
  return `Draft revision ${revision}, saved ${when}`
}

