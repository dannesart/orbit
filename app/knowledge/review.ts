// Reviewing a suggested revision of a Knowledge document, apart from the page so it can be tested without a
// browser (as editor.ts is for writing one). docs/domain/knowledge.md, Suggested changes.
//
//   - One working text (title, description, content): it starts as suggested, and Changes, Edit and Preview are
//     three views of it. What has changed is always worked out from it, against the revision the suggestion was
//     prepared from: exactly what saving would change, the person's own edits included. No list of choices is kept
//     beside it that could say something else.
//   - Putting the original back is an edit of that text, undone from where it was made (knowledgeReview.ts).
//   - It closes when it can't be saved any more: the document has moved on, the suggestion was replaced or isn't
//     waiting, or the person may no longer write Knowledge here. The working text stays, to read and copy. The
//     server decides all of it again at Save.
//   - Nothing is kept until Save: leaving loses the choices made here (asked first), and the suggestion waits as
//     it was made.
import { computed, ref } from 'vue'
import { type KnowledgeContent, knowledgeContentProblem, knowledgeDescriptionProblem, knowledgeTitleProblem, normaliseContent, sameKnowledge } from '#shared/features/knowledge'
import { type ComparedLine, compareText, placeContent } from '#shared/features/knowledgeComparison'
import { type Restoration, keptOf, putBack as putBackIn, undoPutBack } from '#shared/features/knowledgeReview'
import type { KnowledgeDocumentDetail } from '~~/server/utils/knowledge'
import type { KnowledgeSuggestionDetail, KnowledgeSuggestionSummary } from '~~/server/utils/knowledgeSuggestions'
import { statusOf } from '../definitions/library'
import { knowledgeFailureWords } from './editor'

/** Why it can't be saved any more. */
export type ReviewClosed =
  | { kind: 'outdated'; latest: number }
  | { kind: 'replaced'; by: KnowledgeSuggestionSummary }
  | { kind: 'gone' }
  | { kind: 'may_not' }

export type ReviewLine = 'title' | 'description'

/** What an error from the server says about the suggestion: its reason, and the person's others waiting for the document. */
const saidIn = (error: unknown) => (error as { data?: { data?: { reason?: string; latest?: number; others?: KnowledgeSuggestionSummary[] } } } | null)?.data?.data

export const PUT_BACK = 'The original is back in its place.'
export const PUT_BACK_TOGETHER = 'The original is back in its place, with that of a change beside it: one couldn’t go back without the other.'
export const CANNOT_PUT_BACK = 'This change can’t go back on its own: other text depends on it. You can change the text under Edit.'
export const CANNOT_UNDO = 'What was suggested no longer fits there on its own. You can change the text under Edit.'

/** What a closed review says: what happened, and what's still possible. */
export function closedWords(closed: ReviewClosed, base: number, by: string): { title: string; text: string } {
  switch (closed.kind) {
    case 'outdated': return {
      title: `Written for revision ${base}. The document is now at revision ${closed.latest}.`,
      text: 'So this can’t be saved any more. You can still read it, copy what you want to keep, and dismiss it.',
    }
    case 'replaced': return {
      title: `${closed.by.suggestedBy} has a newer suggestion for this document`,
      text: 'It took this one’s place, so this one can’t be saved any more. Your text is still here to read and copy. Open the newer one when you’re ready.',
    }
    case 'gone': return {
      title: 'This suggestion isn’t waiting any more',
      text: 'It was saved from or dismissed somewhere else, so it can’t be saved here. Your text is still here to read and copy.',
    }
    case 'may_not': return {
      title: 'Only the owner and stewards write Knowledge here',
      text: `You can still read what ${by} suggested, copy what you want to keep, and dismiss it.`,
    }
  }
}

