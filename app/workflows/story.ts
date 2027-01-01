// A Workflow's journey as a story people can read: "This Workflow takes a Candidate, transforms it into
// an Employee and displays the result." Made from the saved configuration every time, never written or
// kept anywhere. It says what the Workflow is configured to do, never that anything has run.
//
// Who says what. Each Feature version brings its own phrase, as plain data (featureCatalogue.ts,
// Feature.phrases); nothing here knows which Feature it is telling about. Orbit owns the rest: the
// order (connections only), the grammar, which Definition each mention means, and where references lead.
//
// What's true. A step is told only when it's established: what reaches it is exactly what it expects (the
// rule a run follows), and its applied Mapping, never a draft, says what it makes. The story stops at the
// first step where that isn't so, and says why. Nothing here says the Workflow is ready to run.
import { type DefinitionRef, type Resolve, sameDefinition } from '#shared/features/definitions'
import { type FeatureRef, featureKey, resolveFeature } from '#shared/features/featureCatalogue'
import { type WorkflowGraph, pathFrom, stepLabel, withInput, workflowEntry } from '#shared/features/workflowGraph'
import type { MappingStepSummary } from '~~/server/utils/mappings'

export type StoryPart =
  | { kind: 'text'; text: string }
  /** A Definition, by its exact version. Its words hold the version only where the story needs it. */
  | { kind: 'definition'; definition: DefinitionRef; text: string }
  /** What a step does: it opens the step's Mapping, or its exact Feature version. */
  | { kind: 'action'; text: string; stepId: string; feature: FeatureRef; opens: 'mapping' | 'feature' }

/** Where the story stops short of its end, and what can be done about it. */
export interface StoryGap {
  reason: 'no_input' | 'no_definition' | 'nothing_after' | 'not_set_up' | 'incompatible' | 'not_found' | 'cannot_run' | 'not_loaded'
  tone: 'quiet' | 'problem'
  parts: StoryPart[]
  /** Where it's put right; null when there's nowhere, or this person may not. */
  action: { words: string; opens: 'designer' } | { words: string; opens: 'mapping'; stepId: string } | { words: string; opens: 'retry' } | null
}

export interface Story {
  /** Whole sentences, in paragraphs short enough to read. Empty when nothing can be told yet. */
  paragraphs: StoryPart[][]
  gap: StoryGap | null
  /** Steps that aren't part of it, said quietly. */
  apart: string | null
}

export interface StoryFacts {
  resolve: Resolve
  /** How a step's Mapping stands, from the server; 'unavailable' when it couldn't be loaded. */
  mapping: (stepId: string) => MappingStepSummary | null | 'unavailable'
  /** Whether this person may change the Workflow. */
  mayEdit: boolean
  /** Orbit's Feature catalogue (another in tests). */
  feature?: typeof resolveFeature
}

// --- Words around a Definition's name ---

const UNCOUNTED = /\b(information|data|equipment|feedback|software|hardware|furniture|advice|news|money|stock|staff)$/i
const IRREGULAR_PLURAL = /\b(people|children|men|women|criteria)$/i
const plural = (name: string) => IRREGULAR_PLURAL.test(name) || (/[a-z]s$/i.test(name) && !/(ss|us|is|news)$/i.test(name))

/** "a ", "an ", or nothing when the name doesn't say which is right: no article reads better than a wrong one. */
export function article(name: string): 'a ' | 'an ' | '' {
  const first = name.trim().split(/[\s\-/]/)[0] ?? ''
  if (!/^[a-z]/i.test(first) || plural(name.trim()) || UNCOUNTED.test(name.trim())) return ''
  if (/^[A-Z0-9]+$/.test(first)) return '' // an abbreviation: how it's said isn't known
  if (/^(hour|honest|honou?r|heir)/i.test(first)) return 'an '
  if (/^(uni(?![nmd])|us(e|a|u)|util|eu|onc?e$)/i.test(first)) return 'a '
  return /^[aeiou]/i.test(first) ? 'an ' : 'a '
}

// --- The story ---

interface Told { id: string; feature: FeatureRef; phrase: string; mapped: boolean; input: DefinitionRef; output: DefinitionRef }

