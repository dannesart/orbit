// Making a Workflow, apart from its page so it can be tested without a browser. A name is all it
// needs (a description is optional); there's nothing to choose first: an empty Workflow is a
// legitimate start, and the server makes it with its empty draft.
//
//   - Create sends once: while a request is with the server, another never starts (no duplicates).
//   - A refusal or failure keeps everything typed, exactly, and says why in the server's words.
//   - Once made, nothing is left to lose: the page goes straight to its Designer.
import { computed, ref } from 'vue'
import { workflowDescriptionProblem, workflowNameProblem } from '#shared/features/workflows'
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { failureWords } from './failure'

/** Exactly what the server is sent. */
export interface NewWorkflowRequest { name: string; description: string }

export function createNewWorkflowForm(options: { create: (request: NewWorkflowRequest) => Promise<WorkflowDetail> }) {
  const name = ref('')
  const description = ref('')
  const saving = ref(false)
  /** Create was pressed: the name's problem is shown from then on (an empty form isn't wrong, just unfinished). */
  const attempted = ref(false)
  const refused = ref<string[]>([])
  const made = ref<WorkflowDetail | null>(null)

  const nameProblem = computed(() => workflowNameProblem(name.value))
  const descriptionProblem = computed(() => workflowDescriptionProblem(description.value))
  const problems = computed(() => [nameProblem.value, descriptionProblem.value].filter((p): p is string => !!p))
  /** Problems worth showing now: the description's as soon as it has one, the name's once Create was pressed. */
  const shown = computed(() => [...new Set([
    ...(attempted.value && nameProblem.value ? [nameProblem.value] : []),
    ...(descriptionProblem.value ? [descriptionProblem.value] : []),
    ...refused.value,
  ])])
  /** Something typed that would be lost. */
  const dirty = computed(() => !made.value && !!(name.value.trim() || description.value.trim()))

  function edit(change: Partial<NewWorkflowRequest>) {
    if (change.name !== undefined) name.value = change.name
    if (change.description !== undefined) description.value = change.description
    refused.value = []
  }

  /** Makes it: the Workflow as the server made it, or null (why is in `shown`). */
  async function submit(): Promise<WorkflowDetail | null> {
    if (saving.value || made.value) return null // already on its way, or made: never twice
    attempted.value = true
    if (problems.value.length) return null
    saving.value = true
    refused.value = []
    try {
      made.value = await options.create({ name: name.value.trim(), description: description.value.trim() })
      return made.value
    } catch (error) {
      refused.value = failureWords(error, 'create')
      return null
    } finally {
      saving.value = false
    }
  }

  return { name, description, saving, attempted, refused, made, problems, shown, dirty, edit, submit }
}
export type NewWorkflowForm = ReturnType<typeof createNewWorkflowForm>
