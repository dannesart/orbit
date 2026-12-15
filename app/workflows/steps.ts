// What the Designer offers and shows about steps, apart from its components so it can be tested
// without a browser. The steps themselves, their identities and every rule about connecting them are
// Orbit's model (shared/features/workflowGraph.ts); this only says them for people and decides where
// a new step is first drawn.
import {
  type StepPosition, type WorkflowGraph, type WorkflowStep, WORKFLOW_STEPS_MAX,
  connectionsOf, featureKey, inputFromExample, isStartStep, pathFrom, stepLabel,
} from '#shared/features/workflowGraph'
import { type Feature, type FeatureRef, type FeatureVersion, offeredVersions, resolveFeature } from '#shared/features/featureCatalogue'
import type { DefinitionRef, Resolve } from '#shared/features/definitions'
import type { Appearance } from '../definitions/appearance'
import type { MappingStanding } from '../mappings/standing'
import { featurePath } from '../features/library'

/** The Input's icon (and Example data's, in runs recorded before it), or a Feature's glyph as its catalogue entry names it. */
export type StepIconName = 'input' | 'example' | Feature['glyph']

/** What the Input asks, until it knows what a Workflow starts with. */
export const INPUT_QUESTION = 'What are we starting with?'

/**
 * What can be added: the Input, then every Feature version offered for new steps, as Orbit's Feature
 * catalogue has them (featureCatalogue.ts). A version no longer offered isn't here, but a step that
 * already uses it stays valid.
 */
export interface StepChoice {
  /** The Input, or the Feature version's exact identity ("orbit.console@1"). */
  key: string
  icon: StepIconName
  title: string
  /** What it is, in a few words. */
  text: string
  step: { kind: 'input' } | { kind: 'feature'; feature: FeatureRef }
}
export const STEP_CHOICES: readonly StepChoice[] = [
  { key: 'input', icon: 'input', title: 'Input', text: 'Where the journey begins', step: { kind: 'input' } },
  ...offeredVersions().map(({ feature, version }): StepChoice => ({
    key: featureKey(version),
    icon: feature.glyph,
    title: version.name,
    text: feature.summary,
    step: { kind: 'feature', feature: { id: version.id, version: version.version } },
  })),
]

/** Why a choice can't be added to this graph now; null when it can. */
export function unavailable(graph: WorkflowGraph, choice: StepChoice): string | null {
  if (graph.steps.length >= WORKFLOW_STEPS_MAX) return `A Workflow has at most ${WORKFLOW_STEPS_MAX} steps.`
  if (choice.step.kind === 'input' && graph.steps.some(isStartStep)) return 'This Workflow already has its Input.'
  return null
}

export const iconOf = (step: WorkflowStep): StepIconName => (step.kind !== 'feature' ? 'input' : resolveFeature(step.feature)?.feature.glyph ?? 'transform')

/** A Feature step's version, as Orbit's catalogue specifies it (null for the Input, or one that doesn't resolve). */
export const specOf = (step: WorkflowStep): FeatureVersion | null => (step.kind === 'feature' ? resolveFeature(step.feature)?.version ?? null : null)

/** Whether a step is a Feature step configured by a Mapping that Orbit can make now (its implementation says so). */
export const configuredByMapping = (step: WorkflowStep): boolean => {
  const spec = specOf(step)
  return !!spec && spec.contract.kind === 'configured' && spec.contract.by === 'mapping' && spec.implementation.configuration === 'available'
}

/** Where a Feature version's specification is, in the workspace's Feature Library: exactly that version. */
export const featureSpecPath = (workspaceId: string, ref: FeatureRef) => featurePath(workspaceId, ref.id, ref.version)

/** One step on the canvas, compactly: what it is, never its configuration (there's none yet) or anything invented. */
export interface StepCardView {
  /** "Start", its place on the path from the start step, or "–" when it isn't on that path. */
  badge: string
  icon: StepIconName
  /** Its title, told apart from others of its kind when needed: "Console 2". */
  title: string
  /** What it is: "Start step" or "Feature v1". */
  kind: string
  /** Its exact identity, quietly: "orbit.console@1". */
  identity: string | null
  /** How it stands, briefly: unconfigured, what's wrong, or ready. Never anything invented. */
  note: string
  /** How loudly: normal is quiet, problems are noticeable, readiness reassures. */
  tone: 'quiet' | 'problem' | 'ready'
  /** The Definition version it works with, when it has one: named and shown as the Definition is. */
  contract: { label: string; appearance: Appearance | null } | null
  /** A second, quieter line: a Mapping draft's changes, said apart from what's applied. */
  detail?: string | null
}

/** How the Designer reads Definitions: the workspace's own catalogue (resolved exactly, named as published). */
export interface StepLook {
  resolve: Resolve
  label: (ref: DefinitionRef) => string
  appearance: (ref: DefinitionRef) => Appearance | null
  /** How a step's Mapping stands (Transform steps whose configuration Orbit can make), from the server's summary; null while it's on its way. */
  mapping?: (stepId: string) => MappingStanding | null
  /**
   * The workspace's Definitions couldn't be loaded: nothing can be resolved or named (labels are bare
   * versions), and nothing is said about a Definition beyond that. Never "can't be found here".
   */
  failed?: boolean
}

