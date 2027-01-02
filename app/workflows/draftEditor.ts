// Working on a Workflow's draft in its Designer, apart from the page so it can be tested without a
// browser: its name and description, and its graph (steps, where they're drawn, and connections),
// edited here through Orbit's own graph edits (shared/features/workflowGraph.ts). Selection, open
// panels and where the canvas is looking are the page's: never draft content.
//
// Two things are kept apart, always: the draft as last saved (`saved`, the server's answer) and the
// edits here that aren't saved yet. Nothing is saved without Save draft: no autosave.
//
//   - Save is ready only when something differs from what's saved and it's sound (the same words the
//     server uses). A draft exactly as saved has nothing to save.
//   - Each save says which revision it started from (internal: never shown). If the draft was saved
//     meanwhile, it's refused: the edits stay here, nothing is merged, and the person chooses to load
//     the latest instead. Mappings applied meanwhile aren't part of what's edited here: they're kept.
//   - A save may carry a comment for the Workflow's Save history, when it's one history keeps
//     (`commentable`: anything but the Input's sample changed).
//   - A failed save keeps every edit exactly as made, and says why.
//   - Once saved, what the server answered is what's saved. Edits made while it was answering were
//     made on top of exactly what it saved (nobody else saved in between, or it would have refused),
//     so they stay, as unsaved changes to the new revision: nothing is lost, and nothing is merged.
import { computed, ref } from 'vue'
import { type WorkflowDraftContent, sameDraft, workflowDescriptionProblem, workflowNameProblem } from '#shared/features/workflows'
import { type WorkflowGraph, canonicalGraph, parseGraph, withInput } from '#shared/features/workflowGraph'
import { onlySampleDiffers } from '#shared/features/workflowSaves'
import type { WorkflowDetail } from '~~/server/utils/workflows'
import type { AppliedMeanwhile } from '~~/server/utils/workflowSaves'
import { statusOf } from '../definitions/library'
import { failureWords } from './failure'

/** Exactly what the server is sent. */
export type DraftRequest = WorkflowDraftContent & { basedOn: number; comment?: string }
/** `appliedMeanwhile`: Mapping versions others applied since this draft was opened, all kept with it. */
export interface DraftSaved { changed: boolean; workflow: WorkflowDetail; appliedMeanwhile?: AppliedMeanwhile[] }

/** A plain copy (never a reactive proxy, which structuredClone can't take). */
const copy = (graph: WorkflowGraph): WorkflowGraph => JSON.parse(JSON.stringify(graph))

/**
 * A Workflow as the Designer works with it: a draft saved before the Input (with Example data) is read
 * as the Input it has become, exactly as migration 022 turns it (withInput), both as saved and as
 * edited, so opening one isn't an unsaved change. The next save keeps it as an Input.
 */
const asInput = (workflow: WorkflowDetail): WorkflowDetail => ({ ...workflow, draft: { ...workflow.draft, graph: withInput(workflow.draft.graph) } })

/** How the draft stands, for the Designer to say. */
export type DraftStatus = 'saved' | 'unsaved' | 'saving'

export function createDraftEditor(options: { saved: WorkflowDetail; save: (request: DraftRequest) => Promise<DraftSaved> }) {
  const saved = ref<WorkflowDetail>(asInput(options.saved))
  const name = ref(saved.value.draft.name)
  const description = ref(saved.value.draft.description)
  const graph = ref<WorkflowGraph>(copy(saved.value.draft.graph))
  const saving = ref(false)
  /** The server's refusal, as it said it; cleared by any change. */
  const refused = ref<string[]>([])
  /** The draft was saved meanwhile (to this internal revision): saving these edits is refused until the latest is loaded. */
  const stale = ref<number | null>(null)

  const current = computed<WorkflowDraftContent>(() => ({ name: name.value, description: description.value, graph: graph.value }))
  /** Something to lose: anything different from the draft as saved. */
  const dirty = computed(() => !sameDraft(current.value, saved.value.draft))
  /** This save is one Save history keeps, so a comment has something to be about. */
  const commentable = computed(() => !onlySampleDiffers(current.value, saved.value.draft))
  /** Problems, in the server's words: the name's, the description's, and the graph's (checked as the server checks it). */
  const problems = computed(() => {
    const graphCheck = parseGraph(graph.value)
    return [workflowNameProblem(name.value), workflowDescriptionProblem(description.value), ...('problems' in graphCheck ? graphCheck.problems : [])].filter((p): p is string => !!p)
  })
  const shown = computed(() => [...new Set([...(dirty.value ? problems.value : []), ...refused.value])])
  const ready = computed(() => saved.value.mayEdit && dirty.value && !problems.value.length && !saving.value && stale.value === null)
  const status = computed<DraftStatus>(() => (saving.value ? 'saving' : dirty.value ? 'unsaved' : 'saved'))

  function edit(change: Partial<{ name: string; description: string; graph: WorkflowGraph }>) {
    if (change.name !== undefined) name.value = change.name
    if (change.description !== undefined) description.value = change.description
    if (change.graph !== undefined) graph.value = change.graph
    if (stale.value === null) refused.value = [] // a refusal for being stale stays until the latest is loaded
  }
  /** Back to the draft as saved: its name, description and whole graph. */
  function revert() {
    edit({ name: saved.value.draft.name, description: saved.value.draft.description, graph: copy(saved.value.draft.graph) })
  }
  /** The Workflow as the server has it now, replacing what's here (after a save, or to load the latest). */
  function reset(answer: WorkflowDetail) {
    const workflow = asInput(answer)
    saved.value = workflow
    name.value = workflow.draft.name
    description.value = workflow.draft.description
    graph.value = copy(workflow.draft.graph)
    refused.value = []
    stale.value = null
  }
  const request = (comment?: string): DraftRequest => ({
    basedOn: saved.value.draft.revision,
    name: name.value.trim(),
    description: description.value.trim(),
    graph: copy(graph.value),
    ...(comment ? { comment } : {}),
  })

  /** Saves the draft: what the server answered, or null (with why, in `shown`; edits kept). */
  async function submit(comment?: string): Promise<DraftSaved | null> {
    if (!ready.value) return null
    saving.value = true
    refused.value = []
    const sent = { name: name.value, description: description.value, graph: canonicalGraph(graph.value) }
    try {
      const answer = await options.save(request(comment))
      const editedMeanwhile = name.value !== sent.name || description.value !== sent.description || canonicalGraph(graph.value) !== sent.graph
      if (!editedMeanwhile) reset(answer.workflow)
      else {
        saved.value = asInput(answer.workflow)
        stale.value = null
      }
      return answer
    } catch (error) {
      const data = (error as { data?: { data?: { reason?: unknown; latest?: unknown } } } | null)?.data?.data
      if (statusOf(error) === 409 && data?.reason === 'stale' && typeof data.latest === 'number') stale.value = data.latest
      refused.value = failureWords(error, 'save')
      return null
    } finally {
      saving.value = false
    }
  }

  return { saved, name, description, graph, saving, refused, stale, dirty, commentable, problems, shown, ready, status, edit, revert, reset, request, submit }
}
export type DraftEditor = ReturnType<typeof createDraftEditor>
