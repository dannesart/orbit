// Comparing Knowledge revisions (docs/domain/knowledge.md, Comparing revisions): what counts as a change and
// how it's shown, what rendering hides, the limits and their honest fallbacks, who may compare (on Orbit's real
// migrations, PGlite, as orbit_app), and the page's places and steps. Every text here is made up.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { changeCount, changeToShow, compareWords, comparisonKey, comparisonPath } from '../app/knowledge/library'
import { compareKnowledgeRevisions, createKnowledgeDocument, saveKnowledgeRevision } from '../server/utils/knowledge'
import { COMPARISON_LIMITS, type ComparedPart, compareKnowledge } from '../shared/features/knowledgeComparison'
import { renderMarkdown } from '../shared/features/knowledgeMarkdown'
import { attentionWorld } from './attention-world'
import { startTestDatabase } from './db'

const doc = (content: string, title = 'Harbour guide', description = '') => ({ title, description, content })
const compared = (before: string, after: string) => {
  const { content } = compareKnowledge(doc(before), doc(after))
  if (content.kind !== 'compared') throw new Error(content.kind)
  return content
}
const changes = (before: string, after: string): ComparedPart[][] => compared(before, after).segments.flatMap((s) => (s.kind === 'change' ? [s.parts] : []))
const kinds = (before: string, after: string) => changes(before, after).map((c) => c.map((p) => p.kind))
const notes = (before: string, after: string) => changes(before, after).flat().flatMap((p) => p.notes)
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
/** One revision as the comparison shows it: what stayed, with only its own side of each change. */
const side = (before: string, after: string, own: readonly ComparedPart['kind'][]) =>
  compared(before, after).segments.map((s) => (s.kind === 'same' ? s.html : s.parts.filter((p) => own.includes(p.kind)).map((p) => p.html).join(''))).join('')

describe('What changed, piece by piece', () => {
  it('marks what was added, removed and changed, and leaves the rest as it reads', () => {
    const before = '# Mooring\n\nBoats arrive from the east.\n\nCall ahead before noon.\n\nThe café is closed.'
    const after = '# Mooring\n\nBoats arrive from the west.\n\nCall ahead before noon.\n\nBring your own rope.'
    const { segments, retyped } = compared(before, after)
    expect(retyped).toBe(false)
    expect(segments.map((s) => s.kind)).toEqual(['same', 'change', 'same', 'change'])
    expect(segments[0]).toEqual({ kind: 'same', html: '<h1>Mooring</h1>\n' })
    expect(segments[1]).toEqual({ kind: 'change', parts: [
      { kind: 'before', html: '<p>Boats arrive from the <del>east</del>.</p>\n', notes: [] },
      { kind: 'after', html: '<p>Boats arrive from the <ins>west</ins>.</p>\n', notes: [] },
    ] })
    // Nothing alike: one gone and one new, not a before and after.
    expect(segments[3]).toEqual({ kind: 'change', parts: [
      { kind: 'removed', html: '<p>The café is closed.</p>\n', notes: [] },
      { kind: 'added', html: '<p>Bring your own rope.</p>\n', notes: [] },
    ] })
  })

  it('counts neighbouring changes as one, and marks a run of changed words as one', () => {
    expect(kinds('One.\n\nLast.', 'One.\n\nTwo.\n\nThree.\n\nLast.')).toEqual([['added']])
    const [[, after]] = changes('We meet every single Monday at nine by the pier.', 'We meet on most quiet days at nine by the pier.') as [[ComparedPart, ComparedPart]]
    expect(after.html).toBe('<p>We meet <ins>on most quiet days</ins> at nine by the pier.</p>\n')
  })

  it('compares titles and descriptions too, and says when one is new or gone', () => {
    const c = compareKnowledge(doc('Same', 'Harbour guide', ''), doc('Same', 'Harbour handbook', 'For new crew'))
    expect(c.title).toEqual({
      before: [{ text: 'Harbour ', changed: false }, { text: 'guide', changed: true }],
      after: [{ text: 'Harbour ', changed: false }, { text: 'handbook', changed: true }],
    })
    expect(c.description).toEqual({ before: [], after: [{ text: 'For new crew', changed: false }] })
    expect(compareKnowledge(doc('Same'), doc('Same'))).toMatchObject({ title: null, description: null })
  })

  it('finds nothing in identical revisions, empty ones included', () => {
    expect(compared('# A\n\nb', '# A\n\nb')).toEqual({ kind: 'compared', segments: [{ kind: 'same', html: '<h1>A</h1>\n<p>b</p>\n' }], retyped: false })
    expect(compared('', '')).toEqual({ kind: 'compared', segments: [], retyped: false })
    expect(kinds('', 'Hello.')).toEqual([['added']])
    expect(kinds('Hello.', '')).toEqual([['removed']])
  })

  it('doesn’t call it a change when text is typed differently but reads the same, and says that it was', () => {
    for (const [a, b] of [['*calm*\n\nx', '_calm_\n\nx'], ['one\ntwo', 'one two'], ['- a\n- b', '* a\n* b'], ['a\n\nb', 'a\n\n\n\nb'], ['- a\n- b', '- a\n\n- b']] as const) {
      expect([kinds(a, b), compared(a, b).retyped], `${a} → ${b}`).toEqual([[], true])
    }
  })

  it('keeps both revisions whole: each side reads exactly as that revision does', () => {
    const before = '# Title\n\nIntro with **bold** and `code`.\n\n1. one\n2. two\n3. three\n\n> quoted\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```js\nlet x = 1\n\nlet y\n```\n\n- top\n  - under\n\nSee [the map][m].\n\n[m]: https://map.example'
    const after = '# Title\n\nIntro with **bold** words and `code`.\n\n1. one\n2. three\n3. four\n\n> quoted twice\n\n| a | b |\n|---|---|\n| 1 | 3 |\n\n```js\nlet x = 2\n\nlet y\n```\n\n- top\n  - under\n  - more\n\n---\n\nSee [the map][m] now.\n\n[m]: https://map.example'
    expect(text(side(before, after, ['added', 'after']))).toBe(text(renderMarkdown(after)))
    expect(text(side(before, after, ['removed', 'before']))).toBe(text(renderMarkdown(before)))
  })
})

