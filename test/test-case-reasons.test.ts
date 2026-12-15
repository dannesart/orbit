// Mission 9.3.2, migration review: two edge cases of what a Test case can expect, as Orbit's boundary
// reports it (the database's side: test-cases.test.ts).
//   1. An unexpected property's name is a key of the Value itself, whatever it is (empty, only spaces,
//      a line break), so it can be expected exactly; every other name in a place is a property of the
//      Definition, by Definitions' naming rule. Said exactly, and "Expect these reasons" never offers
//      quietly fewer reasons than the boundary gives.
//   2. A Value too large in both ways is refused for one reason, whatever the order of its properties.
import { describe, expect, it } from 'vitest'
import { acceptValue, exceededBound } from '../shared/features/acceptance'
import { type DefinitionVersion, type Field, type Resolve, checkPropertyNames, validate } from '../shared/features/definitions'
import { EXAMPLE_PROPERTIES_MAX, EXAMPLE_TEXT_MAX } from '../shared/features/exampleData'
import { EXPECTED_ISSUES_MAX, type Expectation, expectationFrom, issueWords, nameWords, offerFor, parseExpectation, placeWords } from '../shared/features/testCases'

const ch = (code: number) => String.fromCodePoint(code)
const BS = ch(92)
const LF = ch(10)
const TAB = ch(9)
const NBSP = ch(0xa0)
const NUL = ch(0)
const LONE = String.fromCharCode(0xd800)

const WS = '00000000-0000-4000-8000-0000000000aa'
const PERSON = { id: '10000000-0000-4000-8000-000000000001', version: 1 }
const VERSION: DefinitionVersion = {
  id: PERSON.id, version: 1, name: 'Person', workspaceId: WS,
  fields: [{ name: 'firstName', type: 'string' }, { name: 'contact', type: 'object', fields: [{ name: 'email', type: 'string' }] }],
}
const resolve: Resolve = (ref) => (ref.id === PERSON.id && ref.version === 1 ? VERSION : null)
const refused = (issues: unknown[]) => ({ kind: 'refused', reason: 'invalid_value', issues })
const issue = (problem: string, ...path: string[]) => ({ problem, path })
const rejectionOf = (value: unknown) => {
  const met = acceptValue(PERSON, value, resolve)
  if (met.ok) throw new Error('accepted')
  return met.rejection
}
/** Keys a Value can hold that no Definition property could be named. */
const ODD_KEYS = ['', ' ', '   ', ' a', 'a ', `a${LF}b`, TAB, NBSP, ch(0x200b), 'x › y', '“quoted”', BS, '🙂', 'x'.repeat(100_000)]

