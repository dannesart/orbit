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
//              revision is refused, never merged or moved onto the newer one.
//   (later)    Published versions, immutable, and the evidence of what ran. Neither exists yet, and
//              saving a draft is never publishing.
//
// The name is for people and is never identity: two Workflows may share one.
//
// The graph: the steps and the connections between them. Steps can't be added yet (the Designer's
// next step), so the only graph there is today is the empty one, and that's all that's accepted.
// Its shape is the one steps will extend, so drafts saved now stay valid then.

export const WORKFLOW_NAME_MAX = 64
export const WORKFLOW_DESCRIPTION_MAX = 280

/** A step in a draft's graph. None can be added yet: a type with no values, so none can be written. */
export type WorkflowStep = never
/** A connection between two steps. None yet, as there are no steps to connect. */
export type WorkflowConnection = never

/** What a draft arranges: its steps, and how they connect. */
export interface WorkflowGraph {
  steps: WorkflowStep[]
  connections: WorkflowConnection[]
}

/** A new Workflow's graph: nothing in it, and nothing wrong with that. */
export const emptyGraph = (): WorkflowGraph => ({ steps: [], connections: [] })

/** What a draft holds: everything a save sends, and everything a revision records. */
export interface WorkflowDraftContent {
  name: string
  /** Optional: '' when there's none. */
  description: string
  graph: WorkflowGraph
}

const length = (text: string) => [...text].length
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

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

/**
 * A graph from a request: exactly `{ steps, connections }`, both lists, and nothing else. Steps
 * can't be added yet, so both must be empty; anything in them is refused, never dropped.
 */
export function parseWorkflowGraph(input: unknown): { graph: WorkflowGraph } | { error: string } {
  if (!isPlainObject(input) || Object.keys(input).sort().join() !== 'connections,steps'
    || !Array.isArray(input.steps) || !Array.isArray(input.connections)) {
    return { error: 'Send its graph as its steps and connections.' }
  }
  if (input.steps.length || input.connections.length) return { error: 'Steps can’t be added to a Workflow yet.' }
  return { graph: emptyGraph() }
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
  if ('error' in graph) problems.push(graph.error)
  if ('error' in name || 'error' in description || 'error' in graph) return { ok: false, problems }
  return { ok: true, value: { name: name.name, description: description.description, graph: graph.graph } }
}

/** JSON with every object's keys in order: the same value always reads the same (stored JSON may reorder keys). */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isPlainObject(value)) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`
  return JSON.stringify(value)
}

/** Whether two drafts say the same thing: what a save would change, ignoring spaces around the name and description. */
export function sameDraft(a: WorkflowDraftContent, b: WorkflowDraftContent): boolean {
  return a.name.trim() === b.name.trim() && a.description.trim() === b.description.trim()
    && canonical(a.graph) === canonical(b.graph)
}

/** "No steps", "1 step", "3 steps". */
export const stepCount = (n: number) => (n === 0 ? 'No steps' : n === 1 ? '1 step' : `${n} steps`)

/** What a save from an earlier revision is told. */
export const staleDraftWords = (basedOn: number, latest: number) =>
  `This draft was saved by someone else while you worked (revision ${latest}; yours started from ${basedOn}). Nothing of yours was saved, and your changes are still here.`
