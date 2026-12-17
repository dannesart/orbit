// Test results (Mission 9.3.3): Orbit's one judgement of a Test case's expectation against what the
// boundary did (shared/features/testResults.ts), and what counts as "the same thing runs"
// (executableComposition). Pure: no database.
import { describe, expect, it } from 'vitest'
import { type FrozenStep, executableComposition, sameExecutable } from '../server/execution/run'
import type { Rejection } from '../shared/features/acceptance'
import type { Issue } from '../shared/features/definitions'
import type { Expectation } from '../shared/features/testCases'
import { OBSERVED_ISSUES_KEPT, type Seen, judge, runOutcome } from '../shared/features/testResults'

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
    expect(more.reasons).toEqual([{ problem: 'missing', path: ['firstName'], met: true }])
    // A different reason, the same problem elsewhere, or none at all: failed, saying which expected reason didn't occur.
    for (const seen of [invalid(unexpected('firstName')), invalid(missing('lastName')), invalid({ problem: 'missing', path: ['person', 'firstName'], expected: 'string' })]) {
      const j = judge(MISSING_NAME, seen)
      expect(j.verdict).toBe('failed')
      expect(j.reasons).toEqual([{ problem: 'missing', path: ['firstName'], met: false }])
    }
  })

  it('never passes an expected refusal on an unrelated outcome: accepted and run, refused for size, or stopped', () => {
    for (const seen of [ran('succeeded'), ran('failed'), refused({ reason: 'too_large', limit: 'text' })]) {
      const j = judge(MISSING_NAME, seen)
      expect(j.verdict).toBe('failed')
      expect(j.reasons).toEqual([{ problem: 'missing', path: ['firstName'], met: false }])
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
        expect(j.reasons).toBeNull()
      }
    }
    expect(judge(SUCCEEDS, mismatch).observed).toEqual({ kind: 'input_mismatch', expected: PERSON2, actual: PERSON })
    expect(judge(SUCCEEDS, refused({ reason: 'invalid_contract', definition: PERSON, issues: [] })).observed).toEqual({ kind: 'refused', reason: 'invalid_contract', definition: PERSON })
  })

  it('judges every one of the boundary’s reasons before keeping only the first few, and explains every expected reason', () => {
    const many = Array.from({ length: OBSERVED_ISSUES_KEPT + 50 }, (_, i) => unexpected(`extra${String(i).padStart(4, '0')}`))
    const late = missing('firstName') // beyond what's kept
    const expectation: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }, { problem: 'unexpected', path: ['extra0000'] }, { problem: 'missing', path: ['lastName'] }] }
    const j = judge(expectation, invalid(...many, late))
    expect(j.observed.kind === 'refused' && j.observed.reason === 'invalid_value' && j.observed.issues.length).toBe(OBSERVED_ISSUES_KEPT)
    expect(j.observed.kind === 'refused' && j.observed.reason === 'invalid_value' && j.observed.total).toBe(OBSERVED_ISSUES_KEPT + 51)
    expect(j.reasons).toEqual([
      { problem: 'missing', path: ['firstName'], met: true }, // judged on all of them, though not kept
      { problem: 'unexpected', path: ['extra0000'], met: true },
      { problem: 'missing', path: ['lastName'], met: false },
    ])
    expect(j.verdict).toBe('failed')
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
