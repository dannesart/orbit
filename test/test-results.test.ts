// Test results (Mission 9.3.3): Orbit's one judgement of a Test case's expectation against what the
// boundary did (shared/features/testResults.ts), and what counts as "the same thing runs"
// (executableComposition). Pure: no database.
import { describe, expect, it, vi } from 'vitest'
import { type FrozenStep, executableComposition, sameExecutable } from '../server/execution/run'
import type { Rejection } from '../shared/features/acceptance'
import { type DefinitionVersion, type Field, type Issue, validate } from '../shared/features/definitions'
import { type Expectation, parseExpectation } from '../shared/features/testCases'
import { utf8Bytes } from '../shared/features/exactJson'
import { OBSERVED_ISSUES_BYTES, OBSERVED_ISSUES_KEPT, type Seen, judge, keptIssues, runOutcome } from '../shared/features/testResults'

const PERSON = { id: '6f1c2c4e-1111-4222-8333-944455556666', version: 1 }
const PERSON2 = { id: PERSON.id, version: 2 }
const SUCCEEDS: Expectation = { kind: 'succeeds' }
const MISSING_NAME: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] }
const TOO_MUCH_TEXT: Expectation = { kind: 'refused', reason: 'too_large', limit: 'text' }

const missing = (name: string): Issue => ({ problem: 'missing', path: [name], expected: 'string' })
const unexpected = (...path: string[]): Issue => ({ problem: 'unexpected', path })
const refused = (rejection: Rejection): Seen => ({ kind: 'refused', rejection })
const invalid = (...issues: Issue[]): Seen => refused({ reason: 'invalid_value', issues })
const ran = (outcome: 'succeeded' | 'failed'): Seen => ({ kind: 'executed', outcome })
const mismatch: Seen = { kind: 'input_mismatch', expected: PERSON2, actual: PERSON }

