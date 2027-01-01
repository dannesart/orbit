// Reviewing a suggested revision (app/knowledge/review.ts), apart from its page: one working text behind Changes,
// Edit and Preview; the original put back and undone; saved, dismissed, outdated, replaced or no longer allowed,
// with the person's text kept in every case but the first two.
import { describe, expect, it } from 'vitest'
import type { KnowledgeDocumentDetail } from '../server/utils/knowledge'
import type { KnowledgeSuggestionDetail, KnowledgeSuggestionSummary } from '../server/utils/knowledgeSuggestions'
import { CANNOT_UNDO, REJECTED, RESTORED, changeAction, closedWords, createKnowledgeReview } from '../app/knowledge/review'
import { revisionLine, suggestionPath } from '../app/knowledge/library'
import type { KnowledgeContent } from '../shared/features/knowledge'

const base: KnowledgeContent = { title: 'Principles', description: '', content: '# Principles\n\nBe kind.\n\n- one\n- two\n\nBe clear.\n' }
const proposed: KnowledgeContent = { title: 'Our principles', description: '', content: '# Principles\n\nBe kind, always.\n\n- one\n- two\n- three\n\nBe clear.\n' }
const suggestion: KnowledgeSuggestionDetail = {
  id: 's1', documentId: 'd1', suggestedBy: 'Claude', suggestedAt: '2026-12-31T10:00:00.000Z', baseRevision: 1, reason: 'Warmer.', base, proposed, currentRevision: 1, mayEdit: true, others: [],
}
const newer: KnowledgeSuggestionSummary = { id: 's2', suggestedBy: 'Claude', suggestedAt: '2026-12-31T11:00:00.000Z', baseRevision: 1 }
const refusal = (status: number, data: Record<string, unknown> = {}) => Object.assign(new Error(String(status)), { statusCode: status, data: { data } })
const documentAt = (revision: number, content: KnowledgeContent, you = true) => ({ id: 'd1', current: { ...content, revision, author: { you, name: 'Sam' }, suggestedBy: 'Claude', createdAt: '' } }) as unknown as KnowledgeDocumentDetail

/** A review whose server the test plays. */
function reviewing(over: Partial<KnowledgeSuggestionDetail> = {}, server: Partial<Parameters<typeof createKnowledgeReview>[0]> = {}) {
  const sent: KnowledgeContent[] = []
  const review = createKnowledgeReview({
    suggestion: { ...suggestion, ...over },
    save: async (body) => { sent.push(body); return { document: documentAt(2, body) } },
    dismiss: async () => {},
    look: async () => ({ ...suggestion, ...over }),
    read: async () => documentAt(1, base, false),
    ...server,
  })
  return { review, sent }
}