describe('Expecting an unexpected property, whatever its name', () => {
  it('can expect exactly the boundary’s reason for any key a Value can hold, and “Expect these reasons” offers it as it is', () => {
    for (const key of ODD_KEYS) {
      const value = { firstName: 'Ada', contact: { email: 'e', [key]: true }, [key]: 1 }
      const expected = refused([issue('unexpected', 'contact', key), issue('unexpected', key)])
      expect(rejectionOf(value)).toEqual({ reason: 'invalid_value', issues: expected.issues })
      expect(offerFor(rejectionOf(value)), JSON.stringify(key.slice(0, 20))).toEqual({ kind: 'all', expectation: expected })
      expect(parseExpectation(expected)).toEqual({ ok: true, value: expected })
    }
  })

  it('keeps every other name in a place to Definitions’ naming rule, which the boundary’s own reasons always meet', () => {
    for (const bad of ['', ' ', ' a', 'a ', `a${NBSP}`, `${LF}a`, `a${ch(0x3000)}`, `${ch(0xfeff)}a`]) {
      expect(checkPropertyNames([bad]).length, JSON.stringify(bad)).toBeGreaterThan(0)
      for (const e of [refused([issue('missing', bad)]), refused([issue('wrong_type', 'contact', bad)]), refused([issue('unexpected', bad, 'x')])]) {
        expect(parseExpectation(e), JSON.stringify(e)).toEqual({ ok: false, problems: ['A place names its Definition’s properties, and theirs are never empty or with spaces around them.'] })
      }
    }
    // Whitespace inside a name, any character otherwise, and any length: a Definition's property may be named so.
    for (const good of ['first name', `a${TAB}b`, 'é', 'x'.repeat(5_000)]) {
      expect(checkPropertyNames([good]), good.slice(0, 20)).toEqual([])
      expect(parseExpectation(refused([issue('missing', good), issue('unexpected', good, '')])), good.slice(0, 20)).toMatchObject({ ok: true })
    }
  })

  it('refuses only names that can’t be stored at all, said as a Value’s are', () => {
    expect(parseExpectation(refused([issue('unexpected', `a${NUL}`)]))).toEqual({ ok: false, problems: ['A property name in a place: It contains a NUL character, which can’t be stored.'] })
    expect(parseExpectation(refused([issue('unexpected', LONE)]))).toEqual({ ok: false, problems: ['A property name in a place: It contains half of a character (an unpaired surrogate), which can’t be stored.'] })
  })

  it('bounds an expectation as a whole, and says so; one long name a Value can hold fits', () => {
    expect(parseExpectation(refused([issue('unexpected', 'k'.repeat(200 * 1024))]))).toMatchObject({ ok: true })
    const huge = refused(Array.from({ length: EXPECTED_ISSUES_MAX }, (_, i) => issue('unexpected', `k${i}${'x'.repeat(11_000)}`)))
    expect(parseExpectation(huge)).toEqual({ ok: false, problems: ['These reasons are larger than Orbit keeps for one expectation (512 KiB).'] })
  })

  it('says each name exactly: as itself when it reads as itself, otherwise quoted, with what doesn’t show spelled out', () => {
    for (const plain of ['firstName', 'first name', 'é', BS, 'a"b']) expect(nameWords(plain)).toBe(plain)
    expect(nameWords('')).toBe('“”')
    expect(nameWords(' ')).toBe('“ ”')
    expect(nameWords(' a')).toBe('“ a”')
    expect(nameWords(`a${LF}b`)).toBe(`“a${BS}nb”`)
    expect(nameWords(`a${TAB}${BS}`)).toBe(`“a${BS}t${BS}${BS}”`)
    expect(nameWords(NBSP)).toBe(`“${BS}u00A0”`)
    expect(nameWords(`a${ch(0x200b)}`)).toBe(`“a${BS}u200B”`)
    expect(nameWords(ch(0xe0001))).toBe(`“${BS}u{E0001}”`)
    expect(nameWords('x › y')).toBe('“x › y”')
    expect(nameWords('“quoted”')).toBe('““quoted””')
    expect(placeWords(['contact', ''])).toBe('contact › “”')
    expect(issueWords({ problem: 'unexpected', path: [' '] })).toBe('“ ” isn’t expected')
    expect(issueWords({ problem: 'missing', path: ['contact', 'email'] })).toBe('contact › email is missing')
  })

  it('lists the boundary’s reasons in one order, whatever the order of the Value’s keys', () => {
    const keys = ['zeta', '', 'Alpha', 'beta', ' ']
    const forward = Object.fromEntries([['firstName', 'Ada'], ['contact', { email: 'e', y: 1, x: 2 }], ...keys.map((k) => [k, 1])])
    const backward = Object.fromEntries([...[...keys].reverse().map((k) => [k, 1]), ['contact', { x: 2, email: 'e', y: 1 }], ['firstName', 'Ada']])
    expect(validate(VERSION, forward, resolve)).toEqual(validate(VERSION, backward, resolve))
    expect(validate(VERSION, forward, resolve).map((i) => i.path)).toEqual([['contact', 'x'], ['contact', 'y'], [''], [' '], ['Alpha'], ['beta'], ['zeta']])
  })

  it('never offers quietly fewer reasons than the boundary gives: more than a Test case expects are offered as the first that many, said', () => {
    const many = (order: 'up' | 'down') => {
      const keys = Array.from({ length: 60 }, (_, i) => `u${String(i).padStart(2, '0')}`)
      return Object.fromEntries((order === 'up' ? keys : keys.reverse()).map((k) => [k, 1]))
    }
    const offer = offerFor(rejectionOf(many('up')))
    expect(offer).toMatchObject({ kind: 'first', reasons: 62 })
    const issues = (offer as { expectation: Extract<Expectation, { reason: 'invalid_value' }> }).expectation.issues
    expect(issues).toHaveLength(EXPECTED_ISSUES_MAX)
    expect(issues.slice(0, 3)).toEqual([issue('missing', 'firstName'), issue('missing', 'contact'), issue('unexpected', 'u00')])
    expect(issues.at(-1)).toEqual(issue('unexpected', 'u47'))
    expect(offerFor(rejectionOf(many('down')))).toEqual(offer) // the same first 50, whatever the order
    expect(expectationFrom(rejectionOf(many('up')))).toMatchObject({ issues: { length: 62 } }) // nothing dropped on the way
    // Exactly as many as a Test case expects: all of them.
    const fifty = Object.fromEntries(Array.from({ length: 48 }, (_, i) => [`u${i}`, 1]))
    expect(offerFor(rejectionOf(fifty))).toMatchObject({ kind: 'all', expectation: { issues: { length: 50 } } })
    // Reasons that can't be kept as an expectation: nothing offered, and why.
    const huge = { reason: 'invalid_value' as const, issues: Array.from({ length: EXPECTED_ISSUES_MAX }, (_, i) => ({ problem: 'unexpected' as const, path: [`k${i}${'x'.repeat(11_000)}`] })) }
    expect(offerFor(huge)).toEqual({ kind: 'cannot', why: 'These reasons are larger than Orbit keeps for one expectation (512 KiB).' })
    expect(offerFor({ reason: 'not_found' })).toBeNull()
    expect(offerFor({ reason: 'too_large', limit: 'text' })).toEqual({ kind: 'all', expectation: { kind: 'refused', reason: 'too_large', limit: 'text' } })
  })
})