const text = (words: string): StoryPart => ({ kind: 'text', text: words })
const OPENERS = ['It then ', 'After that, it ', 'Next, it '] as const
const CLAUSES_MAX = 4
const SENTENCES_MAX = 3

export function storyOf(saved: WorkflowGraph, facts: StoryFacts): Story {
  const graph = withInput(saved)
  const { resolve, mayEdit, feature: find = resolveFeature } = facts
  const inDesigner = (words: string): StoryGap['action'] => (mayEdit ? { words, opens: 'designer' } : null)
  const untold = (reason: StoryGap['reason'], tone: StoryGap['tone'], words: string, action: StoryGap['action']): Story =>
    ({ paragraphs: [], gap: { reason, tone, parts: [text(words)], action }, apart: null })

  const entry = workflowEntry(graph)
  if (!entry) return untold('no_input', 'quiet', 'This Workflow has no Input yet.', inDesigner('Add one in the Designer'))
  const takes = entry.definition
  if (!takes) return untold('no_definition', 'quiet', 'What this Workflow takes isn’t chosen yet.', inDesigner('Choose it in the Designer'))
  if (!resolve(takes)) return untold('not_found', 'problem', 'The Definition this Workflow takes can’t be found here.', inDesigner('Choose another in the Designer'))

  // 1. What's established, step by step, until something isn't.
  const path = pathFrom(graph)
  const told: Told[] = []
  let at = takes
  let stop: { reason: StoryGap['reason']; stepId: string; started?: boolean; expects?: DefinitionRef } | null = null
  for (const id of path.slice(1)) {
    const step = graph.steps.find((s) => s.id === id)!
    const found = step.kind === 'feature' ? find(step.feature) : null
    if (!found || found.version.implementation.execution !== 'available') { stop = { reason: 'cannot_run', stepId: id }; break }
    const { feature, version } = found
    const ref = { id: version.id, version: version.version }
    const phrase = feature.phrases[version.version] ?? `[runs ${version.name}]`
    if (version.contract.kind === 'pass-through') {
      told.push({ id, feature: ref, phrase, mapped: false, input: at, output: at })
      continue
    }
    const summary = facts.mapping(id)
    if (summary === 'unavailable') { stop = { reason: 'not_loaded', stepId: id }; break }
    const applied = summary?.applied
    if (!applied) { stop = { reason: 'not_set_up', stepId: id, started: !!summary?.draft }; break }
    if (!resolve(applied.input) || !resolve(applied.output)) { stop = { reason: 'not_found', stepId: id }; break }
    if (!sameDefinition(applied.input, at)) { stop = { reason: 'incompatible', stepId: id, expects: applied.input }; break }
    told.push({ id, feature: ref, phrase, mapped: true, input: at, output: applied.output })
    at = applied.output
  }

  // 2. A version is part of a name only where two versions of one Definition are in the story.
  const named = [takes, ...told.map((t) => t.output), ...(stop?.expects ? [stop.expects] : [])]
  const nameOf = (ref: DefinitionRef) => {
    const name = resolve(ref)!.name
    return named.some((d) => d.id === ref.id && d.version !== ref.version) ? `${name} v${ref.version}` : name
  }
  const mention = (ref: DefinitionRef, before: string): StoryPart[] => [...(before ? [text(before)] : []), { kind: 'definition', definition: ref, text: nameOf(ref) }]
  const some = (ref: DefinitionRef) => article(resolve(ref)!.name)

  // 3. Clauses, gathered into sentences.
  const sentences: StoryPart[][][] = [[[text('takes '), ...mention(takes, some(takes))]]]
  let made = false // this sentence already makes something
  let fresh = false // what was just made hasn't been mentioned again
  told.forEach((step, i) => {
    const makes = step.phrase.includes('{output}')
    const starts = (makes && made) || sentences.at(-1)!.length >= CLAUSES_MAX
    if (starts) { sentences.push([]); made = false }
    const it = plural(resolve(step.input)!.name) ? 'them' : 'it'
    const clause: StoryPart[] = []
    // "[…]" is what opens the step; a Definition inside it is said in words, so no link holds another.
    for (const piece of step.phrase.split(/(\[[^\]]*\]|\{input\}|\{output\})/).filter(Boolean)) {
      if (piece === '{input}') clause.push(...(starts ? mention(step.input, 'the ') : [text(it)]))
      else if (piece === '{output}') clause.push(...mention(step.output, sameDefinition(step.input, step.output) ? 'a new ' : some(step.output)))
      else if (piece.startsWith('[')) {
        const words = piece.slice(1, -1).replace('{input}', starts ? `the ${nameOf(step.input)}` : fresh ? 'the result' : it)
        clause.push({ kind: 'action', text: words, stepId: step.id, feature: step.feature, opens: step.mapped ? 'mapping' : 'feature' })
      } else clause.push(text(piece))
    }
    const before = told[i - 1]
    if (!makes && before && featureKey(before.feature) === featureKey(step.feature)) clause.push(text(' again'))
    sentences.at(-1)!.push(clause)
    made ||= makes
    fresh = makes
  })

  const spoken = sentences.map((clauses, i): StoryPart[] => {
    const last = i === sentences.length - 1
    const opener = i === 0 ? 'This Workflow ' : last && !stop && i > 1 ? 'Finally, it ' : OPENERS[(i - 1) % OPENERS.length]!
    return [text(opener), ...clauses.flatMap((c, n) => (n === 0 ? c : [text(n === clauses.length - 1 ? ' and ' : ', '), ...c])), text('.')]
  })
  // Long stories breathe: as many even paragraphs as it takes.
  const size = Math.ceil(spoken.length / Math.ceil(spoken.length / SENTENCES_MAX))
  const paragraphs: StoryPart[][] = []
  for (let i = 0; i < spoken.length; i += size) paragraphs.push(spoken.slice(i, i + size).flatMap((s, n) => (n ? [text(' '), ...s] : s)))

  // 4. Where it stops, and what to do about it.
  let gap: StoryGap | null = null
  if (!stop && path.length === 1) gap = { reason: 'nothing_after', tone: 'quiet', parts: [text('Nothing happens next yet.')], action: inDesigner('Add a step in the Designer') }
  else if (stop) {
    const { reason, stepId, started, expects } = stop
    const mapping = (words: string) => ({ words, opens: 'mapping' as const, stepId })
    if (reason === 'not_set_up') gap = { reason, tone: 'quiet', parts: [text('What happens next isn’t set up yet.')], action: mapping(!mayEdit ? 'Open its Mapping' : started ? 'Continue its Mapping' : 'Set up its Mapping') }
    else if (reason === 'incompatible') {
      const alike = expects!.id !== at.id && resolve(expects!)!.name === resolve(at)!.name
      gap = { reason, tone: 'problem', parts: [text('The next step expects '), ...mention(expects!, alike ? 'a different ' : some(expects!)), text(', so it can’t continue.')], action: mapping(mayEdit ? 'Review its Mapping' : 'Open its Mapping') }
    } else if (reason === 'not_found') gap = { reason, tone: 'problem', parts: [text('A Definition the next step uses can’t be found here.')], action: mapping(mayEdit ? 'Review its Mapping' : 'Open its Mapping') }
    else if (reason === 'not_loaded') gap = { reason, tone: 'problem', parts: [text('What happens next couldn’t be loaded.')], action: { words: 'Try again', opens: 'retry' } }
    else gap = { reason, tone: 'problem', parts: [text('The next step can’t run in Orbit yet.')], action: inDesigner('Open the Designer') }
  }

  const apart = graph.steps.filter((s) => !path.includes(s.id)).map((s) => stepLabel(graph, s.id))
  return { paragraphs, gap, apart: apartWords(apart) }
}

function apartWords(steps: string[]): string | null {
  if (!steps.length) return null
  if (steps.length === 1) return `${steps[0]} isn’t connected, so it isn’t part of this journey.`
  const who = steps.length > 3 ? `${steps.length} steps` : `${steps.slice(0, -1).join(', ')} and ${steps.at(-1)}`
  return `${who} aren’t connected, so they aren’t part of this journey.`
}

/** A story's words alone, as they're read. */
export const storyWords = (parts: readonly StoryPart[]) => parts.map((p) => p.text).join('')
