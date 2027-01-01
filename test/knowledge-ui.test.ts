// Knowledge in the app, apart from its components (no DOM in this repo's tests): safe Markdown
// rendering, the editor (saved versus unsaved, stale and failed saves keep every edit, revert, loading
// the latest), protection when leaving or signing out, and the Library's places, states and words.
import { describe, expect, it } from 'vitest'
import type { KnowledgeDocumentDetail, KnowledgeRevisionView } from '../server/utils/knowledge'
import { createLeaveGuard } from '../app/definitions/leaving'
import { setSignOutCheck, signOutWith } from '../app/utils/signOut'
import { createKnowledgeEditor, knowledgeFailureWords } from '../app/knowledge/editor'
import {
  askedRevision, authorWords, documentCount, documentPath, editDocumentPath, knowledgePath, knowledgeState, knowledgeViewOf, momentOf,
  newDocumentPath, revisionLine, revisionPath,
} from '../app/knowledge/library'
import { renderMarkdown, safeUrl } from '../shared/features/knowledgeMarkdown'

const at = '2026-12-11T21:30:00.000Z'
const r1: KnowledgeRevisionView = { revision: 1, title: 'Principles', description: 'How we decide', content: '# Be kind', author: { you: false, name: 'Sam' }, suggestedBy: null, createdAt: at }
const r2: KnowledgeRevisionView = { ...r1, revision: 2, content: '# Be kind\n\nAnd clear.', author: { you: false, name: 'Olive' } }
const detail = (current: KnowledgeRevisionView): KnowledgeDocumentDetail => ({
  id: 'd1', createdAt: at, createdBy: r1.author, appearance: null, current, shown: current,
  revisions: [{ revision: current.revision, title: current.title, author: current.author, suggestedBy: null, createdAt: at }], mayEdit: true,
})
const refusal = (status: number, data: Record<string, unknown> = {}) => Object.assign(new Error(String(status)), { statusCode: status, data: { data } })
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('Rendering Markdown safely', () => {
  it('renders ordinary Markdown: headings, emphasis, lists, code, quotes and tables', () => {
    const html = renderMarkdown('# Title\n\n**bold** and *em*\n\n- one\n- two\n\n`code`\n\n> quoted\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nblock\n```')
    for (const tag of ['<h1>Title</h1>', '<strong>bold</strong>', '<em>em</em>', '<li>one</li>', '<code>code</code>', '<blockquote>', '<table>', '<td>1</td>', '<pre><code>block']) {
      expect(html).toContain(tag)
    }
  })

  it('never lets HTML through: scripts, styles, handlers and frames are shown as the text that was written', () => {
    const attacks = [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(1)>',
      '<iframe src="https://example.com"></iframe>',
      '<a href="javascript:alert(1)">x</a>',
      '<style>body{display:none}</style>',
      '<svg onload=alert(1)>',
      '<div onclick="alert(1)">click</div>',
    ]
    for (const attack of attacks) {
      const html = renderMarkdown(attack)
      expect(html, attack).not.toMatch(/<(script|img|iframe|style|svg|div)\b/i)
      expect(html, attack).not.toMatch(/<a\b/i)
      expect(html, attack).toContain('&lt;')
    }
  })

  it('makes links only to the web, email and the same document; never javascript:, data:, file: or protocol-relative ones', () => {
    for (const url of ['https://example.com/a?b=c', 'http://example.com', 'mailto:team@example.com', '#principles']) expect(safeUrl(url), url).toBe(true)
    for (const url of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'data:text/html,<b>x</b>', 'vbscript:x', 'file:///etc/passwd', '//evil.example', '/w/elsewhere', 'ftp://x', '#/route']) {
      expect(safeUrl(url), url).toBe(false)
    }
    expect(renderMarkdown('[docs](https://example.com)')).toBe('<p><a href="https://example.com" target="_blank" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer">docs</a></p>\n')
    for (const link of ['[x](javascript:alert(1))', '[x](data:text/html;base64,PHNjcmlwdD4=)', '[x](//evil.example)', '[x](java&#x73;cript:alert(1))', '[x](javascript&colon;alert(1))']) {
      expect(renderMarkdown(link), link).not.toMatch(/<a\b/)
    }
    expect(renderMarkdown('[x](#principles)')).toBe('<p><a href="#principles">x</a></p>\n') // in the same page: no new tab
    expect(renderMarkdown('[x](https://example.com "a\\" onmouseover=\\"alert(1)")')).not.toMatch(/onmouseover="/)
  })

  it('never loads anything to show it: an image becomes a link to it, and a bare address stays text', () => {
    const image = renderMarkdown('![Our org chart](https://example.com/chart.png)')
    expect(image).not.toMatch(/<img\b/)
    expect(image).toContain('>Image: Our org chart</a>')
    expect(image).toContain('href="https://example.com/chart.png"')
    expect(image).toContain('rel="noopener noreferrer nofollow"')
    expect(renderMarkdown('![x](javascript:alert(1))')).not.toMatch(/<a\b|<img\b/)
    expect(renderMarkdown('see https://example.com')).toBe('<p>see https://example.com</p>\n')
  })
})

