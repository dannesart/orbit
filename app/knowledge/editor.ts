// Writing a Knowledge document: a new one, or a new revision of one, apart from the page so it can be
// tested without a browser (as app/workflows/draftEditor.ts is for Workflows).
//
// Two things are kept apart, always: the revision the person is editing from (`base`, the server's
// answer; nothing for a new document) and their edits, which aren't saved until Save. No autosave.
//
//   - Save is offered only when something differs from the revision being edited. What it would make
//     is checked with the server's own rules (shared/features/knowledge.ts) when Save is pressed.
//   - Each save says which revision it was edited from. If someone else saved meanwhile, it's refused:
//     the edits stay exactly as they are, nothing is merged or written over, and the person chooses
//     what to do (keep their text, or load the latest in its place).
//   - A failed save keeps every edit, and says why. Revert goes back to the revision being edited.
//   - Its appearance (an icon and a colour, or the neutral book) is presentation, kept apart from its
//     content: for a new document it's made with it; for an existing one, a changed appearance is set on
//     its own (no revision), and a revision is saved only when the content changed too.
import { computed, ref } from 'vue'
import {
  type KnowledgeAppearance, type KnowledgeContent, knowledgeContentProblem, knowledgeDescriptionProblem, knowledgeTitleProblem, normaliseContent, sameKnowledge,
} from '#shared/features/knowledge'
import type { KnowledgeDocumentDetail, KnowledgeRevisionView } from '~~/server/utils/knowledge'
import { statusOf } from '../definitions/library'

/** Exactly what the server is sent: with `basedOn` for a new revision, without for a new document. */
export type KnowledgeRequest = KnowledgeContent & { basedOn?: number; appearance?: KnowledgeAppearance }
export interface KnowledgeSaved { changed: boolean; document: KnowledgeDocumentDetail }

const BLANK: KnowledgeContent = { title: '', description: '', content: '' }
export const sameAppearance = (a: KnowledgeAppearance, b: KnowledgeAppearance) => (a === null || b === null ? a === b : a.icon === b.icon && a.color === b.color)

/** What a refused or failed save is said as: the server's own words wherever it gave them. Always says nothing was saved. */
export function knowledgeFailureWords(error: unknown): string[] {
  const data = (error as { data?: { data?: { problems?: unknown }; statusMessage?: string } } | null)?.data
  const problems = data?.data?.problems
  if (Array.isArray(problems) && problems.length && problems.every((p) => typeof p === 'string')) return problems
  switch (statusOf(error)) {
    case 401: return ['You’ve been signed out, and nothing was saved. Sign in again, then try once more.']
    case 403: return [data?.statusMessage || 'You can’t write Knowledge here, and nothing was saved.']
    case 404: return ['This document or workspace can’t be found any more, and nothing was saved.']
    default: return ['That didn’t work, and nothing was saved. Please try again.']
  }
}