describe('Refused for its size, whatever the order of its properties', () => {
  // A Definition whose Values have more than EXAMPLE_PROPERTIES_MAX values: Big has 45 references to
  // Leaf, which has 45 text properties: 45 + 45 × 45 = 2070.
  const LEAF = { id: '20000000-0000-4000-8000-000000000001', version: 1 }
  const BIG = { id: '20000000-0000-4000-8000-000000000002', version: 1 }
  const names = (prefix: string) => Array.from({ length: 45 }, (_, i) => `${prefix}${String(i).padStart(2, '0')}`)
  const leaf: DefinitionVersion = { ...LEAF, name: 'Leaf', workspaceId: WS, fields: names('l').map((name): Field => ({ name, type: 'string' })) }
  const big: DefinitionVersion = { ...BIG, name: 'Big', workspaceId: WS, fields: names('r').map((name): Field => ({ name, type: 'reference', definition: LEAF })) }
  const both: Resolve = (ref) => [leaf, big].find((v) => v.id === ref.id && v.version === ref.version) ?? null
  /** A Value of Big that's too large both ways: one text too long, first or last of its properties, in either order. */
  const value = (long: 'first' | 'last', order: 'up' | 'down') => {
    const sorted = <T>(list: T[]) => (order === 'up' ? list : [...list].reverse())
    const longAt = long === 'first' ? ['r00', 'l00'] : ['r44', 'l44']
    return Object.fromEntries(sorted(names('r')).map((r) => [r, Object.fromEntries(sorted(names('l')).map((l) => [l, r === longAt[0] && l === longAt[1] ? 'x'.repeat(EXAMPLE_TEXT_MAX + 1) : 'x']))]))
  }

  it('is refused for having too many values, judged before any text, in every order', () => {
    for (const long of ['first', 'last'] as const) {
      for (const order of ['up', 'down'] as const) {
        const v = value(long, order)
        expect(acceptValue(BIG, v, both), `${long} ${order}`).toEqual({ ok: false, rejection: { reason: 'too_large', limit: 'properties' } })
        expect(exceededBound(v)).toBe('properties')
      }
    }
  })

  it('says text when only some text is too long, properties when only the count is, and nothing within both', () => {
    const flat = (n: number, text = 'x') => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, text]))
    expect(exceededBound({ a: 'x'.repeat(EXAMPLE_TEXT_MAX + 1) })).toBe('text')
    expect(exceededBound({ a: { b: 'x'.repeat(EXAMPLE_TEXT_MAX + 1) } })).toBe('text')
    expect(exceededBound({ a: `${'x'.repeat(EXAMPLE_TEXT_MAX - 1)}🙂` })).toBeNull() // characters, not UTF-16 units
    expect(exceededBound(flat(EXAMPLE_PROPERTIES_MAX))).toBeNull()
    expect(exceededBound(flat(EXAMPLE_PROPERTIES_MAX + 1))).toBe('properties')
    expect(exceededBound({ a: flat(EXAMPLE_PROPERTIES_MAX) })).toBe('properties') // every level counts, the object itself too
    expect(exceededBound({ ...flat(EXAMPLE_PROPERTIES_MAX + 1), z: 'x'.repeat(EXAMPLE_TEXT_MAX + 1) })).toBe('properties')
    expect(exceededBound({ z: 'x'.repeat(EXAMPLE_TEXT_MAX + 1), ...flat(EXAMPLE_PROPERTIES_MAX + 1) })).toBe('properties')
  })
})
