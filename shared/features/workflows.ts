// Workflows: Orbit's model of one, shared by the server (which decides) and the app (which explains
// before asking). Pure and storage-free, like definitions.ts.
//
// A Workflow is kept in separate parts, each with its own rules:
//
//   identity   A server-issued id, the one workspace it belongs to, and who made it when. Permanent:
//              nothing about it ever changes. Making a Workflow doesn't make it anyone's: it belongs
//              to the workspace.
//   draft      What's being worked on: its name, an optional description, and its graph. Exactly one
//              per Workflow, made with it. A draft may be incomplete and needn't be able to run: an
//              empty one is a legitimate Workflow. Each save that changes something makes its next
//              revision (1, 2, 3, ...), and only from the latest one: a save from an earlier
//              revision is refused, never merged or moved onto the newer one. That number is internal:
//              people are told when it was saved and by whom, never a number.
//   saves      The draft's Save history: an immutable checkpoint for each save, and for each Mapping
//              version applied (workflowSaves.ts). Never published versions.
//   (later)    Published versions, immutable. None exist yet, and saving a draft is never publishing.
//
// The name is for people and is never identity: two Workflows may share one.
//
// The graph: the steps, where they're drawn, and the connections between them (workflowGraph.ts).
// An empty graph is still a legitimate one, so every draft saved before steps existed stays valid.
import { type WorkflowGraph, canonicalGraph, parseGraph } from './workflowGraph'

export { type WorkflowConnection, type WorkflowGraph, type WorkflowStep, emptyGraph } from './workflowGraph'

export const WORKFLOW_NAME_MAX = 64
export const WORKFLOW_DESCRIPTION_MAX = 280

/** What a draft holds: everything a save sends, and everything a revision records. */
export interface WorkflowDraftContent {
  name: string
  /** Optional: '' when there's none. */
  description: string
  graph: WorkflowGraph
}

const length = (text: string) => [...text].length

/** Why a name can't be one, in the words the app shows before asking and the server answers with. */
export function workflowNameProblem(input: string): string | null {
  const name = input.trim()
  if (!name) return 'Give it a name, such as Welcome a new employee.'
  if (length(name) > WORKFLOW_NAME_MAX) return `Keep its name under ${WORKFLOW_NAME_MAX} characters.`
  if (/\p{Cc}/u.test(name)) return 'That name has characters we can’t use.'
  return null
}

/** Why a description can't be one (line breaks are fine; other control characters aren't). */
export function workflowDescriptionProblem(input: string): string | null {
  const description = input.trim()
  if (length(description) > WORKFLOW_DESCRIPTION_MAX) return `Keep its description under ${WORKFLOW_DESCRIPTION_MAX} characters.`
  if (/[^\P{Cc}\n]/u.test(description)) return 'That description has characters we can’t use.'
  return null
}

/** A name from a request: trimmed, 1 to 64 characters, no control characters. */
export function parseWorkflowName(input: unknown): { name: string } | { error: string } {
  if (typeof input !== 'string') return { error: 'Give it a name, such as Welcome a new employee.' }
  const problem = workflowNameProblem(input)
  return problem ? { error: problem } : { name: input.trim() }
}

/** A description from a request: optional (absent is none), trimmed, at most 280 characters. */
export function parseWorkflowDescription(input: unknown): { description: string } | { error: string } {
  if (input === undefined || input === null) return { description: '' }
  if (typeof input !== 'string') return { error: 'A description is text.' }
  const problem = workflowDescriptionProblem(input)
  return problem ? { error: problem } : { description: input.trim() }
}

/** A graph from a request: exactly Orbit's model, sound as a graph (workflowGraph.ts parseGraph). */
export function parseWorkflowGraph(input: unknown): { graph: WorkflowGraph } | { problems: string[] } {
  return parseGraph(input)
}

export type DraftContentResult = { ok: true; value: WorkflowDraftContent } | { ok: false; problems: string[] }

/** A whole draft from a request: its name, description and graph, all three (a missing one is never assumed). */
export function parseDraftContent(input: { name: unknown; description: unknown; graph: unknown }): DraftContentResult {
  if (input.name === undefined || input.description === undefined || input.graph === undefined) {
    return { ok: false, problems: ['Send its name, description and graph together.'] }
  }
  const problems: string[] = []
  const name = parseWorkflowName(input.name)
  if ('error' in name) problems.push(name.error)
  const description = parseWorkflowDescription(input.description)
  if ('error' in description) problems.push(description.error)
  const graph = parseWorkflowGraph(input.graph)
  if ('problems' in graph) problems.push(...graph.problems)
  if ('error' in name || 'error' in description || 'problems' in graph) return { ok: false, problems }
  return { ok: true, value: { name: name.name, description: description.description, graph: graph.graph } }
}

/** Whether two drafts say the same thing: what a save would change, ignoring spaces around the name and description. */
export function sameDraft(a: WorkflowDraftContent, b: WorkflowDraftContent): boolean {
  return a.name.trim() === b.name.trim() && a.description.trim() === b.description.trim()
    && canonicalGraph(a.graph) === canonicalGraph(b.graph)
}

/** "No steps", "1 step", "3 steps". */
export const stepCount = (n: number) => (n === 0 ? 'No steps' : n === 1 ? '1 step' : `${n} steps`)

/** What a save is told when the draft was saved after it was opened. */
export const STALE_DRAFT_WORDS = 'This Workflow was saved after you opened it. Nothing of yours was saved, and your changes are still here.'
/** What a save is told when it would remove or replace a step someone else applied a Mapping to meanwhile. */
export const appliedMeanwhileWords = (name: string | null) =>
  `${name ?? 'Someone'} applied a Mapping to a step you removed or replaced. Nothing of yours was saved, and your changes are still here.`