describe('A Test result compares an expectation with what the boundary did', () => {
  it('passes an expected success only when a genuine Execution succeeded', () => {
    expect(judge(SUCCEEDS, ran('succeeded')).verdict).toBe('passed')
    expect(judge(SUCCEEDS, ran('failed')).verdict).toBe('failed') // it stopped
    expect(judge(SUCCEEDS, invalid(missing('firstName'))).verdict).toBe('failed') // refused
    expect(judge(SUCCEEDS, refused({ reason: 'too_large', limit: 'properties' })).verdict).toBe('failed')
  })

  it('passes an expected refusal only when the Value is refused, and every expected reason is among the boundary’s', () => {
    expect(judge(MISSING_NAME, invalid(missing('firstName'))).verdict).toBe('passed')
    // Others may also be present: they never make it fail, and they're kept.
    const more = judge(MISSING_NAME, invalid(unexpected('nickname'), missing('firstName')))
    expect(more.verdict).toBe('passed')
    expect(more.observed).toEqual({ kind: 'refused', reason: 'invalid_value', issues: [unexpected('nickname'), missing('firstName')], total: 2 })
    expect(more.met).toEqual([true])
    // A different reason, the same problem elsewhere, or none at all: failed, saying which expected reason didn't occur.
    for (const seen of [invalid(unexpected('firstName')), invalid(missing('lastName')), invalid({ problem: 'missing', path: ['person', 'firstName'], expected: 'string' })]) {
      const j = judge(MISSING_NAME, seen)
      expect(j.verdict).toBe('failed')
      expect(j.met).toEqual([false])
    }
  })

  it('never passes an expected refusal on an unrelated outcome: accepted and run, refused for size, or stopped', () => {
    for (const seen of [ran('succeeded'), ran('failed'), refused({ reason: 'too_large', limit: 'text' })]) {
      const j = judge(MISSING_NAME, seen)
      expect(j.verdict).toBe('failed')
      expect(j.met).toEqual([false])
    }
    expect(judge(TOO_MUCH_TEXT, refused({ reason: 'too_large', limit: 'text' })).verdict).toBe('passed')
    expect(judge(TOO_MUCH_TEXT, refused({ reason: 'too_large', limit: 'properties' })).verdict).toBe('failed')
    expect(judge(TOO_MUCH_TEXT, invalid(missing('firstName'))).verdict).toBe('failed') // the boundary judges what it is before its size
    expect(judge(TOO_MUCH_TEXT, ran('succeeded')).verdict).toBe('failed')
  })

  it('says a Test case that was never judged couldn’t run: never passed, never failed', () => {
    for (const expectation of [SUCCEEDS, MISSING_NAME, TOO_MUCH_TEXT]) {
      for (const seen of [mismatch, refused({ reason: 'not_found' }), refused({ reason: 'invalid_contract', definition: PERSON, issues: [] })]) {
        const j = judge(expectation, seen)
        expect(j.verdict).toBe('not_run')
        expect(j.met).toBeNull()
      }
    }
    expect(judge(SUCCEEDS, mismatch).observed).toEqual({ kind: 'input_mismatch', expected: PERSON2, actual: PERSON })
    expect(judge(SUCCEEDS, refused({ reason: 'invalid_contract', definition: PERSON, issues: [] })).observed).toEqual({ kind: 'refused', reason: 'invalid_contract', definition: PERSON })
  })

  it('judges every one of the boundary’s reasons before keeping only the first few, and says for every expected reason whether it occurred', () => {
    const many = Array.from({ length: OBSERVED_ISSUES_KEPT + 50 }, (_, i) => unexpected(`e${i}`))
    const late = missing('firstName') // beyond what's kept
    const expectation: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }, { problem: 'unexpected', path: ['e0'] }, { problem: 'missing', path: ['lastName'] }] }
    const j = judge(expectation, invalid(...many, late))
    if (j.observed.kind !== 'refused' || j.observed.reason !== 'invalid_value') throw new Error('not refused')
    expect(j.observed.issues).toEqual(many.slice(0, OBSERVED_ISSUES_KEPT)) // short reasons: the count bounds them
    expect(j.observed.total).toBe(OBSERVED_ISSUES_KEPT + 51)
    expect(j.met).toEqual([true, true, false]) // judged on all of them, though the first isn't kept
    expect(j.verdict).toBe('failed')
  })

  it('bounds what it keeps in bytes too, always the first reasons: long places (unexpected names, deep nesting) never make evidence large', () => {
    const compact = (issues: readonly Issue[]) => utf8Bytes(JSON.stringify(issues))
    // An unexpected property whose name is 100,000 characters (a key of the Value), deep in nested objects.
    const deep = Array.from({ length: 16 }, (_, i) => `level${i}`)
    const longName = 'k'.repeat(100_000)
    const issues = [missing('firstName'), unexpected(...deep, 'short'), unexpected(...deep, longName), missing('lastName')]
    const kept = keptIssues(issues)
    expect(kept).toEqual(issues.slice(0, 2)) // the long one ends the list: never skipped over
    expect(compact(kept)).toBeLessThanOrEqual(OBSERVED_ISSUES_BYTES)
    expect(issues[1]!.path).toHaveLength(17)
    // Expected: the long place itself, and one after it. Both are judged on all the reasons, and both occurred.
    const expectation: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'unexpected', path: [...deep, longName] }, { problem: 'missing', path: ['lastName'] }] }
    const j = judge(expectation, invalid(...issues))
    expect(j.met).toEqual([true, true])
    expect(j.verdict).toBe('passed')
    expect(j.observed).toEqual({ kind: 'refused', reason: 'invalid_value', issues: issues.slice(0, 2), total: 4 })
    // A first reason larger than the bound on its own: none are kept, and how many there were is.
    const first = judge(expectation, invalid(unexpected(longName), missing('lastName')))
    expect(first.observed).toEqual({ kind: 'refused', reason: 'invalid_value', issues: [], total: 2 })
    expect(first.met).toEqual([false, true])
    // Many reasons, each long enough that the bytes bound them before the count does.
    const wide = Array.from({ length: 150 }, (_, i) => unexpected(`${'w'.repeat(100)}${i}`))
    const keptWide = keptIssues(wide)
    expect(keptWide.length).toBeLessThan(150)
    expect(keptWide).toEqual(wide.slice(0, keptWide.length))
    expect(compact(keptWide)).toBeLessThanOrEqual(OBSERVED_ISSUES_BYTES)
    expect(compact(wide.slice(0, keptWide.length + 1))).toBeGreaterThan(OBSERVED_ISSUES_BYTES)
  })

  it('judges many reasons that share one long parent place where they are: the right verdicts and flags, and no copy of any place', () => {
    // As the boundary gives them: validate() builds every reason's place on its parent's own names.
    // Fifteen nested objects, each named with 4,000 characters (a parent place of 60,000), holding
    // 2,000 unexpected properties and missing one: 2,001 reasons, every one under that parent.
    const names = Array.from({ length: 15 }, (_, i) => `${'n'.repeat(3_999)}${String.fromCharCode(97 + i)}`)
    const nest = (i: number): Field => ({ name: names[i]!, type: 'object', fields: i + 1 < names.length ? [nest(i + 1)] : [{ name: 'code', type: 'string' }] })
    const definition: DefinitionVersion = { ...PERSON, name: 'Deep', workspaceId: null, fields: [nest(0)] }
    const bottom = Object.fromEntries(Array.from({ length: 2_000 }, (_, i) => [`extra${i}`, 0]))
    const issues = validate(definition, names.reduceRight<Record<string, unknown>>((inner, name) => ({ [name]: inner }), bottom))
    expect(issues).toHaveLength(2_001)
    expect(issues[0]).toEqual({ problem: 'missing', path: [...names, 'code'], expected: 'string' })
    expect(issues.every((i) => i.path.length === 16 && i.path.slice(0, 15).every((n, k) => n === names[k]))).toBe(true)

    // Expectations a Test case can hold, read as from its revision: their places are their own strings,
    // equal to the boundary's by content only.
    const read = (expected: Array<{ problem: 'missing' | 'unexpected'; path: string[] }>): Expectation => {
      const parsed = parseExpectation(JSON.parse(JSON.stringify({ kind: 'refused', reason: 'invalid_value', issues: expected })))
      if (!parsed.ok) throw new Error(parsed.problems.join(' '))
      return parsed.value
    }
    const at = (...path: string[]) => ({ problem: 'unexpected' as const, path })
    const almost = [`${names[0]!.slice(0, -1)}z`, ...names.slice(1)] // another parent, by the last character of the name compared last
    const passes = read([at(...names, 'extra0'), at(...names, 'extra1999'), { problem: 'missing', path: [...names, 'code'] }])
    const fails = read([
      at(...names, 'extra1000'), // occurred
      at(...names, 'extra2000'), // no such property
      at(...almost, 'extra1000'),
      at(...names.slice(1), 'extra1000'), // one name shorter
      { problem: 'missing', path: [...names, 'extra1000'] }, // the same place, another problem
    ])

    // Judged on every reason, compared where they are: what's serialized is at most the evidence kept
    // and the one reason that ended it (here the first reason, alone larger than the bound), never a
    // copy per reason (2,001 places of 60,000 characters would be over 120 million, per judgement).
    const oneReason = JSON.stringify(issues[0]).length
    const stringify = vi.spyOn(JSON, 'stringify') // calls through
    const passed = judge(passes, invalid(...issues))
    const failed = judge(fails, invalid(...issues))
    const serialized = stringify.mock.results.reduce((n, r) => n + (typeof r.value === 'string' ? r.value.length : 0), 0)
    stringify.mockRestore()
    expect(serialized).toBeLessThanOrEqual(2 * (OBSERVED_ISSUES_BYTES + oneReason))
    expect(passed.met).toEqual([true, true, true])
    expect(passed.verdict).toBe('passed')
    expect(failed.met).toEqual([true, false, false, false, false])
    expect(failed.verdict).toBe('failed')
    expect(failed.observed).toEqual({ kind: 'refused', reason: 'invalid_value', issues: [], total: 2_001 })
  })

  it('keeps only the boundary’s kinds and places: never a Value', () => {
    const j = judge(MISSING_NAME, invalid({ problem: 'wrong_type', path: ['age'], expected: 'number', actual: 'string', value: 'secret' } as unknown as Issue))
    expect(JSON.stringify(j)).not.toContain('secret')
    expect(j.observed).toEqual({ kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'wrong_type', path: ['age'], expected: 'number', actual: 'string' }], total: 1 })
  })
})