export function stepCard(graph: WorkflowGraph, step: WorkflowStep, look?: StepLook): StepCardView {
  const path = pathFrom(graph)
  const at = path.indexOf(step.id)
  const base = {
    badge: at === 0 ? 'Start' : at > 0 ? String(at) : '–',
    icon: iconOf(step),
    title: stepLabel(graph, step.id),
    kind: step.kind !== 'feature' ? 'Where it begins' : `Feature v${step.feature.version}`,
    identity: step.kind === 'feature' ? featureKey(step.feature) : null,
  }
  if (step.kind === 'feature') {
    const spec = specOf(step)
    const mapping = configuredByMapping(step) ? look?.mapping?.(step.id) : null
    if (mapping) {
      const builds = mapping.builds
      return { ...base, note: mapping.note, tone: mapping.tone, detail: mapping.draft, contract: builds ? { label: look!.label(builds), appearance: look!.appearance(builds) } : null }
    }
    // Its Mapping's standing isn't known yet (nothing looked up, or on its way): never "Not set up yet".
    if (configuredByMapping(step)) return { ...base, note: 'Loading its Mapping…', tone: 'quiet', contract: null }
    return { ...base, note: spec?.configuration === null ? 'Nothing to set up' : 'Not set up yet', tone: 'quiet', contract: null }
  }
  // The Input: what it expects, never a Value (one is given each time it runs). Its sample is said apart, quietly.
  const input = step.kind === 'example' ? inputFromExample(step) : step
  const definition = input.definition
  if (!definition) return { ...base, note: INPUT_QUESTION, tone: 'quiet', contract: null }
  const contract = { label: look ? look.label(definition) : `v${definition.version}`, appearance: look?.appearance(definition) ?? null }
  const detail = input.sample ? 'With a sample' : null
  if (!look) return { ...base, note: 'Loading its Definition…', tone: 'quiet', contract, detail }
  if (look.failed) return { ...base, note: 'Its Definition couldn’t be loaded', tone: 'problem', contract, detail }
  if (!look.resolve(definition)) return { ...base, note: 'Its Definition can’t be found here', tone: 'problem', contract, detail }
  return { ...base, note: 'Given each time it runs', tone: 'ready', contract, detail }
}

/** A step's connections, in words, for its inspector: what it receives from and hands on to. */
export function stepLinks(graph: WorkflowGraph, id: string) {
  const links = connectionsOf(graph, id)
  const into = links.find((c) => c.target === id)
  const out = links.find((c) => c.source === id)
  return {
    from: into ? { key: `${into.source}->${into.target}`, label: stepLabel(graph, into.source) } : null,
    to: out ? { key: `${out.source}->${out.target}`, label: stepLabel(graph, out.target) } : null,
    count: links.length,
  }
}

/** Card size on the canvas (StepNode is this wide), and the room kept around each. */
export const CARD = { width: 224, height: 112, gap: 64 } as const

/**
 * Where a new step is first drawn: at `near` (the middle of what's in view), moved right, then down,
 * until it overlaps no other step. Whole canvas units, as positions are kept.
 */
export function placeNewStep(graph: WorkflowGraph, near: StepPosition): StepPosition {
  const overlaps = (p: StepPosition) => graph.steps.some((s) =>
    Math.abs(s.position.x - p.x) < CARD.width + CARD.gap / 2 && Math.abs(s.position.y - p.y) < CARD.height + CARD.gap / 2)
  const start = { x: Math.round(near.x - CARD.width / 2), y: Math.round(near.y - CARD.height / 2) }
  for (let row = 0; row < 20; row++) {
    for (let col = 0; col < 20; col++) {
      const p = { x: start.x + col * (CARD.width + CARD.gap), y: start.y + row * (CARD.height + CARD.gap) }
      if (!overlaps(p)) return p
    }
  }
  return start
}

/** A step's new identity: random, never derived from anything about it. */
export const newStepId = (): string => crypto.randomUUID()

/** A dragged position, as positions are kept: whole canvas units. */
export const wholePosition = (p: StepPosition): StepPosition => ({ x: Math.round(p.x), y: Math.round(p.y) })

/**
 * The moves to keep from the canvas library's node changes: a step whose move has ended (a drag let
 * go, or an arrow key), at its new place in whole canvas units, when that's really somewhere else.
 * Changes mid-drag, selection and anything else are never draft content.
 */
export function committedMoves(changes: readonly { type: string; id: string; position?: StepPosition; dragging?: boolean }[], graph: WorkflowGraph): Map<string, StepPosition> {
  const moves = new Map<string, StepPosition>()
  for (const c of changes) {
    if (c.type !== 'position' || !c.position || c.dragging) continue
    const step = graph.steps.find((s) => s.id === c.id)
    const p = wholePosition(c.position)
    if (step && (step.position.x !== p.x || step.position.y !== p.y)) moves.set(c.id, p)
  }
  return moves
}