describe('Writing a document', () => {
  it('a new one: nothing to save until something is written; problems shown once Save is pressed; sends no revision', async () => {
    const sent: unknown[] = []
    const e = createKnowledgeEditor({ base: null, save: async (request) => { sent.push(request); return { changed: true, document: detail(r1) } } })
    expect([e.dirty.value, e.canSave.value]).toEqual([false, false])
    e.edit({ description: 'Only a description' })
    expect(e.canSave.value).toBe(true)
    expect(e.shown.value).toEqual([]) // nothing said before Save
    expect(await e.submit()).toBeNull()
    expect(e.shown.value).toEqual(['Give the document a title.'])
    expect(sent).toEqual([])
    e.edit({ title: '  Principles ', content: 'a\r\nb' })
    expect(await e.submit()).toMatchObject({ changed: true })
    expect(sent).toEqual([{ title: 'Principles', description: 'Only a description', content: 'a\nb' }])
    expect(e.dirty.value).toBe(false) // saved: nothing left to lose
  })

  it('a new revision: says which revision it was edited from; changing something back leaves nothing to save', async () => {
    const sent: unknown[] = []
    const e = createKnowledgeEditor({ base: r1, save: async (request) => { sent.push(request); return { changed: true, document: detail(r2) } } })
    expect([e.title.value, e.description.value, e.content.value]).toEqual(['Principles', 'How we decide', '# Be kind'])
    e.edit({ content: '# Be kind!' })
    expect(e.dirty.value).toBe(true)
    e.edit({ content: '# Be kind' })
    expect([e.dirty.value, e.canSave.value]).toEqual([false, false]) // an unchanged save is never offered
    e.edit({ title: 'Principles ' })
    expect(e.dirty.value).toBe(false) // spaces around the title aren't a change
    e.edit({ content: '# Be kind\n\nAnd clear.' })
    await e.submit()
    expect(sent).toEqual([{ basedOn: 1, title: 'Principles', description: 'How we decide', content: '# Be kind\n\nAnd clear.' }])
  })

  it('a stale save keeps every edit, says so, and won’t save again until the latest is loaded in their place', async () => {
    let calls = 0
    const e = createKnowledgeEditor({ base: r1, save: async () => { calls++; throw refusal(409, { reason: 'stale', latest: 2, problems: ['Someone saved revision 2 of this document while you were editing revision 1. Nothing of yours was saved, and your changes are still here.'] }) } })
    e.edit({ content: 'My careful edit' })
    expect(await e.submit()).toBeNull()
    expect(e.stale.value).toBe(2)
    expect(e.content.value).toBe('My careful edit')
    expect(e.dirty.value).toBe(true)
    expect(e.shown.value[0]).toMatch(/Nothing of yours was saved/)
    expect(e.canSave.value).toBe(false)
    e.edit({ content: 'My careful edit, refined' }) // still theirs to keep working on
    expect(e.stale.value).toBe(2)
    expect(await e.submit()).toBeNull()
    expect(calls).toBe(1) // never sent over the newer revision
    e.rebase(r2) // load the latest, chosen explicitly
    expect([e.stale.value, e.content.value, e.dirty.value, e.base.value?.revision]).toEqual([null, '# Be kind\n\nAnd clear.', false, 2])
  })

  it('a failed save keeps every edit, in the server’s words or plain ones', async () => {
    const e = createKnowledgeEditor({ base: r1, save: async () => { throw refusal(500) } })
    e.edit({ content: 'Edited' })
    expect(await e.submit()).toBeNull()
    expect(e.content.value).toBe('Edited')
    expect(e.shown.value).toEqual(['That didn’t work, and nothing was saved. Please try again.'])
    expect(knowledgeFailureWords(refusal(403))).toEqual(['You can’t write Knowledge here, and nothing was saved.'])
    expect(knowledgeFailureWords(refusal(422, { problems: ['Keep the title to 120 characters.'] }))).toEqual(['Keep the title to 120 characters.'])
    expect(knowledgeFailureWords(refusal(401))[0]).toMatch(/signed out/)
  })

  it('revert goes back to the revision being edited (or to nothing, for a new document)', () => {
    const e = createKnowledgeEditor({ base: r1, save: async () => ({ changed: true, document: detail(r2) }) })
    e.edit({ title: 'Other', description: 'Else', content: 'Gone' })
    e.revert()
    expect([e.title.value, e.description.value, e.content.value, e.dirty.value]).toEqual(['Principles', 'How we decide', '# Be kind', false])
    const n = createKnowledgeEditor({ base: null, save: async () => ({ changed: true, document: detail(r1) }) })
    n.edit({ title: 'Draft', content: 'Text' })
    n.revert()
    expect([n.title.value, n.content.value, n.dirty.value]).toEqual(['', '', false])
  })
})

