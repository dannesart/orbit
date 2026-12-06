// Changing a Definition's metadata (its current name, description, icon and colour), apart from its
// page so it can be tested without a browser. Metadata only: saving it never makes or touches a
// version (server/utils/definitions.ts, updateDefinitionMetadata), and it's a separate operation from
// publishing one: its own form, its own Save, its own protection.
//
//   - Save is ready only when something differs from what's saved and the name and description are
//     sound (the same words the server uses); an unchanged form has nothing to save.
//   - A failed save keeps every edit exactly as made, and says why in the server's words.
//   - Once saved, what the server answered is what's saved: nothing is left to lose.
import { computed, ref } from 'vue'
import { DESCRIPTION_MAX, sameAppearance } from '#shared/features/definitionAppearance'
import type { DefinitionDetail, DefinitionMetadata } from '~~/server/utils/definitions'
import type { Appearance } from './appearance'
import { statusOf } from './library'

/** Exactly what the server is sent. */
export type MetadataRequest = DefinitionMetadata

export interface MetadataEditorOptions {
  /** What's saved now. */
  saved: DefinitionMetadata
  save: (request: MetadataRequest) => Promise<DefinitionDetail>
}

/** The name's and description's problems, as the server words them (parseMetadata). */
export function metadataProblems(name: string, description: string): string[] {
  const problems: string[] = []
  const n = name.trim()
  if (!n) problems.push('Give it a name, such as Person or Invoice.')
  else if ([...n].length > 64) problems.push('Keep its name under 64 characters.')
  if ([...description.trim()].length > DESCRIPTION_MAX) problems.push(`Keep its description under ${DESCRIPTION_MAX} characters.`)
  return problems
}

const same = (a: DefinitionMetadata, b: DefinitionMetadata) =>
  a.name.trim() === b.name.trim() && a.description.trim() === b.description.trim() && sameAppearance(a, b)

function failureWords(error: unknown): string[] {
  const data = (error as { data?: { data?: { problems?: unknown }; statusMessage?: string } } | null)?.data
  const problems = data?.data?.problems
  if (Array.isArray(problems) && problems.every((p) => typeof p === 'string') && problems.length) return problems
  switch (statusOf(error)) {
    case 401: return ['You’ve been signed out. Sign in again to save it; nothing was changed.']
    case 403: return [data?.statusMessage || 'Only the owner and stewards can change Definitions here. Nothing was changed.']
    case 404: return ['This Definition can’t be found any more. Nothing was changed.']
    default: return ['That didn’t work, and nothing was changed. Please try again.']
  }
}

export function createMetadataEditor(options: MetadataEditorOptions) {
  const saved = ref<DefinitionMetadata>({ ...options.saved })
  const name = ref(saved.value.name)
  const description = ref(saved.value.description)
  const appearance = ref<Appearance>({ icon: saved.value.icon, color: saved.value.color })
  const saving = ref(false)
  /** The server's refusal, as it said it; cleared by any change. */
  const refused = ref<string[]>([])

  const current = computed<DefinitionMetadata>(() => ({ name: name.value, description: description.value, ...appearance.value }))
  /** Something to lose: anything different from what's saved. */
  const dirty = computed(() => !same(current.value, saved.value))
  const problems = computed(() => metadataProblems(name.value, description.value))
  const shown = computed(() => [...new Set([...(dirty.value ? problems.value : []), ...refused.value])])
  const ready = computed(() => dirty.value && !problems.value.length && !saving.value)

  function edit(change: Partial<{ name: string; description: string; appearance: Appearance }>) {
    if (change.name !== undefined) name.value = change.name
    if (change.description !== undefined) description.value = change.description
    if (change.appearance) appearance.value = { ...change.appearance }
    refused.value = []
  }
  /** Back to what's saved. */
  function revert() {
    edit({ name: saved.value.name, description: saved.value.description, appearance: { icon: saved.value.icon, color: saved.value.color } })
  }
  const request = (): MetadataRequest => ({ name: name.value.trim(), description: description.value.trim(), ...appearance.value })

  /** Saves the metadata: the Definition as the server now has it, or null (with why, in `shown`). */
  async function submit(): Promise<DefinitionDetail | null> {
    if (!ready.value) return null
    saving.value = true
    refused.value = []
    try {
      const made = await options.save(request())
      saved.value = { name: made.name, description: made.description, icon: made.icon, color: made.color }
      edit({ name: made.name, description: made.description, appearance: { icon: made.icon, color: made.color } })
      return made
    } catch (error) {
      refused.value = failureWords(error)
      return null
    } finally {
      saving.value = false
    }
  }

  return { saved, name, description, appearance, saving, dirty, problems, shown, ready, edit, revert, request, submit }
}
export type MetadataEditor = ReturnType<typeof createMetadataEditor>