describe('Markdown keeps its shape', () => {
  it('keeps list items in lists, with the numbers they have in their own revision', () => {
    const [change] = changes('1. Tie up\n2. Pay\n3. Rest', '1. Tie up\n2. Say hello\n3. Pay\n4. Rest')
    expect(change).toEqual([{ kind: 'added', html: '<ol>\n<li value="2">Say hello</li>\n</ol>\n', notes: [] }])
    expect(side('1. Tie up\n2. Pay', '1. Tie up\n2. Say hello\n3. Pay', ['added', 'after'])).toContain('<li value="3">Pay</li>')
    expect(changes('- a\n- b', '- a\n- b\n- c')[0]).toEqual([{ kind: 'added', html: '<ul>\n<li>c</li>\n</ul>\n', notes: [] }])
  })

  it('shows a table or a piece of code whole, before and after, with what differs marked inside it', () => {
    const [[, table]] = changes('| Berth | Metres |\n|---|---|\n| A | 10 |\n| B | 12 |', '| Berth | Metres |\n|---|---|\n| A | 10 |\n| B | 14 |') as [[ComparedPart, ComparedPart]]
    expect(table.html).toMatch(/^<table>[\s\S]*<td>10<\/td>[\s\S]*<td><ins>14<\/ins><\/td>[\s\S]*<\/table>\n$/)
    const [[, code]] = changes('```sh\nopen gate\n\nclose gate\n```', '```sh\nopen gate\n\nclose door\n```') as [[ComparedPart, ComparedPart]]
    expect(code.html).toBe('<pre><code class="language-sh">open gate\n\nclose <ins>door</ins>\n</code></pre>\n')
  })

  it('marks words inside bold, links and code without breaking them', () => {
    const [[before, after]] = changes('Ask **Sam Reed** or [the crew](https://crew.example) to run `dock now`.', 'Ask **Sam Lane** or [the whole crew](https://crew.example) to run `dock later`.') as [[ComparedPart, ComparedPart]]
    expect(before.html).toContain('<strong>Sam <del>Reed</del></strong>')
    expect(after.html).toContain('<strong>Sam <ins>Lane</ins></strong>')
    expect(after.html).toMatch(/<a href="https:\/\/crew\.example"[^>]*>the <ins>whole<\/ins> crew<\/a>/)
    expect(after.html).toContain('<code>dock <ins>later</ins></code>')
  })

  it('never lets HTML or an unsafe link through, marked or not', () => {
    const all = JSON.stringify(compared(
      'Hello <img src=x onerror=alert(1)> there friend.\n\n`<b>` is how we say it here.\n\n![x](https://a.example/p.png) the picture of the pier',
      'Hello <script>alert(1)</script> there friend.\n\n`<i onclick=x>` is how we say it here.\n\n![x](javascript:alert(1)) the picture of the pier\n\n[y](javascript:alert(1))',
    ).segments)
    expect(all).not.toMatch(/<(script|img|b|i|iframe)\b/i)
    expect(all).not.toMatch(/href=\\"javascript/i)
    const line = compareKnowledge(doc('', 'a <b>one</b>'), doc('', 'a <b>two</b>')).title! // text, never HTML
    expect(line.after.map((t) => t.text).join('')).toBe('a <b>two</b>')
  })
})

describe('What reading would hide is said in words', () => {
  it('says when a link goes elsewhere under the same words, wherever its address is written', () => {
    const said = ['The link “our rates” now goes to https://b.example/. Before, it went to https://a.example/.']
    expect(notes('See [our rates](https://a.example/).', 'See [our rates](https://b.example/).')).toEqual(said)
    expect(notes('See [our rates][r].\n\n[r]: https://a.example/', 'See [our rates][r].\n\n[r]: https://b.example/')).toEqual(said)
  })

  it('says it beside other changes too, and when a link or image is new, gone or replaced', () => {
    expect(notes('Read [the rules](https://a.example/) first today.', 'Read [the rules](https://b.example/) first tomorrow.')).toEqual(['The link “the rules” now goes to https://b.example/. Before, it went to https://a.example/.'])
    expect(notes('Read the rules first.', 'Read [the rules](https://a.example/) first.')).toEqual(['The link “the rules” is new. It goes to https://a.example/.'])
    expect(notes('Read [the rules](https://a.example/) first.', 'Read the rules first.')).toEqual(['The link “the rules” is gone. It went to https://a.example/.'])
    expect(notes('![Map](https://a.example/1.png)', '![Map](https://a.example/2.png)')).toEqual(['The image “Map” now goes to https://a.example/2.png. Before, it went to https://a.example/1.png.'])
    // The same place under other words: the words are marked, and there's nothing hidden to say.
    expect(notes('Read [the old rules](https://a.example/) first.', 'Read [the new rules](https://a.example/) first.')).toEqual([])
  })

  it('says when only formatting, numbering, a code’s language or what can’t be seen is different', () => {
    expect(notes('We are kind.', 'We are **kind**.')).toEqual(['The words are the same. Only how they’re formatted is different.'])
    expect(notes('## Kindness', '### Kindness')).toEqual(['The words are the same. Only how they’re formatted is different.'])
    expect(notes('1. a\n2. b', '5. a\n6. b')).toEqual(['The words are the same. The numbering is different.'])
    expect(notes('```js\nx\n```', '```ts\nx\n```')).toEqual(['The language named for this code is now “ts”. Before, it was “js”.'])
    expect(notes('Pay the harbour master here.', 'Pay the har\u200Bbour master here.')).toEqual(['Only spacing or characters you can’t see are different here.'])
    expect(notes('Pay ten crowns at the caf\u00e9.', 'Pay ten crowns at the cafe\u0301.')).toEqual(['Only spacing or characters you can’t see are different here.'])
  })

  it('says the first few of many, and how many more; and doesn’t look into thousands', () => {
    const links = (host: string, n: number) => Array.from({ length: n }, (_, i) => `[place ${i}](https://${host}.example/${i})`).join(' ')
    const some = notes(links('a', 30), links('b', 30))
    expect(some).toHaveLength(COMPARISON_LIMITS.linkNotes + 1)
    expect(some.at(-1)).toBe('22 more links here changed too.')
    expect(notes(links('a', 600), links('b', 600))).toEqual(['Some links here now go elsewhere. There are too many to list.'])
  })
})

describe('Bounded, and honest about it', () => {
  const long = (line: (i: number) => string) => { let s = ''; for (let i = 0; s.length < 99_000; i++) s += `${line(i)}\n\n`; return s }
  const para = (i: number, extra = '') => `Paragraph ${i} tells the crew something ${extra}useful about the harbour and its tides.`

  it('compares a document of the largest size in detail, wherever it changed', () => {
    const found = changes(long((i) => para(i)), long((i) => para(i, i % 10 ? '' : 'really ')))
    expect(found.length).toBeGreaterThan(100)
    expect(found[0]!.map((p) => p.kind)).toEqual(['before', 'after'])
    expect(found[0]![1]!.html).toContain('<ins>really</ins> ')
  })

  it('says so when little is left, or too much differs, instead of guessing', () => {
    const rewrite = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('\n\n')
    expect(compareKnowledge(doc(rewrite(40, (i) => para(i))), doc(rewrite(40, (i) => `Entirely other words, number ${i}.`))).content).toEqual({ kind: 'rewritten' })
    expect(compareKnowledge(doc('a\n\n'.repeat(30_000)), doc('b\n\n'.repeat(30_000))).content).toEqual({ kind: 'too_much' })
    // A short text rewritten is still clearest shown.
    expect(kinds('We open at nine.', 'Closed for the winter season.')).toEqual([['removed', 'added']])
  })

  it('leaves words unmarked, but shows before and after, when one piece differs too much inside', () => {
    const words = (n: number, w: string) => Array.from({ length: n }, (_, i) => (i % 2 ? w + i : `same${i}`)).join(' ')
    const [[before, after]] = changes(words(2000, 'old'), words(2000, 'new')) as [[ComparedPart, ComparedPart]]
    expect([before.kind, after.kind]).toEqual(['before', 'after'])
    expect(before.html + after.html).not.toMatch(/<ins>|<del>/)
  })

  it('always gives the same answer for the same two revisions', () => {
    const [a, b] = [long((i) => para(i)), long((i) => para(i, i % 3 ? '' : 'very '))]
    expect(compareKnowledge(doc(a), doc(b))).toEqual(compareKnowledge(doc(a), doc(b)))
  })
})

describe('Who may compare, and what', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  beforeAll(async () => { db = await startTestDatabase({ asApp: true }) }, 60_000)
  afterAll(async () => { await db?.close() })

  it('is any member, for two revisions of a document of this workspace’s, always earlier to later', async () => {
    const w = await attentionWorld(db.sql)
    const made = await createKnowledgeDocument(db.sql, w.steward.id, w.ws, { title: 'Tides', description: '', content: 'High at noon.' })
    if (!made.ok) throw new Error(made.reason)
    const id = made.document.id
    for (const [basedOn, content] of [[1, 'High at one.'], [2, 'High at two.']] as const) {
      expect(await saveKnowledgeRevision(db.sql, w.steward.id, w.ws, id, { basedOn, title: 'Tides', description: '', content })).toMatchObject({ ok: true })
    }
    const forward = await compareKnowledgeRevisions(db.sql, w.member.id, w.ws, id, 1, 3)
    expect(forward).toMatchObject({ documentId: id, earlier: 1, later: 3, content: { kind: 'compared' } })
    expect(JSON.stringify(forward)).toContain('<ins>two</ins>')
    expect(await compareKnowledgeRevisions(db.sql, w.member.id, w.ws, id, 3, 1)).toEqual(forward)

    expect(await compareKnowledgeRevisions(db.sql, w.outsider.id, w.ws, id, 1, 3)).toBeNull()
    expect(await compareKnowledgeRevisions(db.sql, w.member.id, w.ws, id, 1, 4)).toBeNull() // never another in its place
    expect(await compareKnowledgeRevisions(db.sql, w.member.id, w.ws, id, 2, 2)).toBeNull()
    expect(await compareKnowledgeRevisions(db.sql, w.member.id, w.ws, 'not-an-id', 1, 2)).toBeNull()
    const elsewhere = await attentionWorld(db.sql, 'Elsewhere')
    expect(await compareKnowledgeRevisions(db.sql, elsewhere.steward.id, elsewhere.ws, id, 1, 3)).toBeNull()
  })
})