describe('Leaving unsaved Knowledge', () => {
  it('asks before losing edits, holds while saving, and leaves freely once saved or unchanged', async () => {
    const save = deferred<{ changed: boolean; document: KnowledgeDocumentDetail }>()
    const e = createKnowledgeEditor({ base: r1, save: () => save.promise })
    const guard = createLeaveGuard(() => ({ dirty: e.dirty.value, saving: e.saving.value, saved: !!e.saved.value }))
    expect(await guard.beforeLeave()).toBe(true) // nothing changed
    e.edit({ content: 'Changed' })
    const leaving = guard.beforeLeave()
    expect(guard.asking.value).toBe(true)
    guard.answer(false) // Keep editing
    expect(await leaving).toBe(false)
    expect(e.content.value).toBe('Changed')
    const event = { preventDefault: () => {}, returnValue: undefined as unknown }
    expect(guard.beforeUnload(event)).toBe(true) // a reload or closing the tab asks too
    guard.rearm()
    const saving = e.submit()
    expect(await guard.beforeLeave()).toBe(false) // held while the server has it
    expect(guard.held.value).toBe(true)
    save.resolve({ changed: true, document: detail(r2) })
    await saving
    expect(await guard.beforeLeave()).toBe(true) // saved
  })

  it('asks before signing out, and keeps the session and the edits when the answer is Keep editing', async () => {
    const e = createKnowledgeEditor({ base: r1, save: async () => ({ changed: true, document: detail(r2) }) })
    const guard = createLeaveGuard(() => ({ dirty: e.dirty.value, saving: e.saving.value, saved: !!e.saved.value }))
    const stop = setSignOutCheck(guard.beforeLeave)
    e.edit({ content: 'Unsaved' })
    let ended = false
    const out = signOutWith({ endSession: async () => { ended = true }, forget: () => {}, goToSignIn: async () => {} })
    guard.answer(false)
    expect(await out).toBe(false)
    expect([ended, e.content.value]).toEqual([false, 'Unsaved'])
    stop()
  })
})

describe('The Library’s places, states and words', () => {
  it('has its places, and reads the revision asked for from the address', () => {
    expect([knowledgePath('w'), newDocumentPath('w'), documentPath('w', 'd'), editDocumentPath('w', 'd'), revisionPath('w', 'd', 2)])
      .toEqual(['/w/w/knowledge', '/w/w/knowledge/new', '/w/w/knowledge/d', '/w/w/knowledge/d/edit', '/w/w/knowledge/d?revision=2'])
    expect([askedRevision('3'), askedRevision(['2']), askedRevision('0'), askedRevision('x'), askedRevision(undefined), askedRevision('1e3')]).toEqual([3, 2, null, null, null, null])
  })

  it('never shows a failed or unfinished request as an empty Library; a search with no matches isn’t empty either', () => {
    expect(knowledgeState(true, null, null)).toBe('loading')
    expect(knowledgeState(false, new Error('x'), null)).toBe('failed')
    expect(knowledgeState(false, null, null)).toBe('failed')
    expect(knowledgeState(false, null, { documents: [], total: 0, mayEdit: true })).toBe('empty')
    expect(knowledgeState(false, null, { documents: [], total: 3, mayEdit: true })).toBe('listed')
    expect([knowledgeViewOf('list'), knowledgeViewOf('grid'), knowledgeViewOf('cards'), knowledgeViewOf(null)]).toEqual(['list', 'grid', 'grid', 'grid'])
  })

  it('says who saved what, and when, the same on the server and in every browser', () => {
    expect([authorWords({ you: true, name: 'Sam' }), authorWords({ you: false, name: 'Sam' }), authorWords({ you: false, name: null })]).toEqual(['you', 'Sam', 'a former member'])
    expect(momentOf(at)).toBe('11 Dec 2026, 21:30 UTC')
    expect(revisionLine(1, at, { you: true, name: 'Sam' })).toBe('Revision 1 · Written 11 Dec 2026 by you')
    expect(revisionLine(4, at, { you: false, name: 'Olive' })).toBe('Revision 4 · Updated 11 Dec 2026 by Olive')
    expect([documentCount(1), documentCount(3)]).toEqual(['1 document', '3 documents'])
  })
})
