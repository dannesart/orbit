// Reviewing a suggested Knowledge revision, change by change (shared/features/knowledgeReview.ts): putting the
// original back, undoing that, and Markdown that stays what it was. Every text here is made up.
import { describe, expect, it } from 'vitest'
import { type PlacedContent, placeContent, readingOf } from '../shared/features/knowledgeComparison'
import { type Restoration, keptOf, putBack, undoPutBack } from '../shared/features/knowledgeReview'

const kindsOf = (c: PlacedContent) => (c.kind === 'compared' ? c.segments.map((s) => s.kind) : [c.kind])
const changesIn = (base: string, text: string) => kindsOf(placeContent(base, text)).filter((k) => k === 'change').length
const back = (base: string, text: string, n: number, id = 1) => {
  const done = putBack(base, text, n, id)
  if (!done) throw new Error('not put back')
  return done
}

const BASE = '# Mooring\n\nBoats arrive from the east.\n\nCall ahead before noon.\n\nThe café is closed.\n'
const SUGGESTED = '# Mooring\n\nBoats arrive from the west.\n\nCall ahead before noon.\n\nBring your own rope.\n\nThe café is closed on Mondays.\n'

describe('Putting the original back', () => {
  it('replaces one change with the original and leaves the others as suggested', () => {
    expect(changesIn(BASE, SUGGESTED)).toBe(2)
    const first = back(BASE, SUGGESTED, 0)
    expect(first).toMatchObject({ text: SUGGESTED.replace('west', 'east'), together: 1 })
    expect(changesIn(BASE, first.text)).toBe(1)
    // The last one put back: exactly the original, as it was typed.
    expect(back(BASE, first.text, 0).text).toBe(BASE)
    expect(putBack(BASE, BASE, 0, 1)).toBeNull()
  })

  it('leaves out what was added, and brings back what was removed, wherever it was', () => {
    expect(back('A.\n\nC.', 'A.\n\nB.\n\nC.\n\nD.', 0).text).toBe('A.\n\nC.\n\nD.')
    expect(back('A.\n\nC.', 'A.\n\nB.\n\nC.\n\nD.', 1).text).toBe('A.\n\nB.\n\nC.\n') // then nothing after it
    // Removed from the end, with no empty line left to separate it: it isn't joined to the paragraph above.
    expect(readingOf(back('First one.\n\nA.\n\nC.', 'First two.\n\nA.', 1).text)).toEqual(readingOf('First two.\n\nA.\n\nC.'))
    expect(readingOf(back('Z.\n\nA.\n\nLast one.', 'A.\n\nLast two.', 0).text)).toEqual(readingOf('Z.\n\nA.\n\nLast two.'))
  })

  it('keeps lists lists: one item at a time, numbered as they were', () => {
    const base = '1. Tie up\n2. Pay\n3. Sleep\n\nThat is all.'
    const text = '1. Radio in\n2. Tie up\n3. Pay\n4. Sleep well\n\nThat is all.'
    expect(changesIn(base, text)).toBe(2)
    const done = back(base, text, 0)
    expect(readingOf(done.text)).toEqual(readingOf('1. Tie up\n2. Pay\n3. Sleep well\n\nThat is all.'))
    expect(readingOf(undoPutBack(base, done.text, done.restoration)!)).toEqual(readingOf(text))
    const nested = back('- One\n  - Inner\n- Two\n- Three', '- One\n  - Inner changed\n- Two\n- Three!', 0)
    expect(nested.text).toBe('- One\n  - Inner\n- Two\n- Three!')
  })

  it('keeps tables, quotes and code whole', () => {
    const table = '| Berth | Length |\n| --- | --- |\n| A | 9 m |\n'
    const code = '```sh\nharbour open\n\nharbour close\n```\n'
    const base = `${table}\n> Quiet after ten.\n\n${code}\nEnd.`
    const text = `${table.replace('9 m', '12 m')}\nPlain now.\n\n${code.replace('close', 'shut')}\nEnd!`
    // Neighbouring pieces that all changed are one change; with something between them, each is its own.
    const apart = (t: string) => t.replace('\n> Quiet', '\nBetween.\n\n> Quiet').replace('\nPlain', '\nBetween.\n\nPlain').replace('\n```sh', '\nAgain.\n\n```sh')
    const done = back(apart(base), apart(text), 0)
    expect(done.text).toBe(apart(text).replace('12 m', '9 m'))
    expect(changesIn(apart(base), apart(text))).toBe(3)
  })

  // Where the links lead is said once, at the end: no paragraph with one can go back without the others.
  const linked = (to: string, words: string[]) => `${words.map((w) => `${w} [chart][c].\n\nStill ${w}.`).join('\n\n')}\n\n[c]: https://${to}.example/`

  it('puts changes back together when one can’t stand without the other, and undoes them together', () => {
    const [base, text] = [linked('old', ['One', 'Two']), linked('new', ['One', 'Two'])]
    expect(changesIn(base, text)).toBe(2)
    for (const n of [0, 1]) {
      const done = back(base, text, n)
      expect(done).toMatchObject({ together: 2, text: base })
      expect(undoPutBack(base, done.text, done.restoration)).toBe(text)
    }
  })

  it('does nothing rather than change what else reads differently', () => {
    const words = ['One', 'Two', 'Three', 'Four', 'Five']
    expect(changesIn(linked('old', words), linked('new', words))).toBe(5)
    expect(putBack(linked('old', words), linked('new', words), 2, 1)).toBeNull()
  })

  it('has nothing to put back one by one when most was rewritten', () => {
    const many = (word: string) => Array.from({ length: 30 }, (_, i) => `${word}${i} ${word}a ${word}b ${word}c.`).join('\n\n')
    expect(placeContent(many('x'), many('y')).kind).toBe('rewritten')
    expect(putBack(many('x'), many('y'), 0, 1)).toBeNull()
  })
})

