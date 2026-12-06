// Making a Definition's next version, apart from its page so it can be tested without a browser. A
// draft starts as an exact copy of the latest published version (draftFrom) and is only ever a draft:
// nothing is published until the server says it made the version. What changes from the version it
// started from is listed as it's made (changesFrom); order alone isn't a change.
//
// Save is ready only for a sound draft whose contract differs from the version it started from (the
// server's own comparison, unchangedFrom), not known to be stale, and not already saving. Unchanged
// isn't an error: there's simply nothing to publish yet, which the change summary says. Exactly like
// an earlier version is fine: it's a new version of its own.
//
// The server decides (server/utils/definitions.ts, createDefinitionVersion), and its answer is shown
// as it is. Refused for any reason, the draft stays exactly as written:
//   - another version published meanwhile (stale): this draft can't be saved from its version, and
//     is never moved onto the newer one. The person decides: start again from the latest, or leave.
import { computed, ref } from 'vue'
import type { Field } from '#shared/features/definitions'
import { unchangedFrom } from '#shared/features/definitionVersions'
import type { DefinitionDetail, DefinitionVersionView } from '~~/server/utils/definitions'
import { type Draft, type DraftContext, changesFrom, draftFrom, draftProblems, fieldsOf, onlyReordered } from './draft'
import { statusOf } from './library'

/** Exactly what the server is sent. */
export interface NextVersionRequest {
  basedOn: number
  fields: Field[]
}

export interface VersionEditorOptions {
  /** The published version the draft starts from: the latest, when it's started. */
  base: DefinitionVersionView
  publish: (request: NextVersionRequest) => Promise<DefinitionDetail>
  /** What the properties are checked against: the workspace, and how its references resolve (catalogue.ts). */
  context?: () => DraftContext
}

type ServerData = { data?: { problems?: unknown; latest?: unknown; reason?: unknown }; statusMessage?: string }

/** Why the server didn't make it, in words: its own, or what to do when it gave none. */
function failureWords(error: unknown): string[] {
  const data = (error as { data?: ServerData } | null)?.data
  const problems = data?.data?.problems
  if (Array.isArray(problems) && problems.every((p) => typeof p === 'string') && problems.length) return problems
  switch (statusOf(error)) {
    case 401: return ['You’ve been signed out. Sign in again to save it; nothing was published.']
    case 403: return [data?.statusMessage || 'Only the owner and stewards can make new versions here. Nothing was published.']
    case 404: return ['This Definition can’t be found any more. Nothing was published.']
    default: return ['That didn’t work, and nothing was published. Please try again.']
  }
}

/** The latest version the server says exists, when it refused a draft as stale. */
function staleLatest(error: unknown): number | null {
  const data = (error as { data?: ServerData } | null)?.data?.data
  return statusOf(error) === 409 && data?.reason === 'stale' && typeof data.latest === 'number' ? data.latest : null
}

export function createVersionEditor(options: VersionEditorOptions) {
  // The version it started from, as it was then: refreshing what's known never moves the draft.
  // (A plain copy: what's passed in may be reactive, which structuredClone can't copy.)
  const base: DefinitionVersionView = JSON.parse(JSON.stringify(options.base))
  const draft = ref<Draft>(draftFrom(base))
  const saving = ref(false)
  /** The server's refusal, as it said it; cleared by any change. */
  const refused = ref<string[]>([])
  /** The newer version the server has, once it refused this draft as stale; it stays so. */
  const stale = ref<number | null>(null)
  /** What the server made, once it has: from then on there's nothing unsaved here. */
  const saved = ref<DefinitionDetail | null>(null)

  const nextNumber = computed(() => base.version + 1)
  const changes = computed(() => changesFrom(base, draft.value))
  const reordered = computed(() => onlyReordered(base, draft.value))
  /** Something to lose: any change to the contract. Order alone isn't one. */
  const dirty = computed(() => changes.value.length > 0)

  /** Orbit's own checks of the contract: what makes the draft unsound, in the approved words. */
  const problems = computed(() => draftProblems(draft.value, options.context?.()))
  /**
   * Exactly the version it started from, in any order (the server's own comparison): a natural
   * state, not a problem. There's simply nothing to publish yet. (If a newer version has been
   * published since, the server refuses the draft as stale before comparing.)
   */
  const unchanged = computed(() => unchangedFrom(base, fieldsOf(draft.value)))
  /** What's in the way, shown as it arises: Orbit's checks, then whatever the server said. */
  const shown = computed(() => [...new Set([...problems.value, ...refused.value])])
  /** Whether Save can publish now: sound, different from its version, not known to be stale, not saving or saved. */
  const ready = computed(() => !problems.value.length && !unchanged.value && stale.value === null && !saving.value && !saved.value)

  const request = (): NextVersionRequest => ({ basedOn: base.version, fields: fieldsOf(draft.value) })
  function setDraft(next: Draft) {
    draft.value = next
    refused.value = []
  }

  /** Saves it as the next version, once: the Definition with it, or null (with why, in `shown` or `stale`). */
  async function submit(): Promise<DefinitionDetail | null> {
    if (!ready.value) return null // once, never stale, and only something worth publishing
    refused.value = []
    saving.value = true
    try {
      const made = await options.publish(request())
      saved.value = made
      return made // the server's answer as it came, not a reactive copy of it
    } catch (error) {
      stale.value = staleLatest(error)
      refused.value = stale.value === null ? failureWords(error) : []
      return null
    } finally {
      saving.value = false
    }
  }

  return { base, draft, nextNumber, saving, saved, stale, dirty, changes, reordered, unchanged, problems, shown, ready, request, setDraft, submit }
}
export type VersionEditor = ReturnType<typeof createVersionEditor>