describe('The comparison’s place and steps', () => {
  it('names both revisions in its address, and is kept once whichever is named first', () => {
    expect(comparisonPath('w', 'd', 5, 4)).toBe('/w/w/knowledge/d?revision=5&compare=4')
    expect(comparisonKey('w', 'd', 5, 4)).toBe(comparisonKey('w', 'd', 4, 5))
    expect(comparisonKey('w', 'd', 5, 4).startsWith('knowledge:w')).toBe(true) // cleared with the rest after a save
    expect([compareWords(4, 2), compareWords(2, 4)]).toEqual(Array(2).fill('Compare revision 2 with revision 4')) // earlier first, whichever is read
    expect([changeCount(1), changeCount(14)]).toEqual(['1 change', '14 changes'])
  })

  it('goes to the next or previous change from the one shown, or from where the person is reading', () => {
    const places = [{ top: -500, bottom: -400 }, { top: 100, bottom: 200 }, { top: 900, bottom: 950 }]
    expect(changeToShow(places, 'next', 0, 300)).toBe(1)
    expect(changeToShow(places, 'previous', 2, 300)).toBe(1)
    expect([changeToShow(places, 'next', 2, 300), changeToShow(places, 'previous', 0, 300)]).toEqual([2, 0]) // no further
    expect([changeToShow(places, 'next', null, 300), changeToShow(places, 'previous', null, 300)]).toEqual([2, 1])
    expect([changeToShow(places, 'next', null, 2000), changeToShow(places, 'previous', null, -600)]).toEqual([2, 0])
    expect(changeToShow(places, 'next', null, 80)).toBe(1) // one already on screen isn't skipped
    expect(changeToShow([], 'next', null, 0)).toBeNull()
  })
})