describe('Undoing it', () => {
  it('returns to exactly the text before, when nothing else changed', () => {
    const done = back(BASE, SUGGESTED, 1)
    expect(undoPutBack(BASE, done.text, done.restoration)).toBe(SUGGESTED)
  })

  it('works in any order, and after editing somewhere else', () => {
    const a = back(BASE, SUGGESTED, 0, 1)
    const b = back(BASE, a.text, 0, 2)
    expect(b.text).toBe(BASE)
    const without = undoPutBack(BASE, b.text, a.restoration)!
    expect(readingOf(without)).toEqual(readingOf(BASE.replace('east', 'west')))
    const edited = b.text.replace('# Mooring', '# Mooring boats')
    expect(readingOf(undoPutBack(BASE, edited, b.restoration)!)).toEqual(readingOf(SUGGESTED.replace('west', 'east').replace('# Mooring', '# Mooring boats')))
  })

  it('isn’t offered once the original there has been edited, or what was left out written in by hand', () => {
    const done = back(BASE, SUGGESTED, 0)
    const view = (text: string, r: Restoration) => kindsOf(placeContent(BASE, text, keptOf([r])))
    expect(view(done.text, done.restoration)).toContain('kept')
    const edited = done.text.replace('from the east', 'from the north')
    expect(view(edited, done.restoration)).not.toContain('kept')
    expect(undoPutBack(BASE, edited, done.restoration)).toBeNull()
    const left = back('A.\n\nC.', 'A.\n\nB.\n\nC.', 0)
    expect(view('A.\n\nB.\n\nC.', left.restoration)).not.toContain('kept')
  })

  it('shows what was put back in its place, complete with the rest', () => {
    const done = back(BASE, SUGGESTED, 0)
    const content = placeContent(BASE, done.text, keptOf([done.restoration]))
    if (content.kind !== 'compared') throw new Error(content.kind)
    expect(content.segments.map((s) => s.kind)).toEqual(['same', 'kept', 'same', 'change'])
    expect(content.segments[1]).toMatchObject({ id: 1, html: '<p>Boats arrive from the east.</p>\n' })
    const empty = back('', 'All new.', 0)
    expect(empty.text).toBe('')
    expect(kindsOf(placeContent('', '', keptOf([empty.restoration])))).toEqual(['kept'])
    expect(undoPutBack('', '', empty.restoration)).toBe('All new.')
  })
})

describe('Whatever the document', () => {
  // The same made-up documents every time: a small generator with a fixed seed.
  const random = (seed: number) => () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0) >>> 0) / 2 ** 32
  const WORDS = 'harbour boat rope tide chart berth crew light storm anchor quiet morning'.split(' ')

  it('puts any change back leaving everything else reading as it did, undoes it, and all of them make the original', () => {
    let done = 0
    let refused = 0
    let joined = 0
    for (let seed = 1; seed <= 160; seed++) {
      const next = random(seed * 7919)
      const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]!
      const words = () => Array.from({ length: 2 + Math.floor(next() * 5) }, () => pick(WORDS)).join(' ')
      const block = (): string => pick([
        () => `${words()}.`, () => `${words()}.\n${words()}.`, () => `## ${words()}`, () => `- ${words()}\n- ${words()}\n- ${words()}`,
        () => `1. ${words()}\n2. ${words()}\n3. ${words()}`, () => `- ${words()}\n\n  ${words()}\n\n- ${words()}`, () => `> ${words()}`,
        () => `\`\`\`\n${words()}\n\n${words()}\n\`\`\``, () => `    ${words()}`, () => '---', () => `| a | b |\n| - | - |\n| ${words()} | ${words()} |`,
        () => `${words()}\n===`, () => `3. ${words()}\n4. ${words()}`,
      ])()
      const blocks = Array.from({ length: 5 + Math.floor(next() * 6) }, block)
      const gap = () => pick(['\n\n', '\n\n', '\n\n', '\n', '\n\n\n'])
      const join = (parts: string[]) => parts.reduce((all, p) => (all ? all + gap() + p : p), '') + pick(['', '\n'])
      const base = join(blocks)
      const text = join(blocks.flatMap((b) => {
        const r = next()
        return r < 0.12 ? [] : r < 0.24 ? [block(), b] : r < 0.36 ? [b.replace(pick(WORDS), 'changed')] : r < 0.42 ? [block()] : [b]
      }))
      const total = changesIn(base, text)
      for (let n = 0; n < total; n++) {
        const result = putBack(base, text, n, 1)
        if (!result) { refused++; continue }
        done++
        if (result.together > 1) joined++
        expect(changesIn(base, result.text), `seed ${seed}, change ${n}`).toBe(total - result.together)
        expect(undoPutBack(base, result.text, result.restoration)).toBe(text)
        // And undone once something else has been written: everything reads as it would have.
        const later = undoPutBack(base, `${result.text}\n\nWritten since.`, result.restoration)
        if (later !== null) expect(readingOf(later), `seed ${seed}, change ${n}, undone later`).toEqual(readingOf(`${text}\n\nWritten since.`))
      }
      // All of them, one after another.
      let now = text
      for (let i = 0; i < 40 && changesIn(base, now); i++) {
        const result = putBack(base, now, 0, i)
        if (!result) break
        now = result.text
      }
      if (!changesIn(base, now) && total) expect(readingOf(now), `seed ${seed}`).toEqual(readingOf(base))
    }
    console.info(`put back ${done}, of which ${joined} with another; not possible alone ${refused}`)
    expect(done).toBeGreaterThan(200)
    expect(refused).toBeLessThan(done * 0.05)
  }, 30_000) // hundreds of documents: seconds, more on a busy machine
})