export function createKnowledgeReview(options: {
  suggestion: KnowledgeSuggestionDetail
  save: (request: KnowledgeContent) => Promise<{ document: KnowledgeDocumentDetail }>
  dismiss: () => Promise<unknown>
  /** The suggestion as it is now. */
  look: () => Promise<KnowledgeSuggestionDetail>
  /** The document as it is now. */
  read: () => Promise<KnowledgeDocumentDetail>
}) {
  const { base, proposed, baseRevision, suggestedBy, id } = options.suggestion
  const title = ref(proposed.title)
  const description = ref(proposed.description)
  const content = ref(proposed.content)
  const working = computed<KnowledgeContent>(() => ({ title: title.value, description: description.value, content: content.value }))

  const saving = ref(false)
  const dismissing = ref(false)
  const saved = ref<KnowledgeDocumentDetail | null>(null)
  const dismissed = ref(false)
  /** Save was pressed: problems are shown from now on. */
  const attempted = ref(false)
  const refused = ref<string[]>([])
  const closed = ref<ReviewClosed | null>(closedBy(options.suggestion))
  /** What putting back or undoing just did, said to the person. */
  const said = ref('')

  function closedBy(s: KnowledgeSuggestionDetail): ReviewClosed | null {
    if (s.currentRevision > s.baseRevision) return { kind: 'outdated', latest: s.currentRevision }
    return s.mayEdit ? null : { kind: 'may_not' }
  }
  function gone(others: readonly KnowledgeSuggestionSummary[] = []) {
    const by = others.find((o) => o.suggestedBy === suggestedBy && o.id !== id)
    closed.value = by ? { kind: 'replaced', by } : { kind: 'gone' }
  }

  // --- What has changed: worked out from the text, when it's looked at ---
  const LINES = [['title', 'Title'], ['description', 'Description']] as const
  const text = { title, description }
  /** A title or description put back: what was suggested, while the original stands there. */
  const lineTaken = ref<Partial<Record<ReviewLine, string>>>({})
  type Line = { key: ReviewLine; name: 'Title' | 'Description' } & ({ kept: false; line: ComparedLine } | { kept: true; line: null })
  const lines = computed(() => LINES.flatMap(([key, name]): Line[] => {
    const line = compareText(base[key], text[key].value.trim())
    const taken = lineTaken.value[key]
    return line ? [{ key, name, line, kept: false }] : taken !== undefined ? [{ key, name, line: null, kept: true }] : []
  }))
  const restorations = ref<Restoration[]>([])
  const compared = computed(() => placeContent(base.content, normaliseContent(content.value), keptOf(restorations.value)))
  /** The content's segments, each change with its place among all changes and among the content's own. */
  const segments = computed(() => {
    if (compared.value.kind !== 'compared') return []
    let own = 0
    const before = lines.value.filter((l) => !l.kept).length
    return compared.value.segments.map((s) => (s.kind === 'change' ? { ...s, own, n: before + own++ } : { ...s, own: -1, n: -1 }))
  })
  /** How many changes there are; null when they can't be told apart (most was rewritten). */
  const count = computed(() => (compared.value.kind === 'compared' ? lines.value.filter((l) => !l.kept).length + segments.value.filter((s) => s.kind === 'change').length : null))

  const unchanged = computed(() => sameKnowledge(working.value, base))
  /** Something to lose: the person changed something about what was suggested. */
  const dirty = computed(() => !saved.value && !dismissed.value && !sameKnowledge(working.value, proposed))
  const problems = computed(() => [
    knowledgeTitleProblem(title.value), knowledgeDescriptionProblem(description.value), knowledgeContentProblem(content.value),
  ].filter((p): p is string => !!p))
  const shown = computed(() => [...new Set([...(attempted.value ? problems.value : []), ...refused.value])])
  const busy = computed(() => saving.value || dismissing.value)
  const canSave = computed(() => !closed.value && !busy.value && !unchanged.value && !saved.value && !dismissed.value)
  const open = computed(() => !closed.value && !busy.value)

  function edit(change: Partial<KnowledgeContent>) {
    if (!open.value) return
    if (change.title !== undefined) title.value = change.title
    if (change.description !== undefined) description.value = change.description
    if (change.content !== undefined) content.value = change.content
    refused.value = []
    said.value = ''
  }

  // --- Putting the original back, and undoing it ---
  let next = 1
  function putBackLine(key: ReviewLine) {
    if (!open.value) return
    const taken = text[key].value
    edit({ [key]: base[key] })
    lineTaken.value = { ...lineTaken.value, [key]: taken }
    said.value = PUT_BACK
  }
  function undoLine(key: ReviewLine) {
    const taken = lineTaken.value[key]
    if (!open.value || taken === undefined) return
    edit({ [key]: taken })
    lineTaken.value = { ...lineTaken.value, [key]: undefined }
  }
  /** Puts back the content's `own`th change: the restoration's id, or null when it couldn't be (said). */
  function putBack(own: number): number | null {
    if (!open.value) return null
    const done = putBackIn(base.content, normaliseContent(content.value), own, next)
    if (!done) {
      said.value = CANNOT_PUT_BACK
      return null
    }
    edit({ content: done.text })
    restorations.value = [...restorations.value, done.restoration]
    said.value = done.together > 1 ? PUT_BACK_TOGETHER : PUT_BACK
    return next++
  }
  /** Undoes one: whether it did (said when not). */
  function undo(which: number): boolean {
    const restoration = restorations.value.find((r) => r.id === which)
    if (!open.value || !restoration) return false
    const text = undoPutBack(base.content, normaliseContent(content.value), restoration)
    if (text === null) {
      said.value = CANNOT_UNDO
      return false
    }
    edit({ content: text })
    restorations.value = restorations.value.filter((r) => r.id !== which)
    return true
  }

  // --- With the server ---
  /** Asks how the suggestion stands now (back from another tab, say). The working text is never touched. */
  async function check(): Promise<void> {
    if (busy.value || saved.value || dismissed.value) return
    try {
      const now = closedBy(await options.look())
      if (!busy.value) closed.value = now
    } catch (error) {
      // No answer says nothing about it: it stays as it is, and the server decides at Save.
      if (statusOf(error) === 404 && !busy.value) gone(saidIn(error)?.others)
    }
  }

  /** Saves the working text as the document's next revision: the document, or null (why is in `closed` or `shown`). */
  async function submit(): Promise<KnowledgeDocumentDetail | null> {
    if (!canSave.value) return null
    attempted.value = true
    if (problems.value.length) return null
    saving.value = true
    refused.value = []
    const request: KnowledgeContent = { title: title.value.trim(), description: description.value.trim(), content: normaliseContent(content.value) }
    try {
      saved.value = (await options.save(request)).document
    } catch (error) {
      const said = saidIn(error)
      if (statusOf(error) === 409 && said?.reason === 'stale' && said.latest) closed.value = { kind: 'outdated', latest: said.latest }
      else if (statusOf(error) === 409 && said?.reason === 'suggestion_gone') {
        // Perhaps an earlier Save of this very text went through and its answer was lost.
        const document = await options.read().catch(() => null)
        const now = document?.current
        if (now && now.revision === baseRevision + 1 && now.author.you && sameKnowledge(now, request)) saved.value = document
        else gone(said.others)
      } else if (statusOf(error) === 403) closed.value = { kind: 'may_not' }
      else refused.value = knowledgeFailureWords(error)
    } finally {
      saving.value = false
    }
    return saved.value
  }

  /** Dismisses the suggestion for good: whether it's gone (already gone counts; why not is in `shown`). */
  async function dismiss(): Promise<boolean> {
    if (busy.value) return false
    dismissing.value = true
    refused.value = []
    try {
      await options.dismiss()
      dismissed.value = true
    } catch (error) {
      if (statusOf(error) === 404) dismissed.value = true
      else refused.value = [statusOf(error) === 401 ? 'You’ve been signed out, and nothing was dismissed. Sign in again, then try once more.' : 'That didn’t work, and nothing was dismissed. Please try again.']
    } finally {
      dismissing.value = false
    }
    return dismissed.value
  }

  return {
    title, description, content, working, lines, compared, segments, count, restorations, unchanged, dirty, shown, busy, saving, dismissing, saved, dismissed, closed, said, open, canSave,
    edit, putBack, putBackLine, undo, undoLine, check, submit, dismiss,
  }
}
export type KnowledgeReview = ReturnType<typeof createKnowledgeReview>