describe('One working text, three views of it', () => {
  it('starts as suggested, each change counted, and saves exactly that when nothing is touched', async () => {
    const { review, sent } = reviewing()
    expect([review.count.value, review.dirty.value, review.unchanged.value, review.canSave.value]).toEqual([3, false, false, true])
    expect(review.lines.value.map((l) => l.name)).toEqual(['Title'])
    expect(await review.submit()).toMatchObject({ current: { revision: 2 } })
    expect(sent).toEqual([proposed])
    expect(review.dirty.value).toBe(false)
  })

  it('puts the original back for one change, in the text itself, and undoes it; what’s left is what’s saved', async () => {
    const { review, sent } = reviewing()
    const id = review.putBack(0)!
    expect([review.said.value, review.stuck.value]).toEqual([RESTORED, false])
    expect(review.content.value).toBe(proposed.content.replace('Be kind, always.', 'Be kind.'))
    expect([review.count.value, review.dirty.value]).toEqual([2, true])
    expect(review.segments.value.filter((s) => s.kind === 'kept')).toMatchObject([{ id }])
    expect(review.undo(id)).toBe(true)
    expect([review.content.value, review.count.value, review.dirty.value]).toEqual([proposed.content, 3, false])
    // The added list item, put back: the list is as it was, still one list.
    review.putBack(1)
    expect(review.said.value).toBe(REJECTED) // nothing stood there before
    expect(review.content.value).toBe(proposed.content.replace('- three\n', ''))
    review.putBackLine('title')
    expect([review.title.value, review.lines.value]).toEqual(['Principles', [{ key: 'title', name: 'Title', line: null, kept: true }]])
    await review.submit()
    expect(sent).toEqual([{ ...base, content: base.content.replace('Be kind.', 'Be kind, always.') }])
  })

  it('counts the person’s own edits as changes, from the text; a title put back can be undone', () => {
    const { review } = reviewing()
    review.edit({ content: `${review.content.value}\nAnd rest.\n` })
    expect([review.count.value, review.dirty.value]).toEqual([4, true])
    review.putBackLine('title')
    expect(review.count.value).toBe(3)
    review.undoLine('title')
    expect([review.title.value, review.count.value]).toEqual(['Our principles', 4])
    // Written over since: what was suggested has no place to go back to, and nothing is guessed.
    const id = review.putBack(0)!
    review.edit({ content: 'Something else entirely.\n' })
    const before = review.content.value
    expect(review.undo(id)).toBe(false)
    expect([review.said.value, review.stuck.value, review.content.value]).toEqual([CANNOT_UNDO, true, before])
  })

  it('has nothing to save once every change is put back, and says what a revision can’t hold only when saving', async () => {
    const { review, sent } = reviewing()
    review.putBackLine('title')
    review.putBack(0)
    review.putBack(0)
    expect([review.count.value, review.unchanged.value, review.canSave.value]).toEqual([0, true, false])
    expect(review.content.value).toBe(base.content)
    expect(await review.submit()).toBeNull()
    review.edit({ title: ' ', content: 'New' })
    expect(review.shown.value).toEqual([])
    expect(await review.submit()).toBeNull()
    expect(review.shown.value).toHaveLength(1)
    expect(sent).toEqual([])
  })
})

describe('The one action of a change', () => {
  it('says what it does: rejects an addition, restores removed text, or restores the original of a modification', () => {
    expect(changeAction(['added'])).toEqual({ icon: 'close', words: 'Reject addition' })
    expect(changeAction(['removed'])).toEqual({ icon: 'undo', words: 'Restore removed text' })
    for (const kinds of [['before', 'after'], ['removed', 'added'], ['before', 'after', 'added']] as const) {
      expect(changeAction(kinds)).toEqual({ icon: 'undo', words: 'Restore original text' })
    }
  })
})

