// A Draft's Save history (docs/domain/workflows.md, "Save history"), shared by the server (which reads it)
// and the app (which shows it): what a comment may be, and what each save changed, in plain words.
//
// What changed is worked out from two checkpoints, the save's and the one before it: never recorded, and
// never mistaken for what a person said about it (their comment).
import { resolveFeature } from './featureCatalogue'
import { type WorkflowGraph, type WorkflowStep, canonicalGraph } from './workflowGraph'

export const SAVE_COMMENT_MAX = 280
/** The most saves a history shows, newest first: one that holds more says it shows the latest, never a total. */
export const SAVES_SHOWN = 50

/** A comment from a request: optional (absent, null or only spaces is none), trimmed, at most 280 characters. */
export function parseSaveComment(input: unknown): { comment: string | null } | { error: string } {
  if (input === undefined || input === null) return { comment: null }
  if (typeof input !== 'string') return { error: 'A comment is text.' }
  const comment = input.trim()
  if ([...comment].length > SAVE_COMMENT_MAX) return { error: `Keep the comment under ${SAVE_COMMENT_MAX} characters.` }
  if (/[^\P{Cc}\n]/u.test(comment)) return { error: 'That comment has characters we can’t use.' }
  return { comment: comment || null }
}

/** A graph without its Input's sample: what history keeps of it. A sample is illustrative, and never runs. */
export function withoutSample(graph: WorkflowGraph): WorkflowGraph {
  return {
    ...graph,
    steps: graph.steps.map((s) => {
      if (s.kind !== 'input' || !s.sample) return s
      const { sample: _sample, ...rest } = s
      return rest
    }),
  }
}

interface Design { name: string; description: string; graph: WorkflowGraph }

/** Whether two drafts differ at most in their Input's sample: nothing for history to keep. */
export const onlySampleDiffers = (a: Design, b: Design) =>
  a.name.trim() === b.name.trim() && a.description.trim() === b.description.trim()
  && canonicalGraph(withoutSample(a.graph)) === canonicalGraph(withoutSample(b.graph))

/** The exact Mapping version a step had applied at a save. */
export interface SavedMapping { stepId: string; mappingId: string; version: number }
/** What a checkpoint holds, as what changed is worked out from it. */
export interface Checkpoint extends Design { mappings: SavedMapping[] }

const titleOf = (step: WorkflowStep) => (step.kind === 'feature' ? resolveFeature(step.feature)?.version.name ?? 'a step' : 'Input')
const countSteps = (n: number) => (n === 1 ? 'a step' : `${n} steps`)
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const contractOf = (s: WorkflowStep) => {
  const d = s.kind === 'input' ? s.definition : s.kind === 'example' ? s.example?.definition : undefined
  return d ? [d.id, d.version] : null
}
const featureOf = (s: WorkflowStep) => (s.kind === 'feature' ? [s.feature.id, s.feature.version] : null)

/** What a save changed since the one before it, each in a few words. Moving steps is said only when it's all there is. */
export function changesBetween(before: Checkpoint, after: Checkpoint): string[] {
  const was = new Map(before.graph.steps.map((s) => [s.id, s]))
  const is = new Map(after.graph.steps.map((s) => [s.id, s]))
  const says: string[] = []
  if (before.name !== after.name) says.push('Renamed the Workflow')
  if (before.description !== after.description) says.push('Changed the description')
  const added = [...is.keys()].filter((id) => !was.has(id)).length
  const removed = [...was.keys()].filter((id) => !is.has(id)).length
  if (added) says.push(`Added ${countSteps(added)}`)
  if (removed) says.push(`Removed ${countSteps(removed)}`)
  const kept = after.graph.steps.filter((s) => was.has(s.id)).map((s) => [was.get(s.id)!, s] as const)
  if (kept.some(([a, b]) => !same(contractOf(a), contractOf(b)))) says.push('Changed what the Input expects')
  const replaced = kept.filter(([a, b]) => !same(featureOf(a), featureOf(b))).length
  if (replaced) says.push(`Changed the Feature of ${countSteps(replaced)}`)
  for (const [, step] of kept) {
    const now = after.mappings.find((m) => m.stepId === step.id)
    const then = before.mappings.find((m) => m.stepId === step.id)
    if (now && (now.mappingId !== then?.mappingId || now.version !== then.version)) says.push(`Applied Mapping v${now.version} to ${titleOf(step)}`)
  }
  // Connecting a step that was added, or losing a removed one's connections, is part of that.
  const connections = (c: Checkpoint) => canonicalGraph({ steps: [], connections: c.graph.connections })
  if (!added && !removed && connections(before) !== connections(after)) says.push('Changed how steps connect')
  return says.length ? says : ['Moved steps']
}

/** "Added a step, changed the description": one line, as a sentence reads. */
export const changeWords = (changes: readonly string[]) => changes.map((c, i) => (i ? c[0]!.toLowerCase() + c.slice(1) : c)).join(', ')