export function createKnowledgeEditor(options: {
  base: KnowledgeRevisionView | null
  save: (request: KnowledgeRequest) => Promise<KnowledgeSaved>
  /** The document's appearance now (null: the neutral book). */
  appearance?: KnowledgeAppearance
  /** Sets an existing document's appearance on its own: no revision. */
  setAppearance?: (appearance: KnowledgeAppearance) => Promise<KnowledgeSaved>
}) {
  const base = ref<KnowledgeRevisionView | null>(options.base)
  /** Its appearance as saved, and as chosen here. */
  const savedAppearance = ref<KnowledgeAppearance>(options.appearance ?? null)
  const appearance = ref<KnowledgeAppearance>(options.appearance ?? null)
  const from = (): KnowledgeContent => (base.value ? { title: base.value.title, description: base.value.description, content: base.value.content } : BLANK)
  const title = ref(from().title)
  const description = ref(from().description)
  const content = ref(from().content)
  const saving = ref(false)
  /** Save was pressed: problems are shown from now on. */
  const attempted = ref(false)
  /** The server's refusal, as it said it; cleared by any change (except a stale one, which stays until resolved). */
  const refused = ref<string[]>([])
  /** Someone else saved a later revision (this one): these edits can't be saved over it. */
  const stale = ref<number | null>(null)
  /** The server saved it: nothing here is unsaved any more. */
  const saved = ref<KnowledgeDocumentDetail | null>(null)

  const current = computed<KnowledgeContent>(() => ({ title: title.value, description: description.value, content: content.value }))
  /** Something to lose: anything different from the revision being edited (or from blank, for a new document). */
  const contentChanged = computed(() => !sameKnowledge(current.value, from()))
  const appearanceChanged = computed(() => !sameAppearance(appearance.value, savedAppearance.value))
  const dirty = computed(() => !saved.value && (contentChanged.value || appearanceChanged.value))
  const problems = computed(() => [
    knowledgeTitleProblem(title.value), knowledgeDescriptionProblem(description.value), knowledgeContentProblem(content.value),
  ].filter((p): p is string => !!p))
  const shown = computed(() => [...new Set([...(attempted.value ? problems.value : []), ...refused.value])])
  /** Save can be pressed: there's a change, nothing is with the server, and it isn't known to be stale. */
  const canSave = computed(() => dirty.value && !saving.value && stale.value === null)

  function edit(change: Partial<KnowledgeContent>) {
    if (change.title !== undefined) title.value = change.title
    if (change.description !== undefined) description.value = change.description
    if (change.content !== undefined) content.value = change.content
    if (stale.value === null) refused.value = []
  }
  /** Back to the revision being edited (or blank): every edit since is gone. */
  function setLook(next: KnowledgeAppearance) {
    appearance.value = next
    if (stale.value === null) refused.value = []
  }
  function revert() {
    edit(from())
    appearance.value = savedAppearance.value
    attempted.value = false
  }
  /** Edit from this revision instead (the latest, after a stale save): its text replaces what's here. */
  function rebase(revision: KnowledgeRevisionView) {
    base.value = revision
    title.value = revision.title
    description.value = revision.description
    content.value = revision.content
    refused.value = []
    stale.value = null
    attempted.value = false
  }
  const request = (): KnowledgeRequest => ({
    ...(base.value ? { basedOn: base.value.revision } : {}),
    title: title.value.trim(),
    description: description.value.trim(),
    content: normaliseContent(content.value),
    ...(base.value || !appearance.value ? {} : { appearance: appearance.value }),
  })

  /** Saves: what the server answered, or null (with why, in `shown`; every edit kept). */
  async function submit(): Promise<KnowledgeSaved | null> {
    if (!canSave.value) return null
    attempted.value = true
    if (problems.value.length) return null
    saving.value = true
    refused.value = []
    try {
      // An existing document: its appearance first, on its own (no revision), then its content if that changed.
      let answer: KnowledgeSaved | null = null
      if (base.value && appearanceChanged.value && options.setAppearance) {
        answer = await options.setAppearance(appearance.value)
        savedAppearance.value = appearance.value
      }
      if (!base.value || contentChanged.value) answer = await options.save(request())
      saved.value = answer!.document
      return answer
    } catch (error) {
      const data = (error as { data?: { data?: { reason?: unknown; latest?: unknown } } } | null)?.data?.data
      if (statusOf(error) === 409 && data?.reason === 'stale' && typeof data.latest === 'number') stale.value = data.latest
      refused.value = knowledgeFailureWords(error)
      return null
    } finally {
      saving.value = false
    }
  }

  return { base, appearance, appearanceChanged, contentChanged, setLook, title, description, content, saving, attempted, refused, stale, saved, dirty, problems, shown, canSave, edit, revert, rebase, request, submit }
}
export type KnowledgeEditor = ReturnType<typeof createKnowledgeEditor>