describe('When it can’t be saved any more', () => {
  it('is outdated or not theirs to save from the start: closed, still readable', () => {
    expect(reviewing({ currentRevision: 3 }).review.closed.value).toEqual({ kind: 'outdated', latest: 3 })
    const { review } = reviewing({ mayEdit: false })
    expect([review.closed.value, review.canSave.value, review.putBack(0)]).toEqual([{ kind: 'may_not' }, false, null])
    expect(review.content.value).toBe(proposed.content)
  })

  it('found replaced while reviewing: their text stays exactly, saving is closed, and the newer one is theirs to open', async () => {
    const { review, sent } = reviewing({}, { look: async () => { throw refusal(404, { reason: 'suggestion_gone', others: [newer] }) } })
    review.edit({ content: 'My own words.\n' })
    await review.check()
    expect(review.closed.value).toEqual({ kind: 'replaced', by: newer })
    expect([review.content.value, review.dirty.value, review.canSave.value]).toEqual(['My own words.\n', true, false])
    review.edit({ content: 'Changed after' }) // read-only now
    expect(review.content.value).toBe('My own words.\n')
    expect(await review.submit()).toBeNull()
    expect(sent).toEqual([])
    expect(closedWords(review.closed.value!, 1).title).toBe('Claude has a newer suggestion')
  })

  it('takes the server’s answer at Save for each: outdated, replaced, gone (another assistant’s is no replacement), not allowed', async () => {
    const saving = async (error: unknown) => {
      const { review } = reviewing({}, { save: async () => { throw error } })
      review.edit({ content: 'Mine.\n' })
      expect(await review.submit()).toBeNull()
      expect(review.content.value).toBe('Mine.\n')
      return review.closed.value
    }
    expect(await saving(refusal(409, { reason: 'stale', latest: 2 }))).toEqual({ kind: 'outdated', latest: 2 })
    expect(await saving(refusal(409, { reason: 'suggestion_gone', others: [newer] }))).toEqual({ kind: 'replaced', by: newer })
    expect(await saving(refusal(409, { reason: 'suggestion_gone', others: [{ ...newer, suggestedBy: 'ChatGPT' }] }))).toEqual({ kind: 'gone' })
    expect(await saving(refusal(403))).toEqual({ kind: 'may_not' })
  })

  it('stays open, with its text and a word about it, when there was no answer; and knows its own save when only the answer was lost', async () => {
    let tries = 0
    const { review } = reviewing({}, {
      save: async () => { throw ++tries === 1 ? new Error('network') : refusal(409, { reason: 'suggestion_gone', others: [] }) },
      read: async () => documentAt(2, proposed),
    })
    expect(await review.submit()).toBeNull()
    expect([review.closed.value, review.shown.value.length, review.canSave.value]).toEqual([null, 1, true])
    expect(await review.submit()).toMatchObject({ current: { revision: 2 } }) // the first had gone through
    // The same revision saved by someone else, or saying something else, is not theirs.
    for (const document of [documentAt(2, proposed, false), documentAt(2, base), documentAt(3, proposed)]) {
      const { review: other } = reviewing({}, { save: async () => { throw refusal(409, { reason: 'suggestion_gone', others: [] }) }, read: async () => document })
      expect(await other.submit()).toBeNull()
      expect(other.closed.value).toEqual({ kind: 'gone' })
    }
  })

  it('leaves it as it is when it couldn’t be checked, and closes when someone else saved', async () => {
    let answer: () => Promise<KnowledgeSuggestionDetail> = async () => { throw new Error('network') }
    const { review } = reviewing({}, { look: () => answer() })
    await review.check()
    expect(review.closed.value).toBeNull()
    answer = async () => ({ ...suggestion, currentRevision: 2 })
    await review.check()
    expect(review.closed.value).toEqual({ kind: 'outdated', latest: 2 })
  })
})

describe('Dismissing', () => {
  it('is done when the server says so, or it’s already gone; otherwise it says nothing was dismissed', async () => {
    const dismissing = async (error: unknown) => {
      const { review } = reviewing({}, { dismiss: async () => { if (error) throw error } })
      return [await review.dismiss(), review.shown.value.length]
    }
    expect(await dismissing(null)).toEqual([true, 0])
    expect(await dismissing(refusal(404))).toEqual([true, 0])
    expect(await dismissing(refusal(500))).toEqual([false, 1])
    const { review } = reviewing({ currentRevision: 2 }) // an outdated one too
    expect(await review.dismiss()).toBe(true)
  })
})

describe('Where a revision came from, in words', () => {
  it('names the assistant beside its author, only when there was one', () => {
    const by = { you: false, name: 'Sam' }
    expect(revisionLine(5, '2026-12-31T10:00:00.000Z', by, 'Claude')).toBe('Revision 5 · Updated 31 Dec 2026 by Sam, from a suggestion by Claude')
    expect(revisionLine(5, '2026-12-31T10:00:00.000Z', by, null)).toBe('Revision 5 · Updated 31 Dec 2026 by Sam')
    expect(suggestionPath('w', 'd', 's')).toBe('/w/w/knowledge/d/suggestions/s')
  })
})
