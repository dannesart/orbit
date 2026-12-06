// Working on a Workflow's draft in its Designer, apart from the page so it can be tested without a
// browser. What can be changed today is its name and description (steps come with the Designer's
// next step); the graph is kept exactly as saved and sent back with every save.
//
// Two things are kept apart, always: the draft as last saved (`saved`, the server's answer) and the
// edits here that aren't saved yet. Nothing is saved without Save draft: no autosave.
//
//   - Save is ready only when something differs from what's saved and it's sound (the same words the
//     server uses). A draft exactly as saved has nothing to save.
//   - Each save says which revision it started from. If someone else saved meanwhile, it's refused:
//     the edits stay here, nothing is merged, and the person chooses to load the latest instead.
//   - A failed save keeps every edit exactly as made, and says why.
//   - Once saved, what the server answered is what's saved.
import { computed, ref } from 'vue'
import { type WorkflowDraftContent, sameDraft, workflowDescriptionProblem, workflowNameProblem } from '#shared/features/workflows'
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { statusOf } from '../definitions/library'
import { failureWords } from './failure'

/** Exactly what the server is sent. */
export type DraftRequest = WorkflowDraftContent & { basedOn: number }
export interface DraftSaved { changed: boolean; workflow: WorkflowDetail }

/** How the draft stands, for the Designer to say. */
export type DraftStatus = 'saved' | 'unsaved' | 'saving'

export function createDraftEditor(options: { saved: WorkflowDetail; save: (request: DraftRequest) => Promise<DraftSaved> }) {
  const saved = ref<WorkflowDetail>(options.saved)
  const name = ref(saved.value.draft.name)
  const description = ref(saved.value.draft.description)
  const saving = ref(false)
  /** The server's refusal, as it said it; cleared by any change. */
  const refused = ref<string[]>([])
  /** Someone else saved a later revision (this one): saving these edits is refused until the latest is loaded. */
  const stale = ref<number | null>(null)

  const current = computed<WorkflowDraftContent>(() => ({ name: name.value, description: description.value, graph: saved.value.draft.graph }))
  /** Something to lose: anything different from the draft as saved. */
  const dirty = computed(() => !sameDraft(current.value, saved.value.draft))
  const problems = computed(() => [workflowNameProblem(name.value), workflowDescriptionProblem(description.value)].filter((p): p is string => !!p))
  const shown = computed(() => [...new Set([...(dirty.value ? problems.value : []), ...refused.value])])
  const ready = computed(() => saved.value.mayEdit && dirty.value && !problems.value.length && !saving.value && stale.value === null)
  const status = computed<DraftStatus>(() => (saving.value ? 'saving' : dirty.value ? 'unsaved' : 'saved'))

  function edit(change: Partial<{ name: string; description: string }>) {
    if (change.name !== undefined) name.value = change.name
    if (change.description !== undefined) description.value = change.description
    if (stale.value === null) refused.value = [] // a refusal for being stale stays until the latest is loaded
  }
  /** Back to the draft as saved. */
  function revert() {
    edit({ name: saved.value.draft.name, description: saved.value.draft.description })
  }
  /** The Workflow as the server has it now, replacing what's here (after a save, or to load the latest). */
  function reset(workflow: WorkflowDetail) {
    saved.value = workflow
    name.value = workflow.draft.name
    description.value = workflow.draft.description
    refused.value = []
    stale.value = null
  }
  const request = (): DraftRequest => ({
    basedOn: saved.value.draft.revision,
    name: name.value.trim(),
    description: description.value.trim(),
    graph: saved.value.draft.graph,
  })

  /** Saves the draft: what the server answered, or null (with why, in `shown`; edits kept). */
  async function submit(): Promise<DraftSaved | null> {
    if (!ready.value) return null
    saving.value = true
    refused.value = []
    try {
      const answer = await options.save(request())
      reset(answer.workflow)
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

  return { saved, name, description, saving, refused, stale, dirty, problems, shown, ready, status, edit, revert, reset, request, submit }
}
export type DraftEditor = ReturnType<typeof createDraftEditor>
