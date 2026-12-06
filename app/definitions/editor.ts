// Making a Definition, apart from its page so it can be tested without a browser: its metadata (name,
// optional description, icon and colour: General) and its first version's properties (a draft,
// draft.ts: Model), what's in the way (Orbit's own checks, in the approved words, each said where it
// can be fixed), and saving it, exactly once however often Save is pressed. The server decides,
// and its answer is shown as it is: nothing is reported as saved unless the server said so.
import { computed, ref } from 'vue'
import type { Field } from '#shared/features/definitions'
import type { DefinitionDetail } from '~~/server/utils/definitions'
import { type Appearance, DEFAULT_APPEARANCE, sameAppearance } from './appearance'
import { type Draft, type DraftContext, blankDraft, draftProblems, fieldsOf, nameNotes } from './draft'
import { hasUnsavedWork } from './leaving'
import { statusOf } from './library'
import { metadataProblems } from './metadataEditor'

/** Exactly what the server is sent. */
export interface NewDefinitionRequest extends Appearance {
  name: string
  description: string
  fields: Field[]
}

/** Where a problem can be fixed: General (name, description) or Model (properties). */
export type EditorPart = 'general' | 'model'

export interface DefinitionEditorOptions {
  create: (request: NewDefinitionRequest) => Promise<DefinitionDetail>
  /** The workspace's name, and its Definitions' names: for gentle notes only (nameNotes), never blocking. */
  workspaceName: () => string
  existingNames: () => readonly string[]
  /** What the properties are checked against: the workspace, and how its references resolve (catalogue.ts). */
  context?: () => DraftContext
}

/** Why the server didn't make it, in words: its own, or what to do when it gave none. */
function failureWords(error: unknown): string[] {
  const data = (error as { data?: { data?: { problems?: unknown }; statusMessage?: string } } | null)?.data
  const problems = data?.data?.problems
  if (Array.isArray(problems) && problems.every((p) => typeof p === 'string') && problems.length) return problems
  switch (statusOf(error)) {
    case 401: return ['You’ve been signed out. Sign in again to make it; nothing was saved.']
    case 403: return [data?.statusMessage || 'Only the owner and stewards can make Definitions here. Nothing was saved.']
    case 404: return ['This workspace can’t be found any more. Nothing was saved.']
    default: return ['That didn’t work, and nothing was saved. Please try again.']
  }
}

export function createDefinitionEditor(options: DefinitionEditorOptions) {
  const name = ref('')
  const description = ref('')
  const appearance = ref<Appearance>({ ...DEFAULT_APPEARANCE })
  const draft = ref<Draft>(blankDraft())
  const saving = ref(false)
  /** Shown once Save has been pressed: until then, an unfinished draft isn't a problem. */
  const attempted = ref(false)
  /** The server's refusal, as it said it; cleared by any change. */
  const refused = ref<string[]>([])
  /** What the server made, once it has: from then on there's nothing unsaved here. */
  const saved = ref<DefinitionDetail | null>(null)
  /** Something to lose if this were left now (leaving.ts). A failed Save keeps it, as written. */
  const dirty = computed(() => hasUnsavedWork(name.value, draft.value) || !!description.value.trim() || !sameAppearance(appearance.value, DEFAULT_APPEARANCE))

  /** Orbit's checks, each with where it can be fixed. */
  const located = computed<{ part: EditorPart; text: string }[]>(() => [
    ...metadataProblems(name.value, description.value).map((text) => ({ part: 'general' as const, text })),
    ...draftProblems(draft.value, options.context?.()).map((text) => ({ part: 'model' as const, text })),
  ])
  const problems = computed(() => located.value.map((p) => p.text))
  const notes = computed(() => nameNotes(name.value, options.existingNames(), options.workspaceName()))
  /** What to show as in the way: Orbit's checks after a first Save, then whatever the server said. */
  const shown = computed(() => (attempted.value ? [...problems.value, ...refused.value] : refused.value))

  const request = (): NewDefinitionRequest => ({ name: name.value.trim(), description: description.value.trim(), ...appearance.value, fields: fieldsOf(draft.value) })
  function setName(next: string) { name.value = next; refused.value = [] }
  function setDescription(next: string) { description.value = next; refused.value = [] }
  function setAppearance(next: Appearance) { appearance.value = { ...next }; refused.value = [] }
  function setDraft(next: Draft) { draft.value = next; refused.value = [] }

  /** Saves it, once: the Definition the server made, or null (with why, in `shown`). */
  async function submit(): Promise<DefinitionDetail | null> {
    if (saving.value || saved.value) return null // once, and never again after it's made
    attempted.value = true
    refused.value = []
    if (problems.value.length) return null
    saving.value = true
    try {
      saved.value = await options.create(request())
      return saved.value
    } catch (error) {
      refused.value = failureWords(error)
      return null
    } finally {
      saving.value = false
    }
  }

  return { name, description, appearance, draft, saving, saved, dirty, located, problems, notes, shown, attempted, request, setName, setDescription, setAppearance, setDraft, submit }
}