describe('A run’s outcome', () => {
  it('passes only when it ran at least one Test case and every one passed; anything failed fails it; anything that couldn’t run leaves it incomplete', () => {
    expect(runOutcome(['passed'])).toBe('passed')
    expect(runOutcome(['passed', 'passed'])).toBe('passed')
    expect(runOutcome(['passed', 'failed', 'not_run'])).toBe('failed')
    expect(runOutcome(['passed', 'not_run'])).toBe('incomplete')
    expect(runOutcome([])).toBe('incomplete')
  })
})

describe('What runs, apart from how it’s drawn', () => {
  const input = (over: Partial<FrozenStep> = {}): FrozenStep => ({ id: 'a', kind: 'input', title: 'Input', expects: PERSON, source: 'test_case', ...over })
  const transform = (over: Partial<FrozenStep> = {}): FrozenStep => ({
    id: 'b', kind: 'feature', title: 'Transform', feature: { id: 'orbit.transform', version: 1 },
    mapping: { mappingId: '7f1c2c4e-1111-4222-8333-944455556666', version: 3, input: PERSON, output: PERSON2 }, ...over,
  })
  it('is the same whatever the steps are called, their ids, or how the Input is supplied', () => {
    expect(sameExecutable([input(), transform()], [input({ id: 'x', title: 'Start', source: 'manual' }), transform({ id: 'y', title: 'Badge' })])).toBe(true)
  })
  it('differs when any version that runs, or the order, differs', () => {
    expect(sameExecutable([input(), transform()], [input({ expects: PERSON2 }), transform()])).toBe(false)
    expect(sameExecutable([input(), transform()], [input(), transform({ mapping: { mappingId: '7f1c2c4e-1111-4222-8333-944455556666', version: 4, input: PERSON, output: PERSON2 } })])).toBe(false)
    expect(sameExecutable([input(), transform()], [input(), transform({ mapping: null })])).toBe(false)
    expect(sameExecutable([input(), transform()], [input(), transform({ feature: { id: 'orbit.transform', version: 2 } })])).toBe(false)
    expect(sameExecutable([input(), transform(), transform({ id: 'c' })], [input(), transform()])).toBe(false)
    expect(executableComposition([input()])).toEqual([{ kind: 'input', expects: PERSON }])
  })
})
