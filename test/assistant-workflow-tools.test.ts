// Mission 10.1: what the Workflow tools may send (server/assistant/workflow-bounds.ts): every answer within
// RESPONSE_BYTES whatever the counts, no Mapping constant's content, and always a way to read the rest. The
// tools themselves are exercised end to end, through a real MCP client, in test/assistant-integration.
import { describe, expect, it } from 'vitest'
import { type BoundedWorkflow, RESPONSE_BYTES, boundExecution, boundWorkflow, fitting, jsonBytes, shownExpectation, withoutConstants } from '../server/assistant/workflow-bounds'
import { EXPECTED_SHOWN_BYTES } from '../server/utils/testRuns'
import type { Expectation } from '../shared/features/testCases'

const SECRET = 'CONSTANT-never-shown'
const literal = (value: unknown) => ({ kind: 'literal', value })
const prop = (name: string) => ({ kind: 'property', name })
const call = (fn: string, ...args: unknown[]) => ({ kind: 'call', fn, args })

describe('A Mapping’s constants', () => {
  it('keep their place and type wherever they are in an expression, never their content', () => {
    const properties = [
      { name: 'greeting', source: call('join', { kind: 'list', items: [literal(SECRET), prop('firstName')] }, literal(' ')) },
      { name: 'score', source: literal(42) },
      { name: 'active', source: literal(true) },
      { name: 'contact', source: { kind: 'construct', presence: { when: 'always' }, properties: [{ name: 'note', source: literal(SECRET) }, { name: 'none', source: literal(null) }] } },
    ]
    const shown = withoutConstants(properties)
    expect(JSON.stringify(shown)).not.toContain(SECRET)
    expect(JSON.stringify(shown)).not.toMatch(/"value"/)
    const hidden = (valueType: string) => ({ kind: 'literal', valueType, exposed: false })
    expect(shown).toEqual([
      { name: 'greeting', source: call('join', { kind: 'list', items: [hidden('string'), prop('firstName')] }, hidden('string')) },
      { name: 'score', source: hidden('number') },
      { name: 'active', source: hidden('boolean') },
      { name: 'contact', source: { kind: 'construct', presence: { when: 'always' }, properties: [{ name: 'note', source: hidden('string') }, { name: 'none', source: hidden('null') }] } },
    ])
    expect(properties[1]!.source).toEqual(literal(42)) // what it was given is never changed
  })
})

describe('Every answer within its bound, in bytes', () => {
  it('fits as many items as the bytes allow, always at least one, so a cursor always moves on', () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ i, text: 'x'.repeat(2000) }))
    const n = fitting(items, { list: [] })
    expect(n).toBeGreaterThan(0)
    expect(n).toBeLessThan(50)
    expect(jsonBytes({ list: items.slice(0, n) })).toBeLessThanOrEqual(RESPONSE_BYTES)
    expect(jsonBytes({ list: items.slice(0, n + 1) })).toBeGreaterThan(RESPONSE_BYTES)
    expect(fitting([], { list: [] })).toBe(0)
    expect(fitting([{ huge: 'x'.repeat(RESPONSE_BYTES) }], {})).toBe(1) // never zero while there are items
  })

  it('shows a Workflow’s Mappings whole when they fit, and otherwise step by step, every property readable and every answer bounded', () => {
    const big = (n: number, tag: string, size = 200) => Array.from({ length: n }, (_, i) => ({ name: `${tag}${i}`, source: call('join', { kind: 'list', items: [prop(`${'p'.repeat(size)}${i}`)] }, { kind: 'literal', valueType: 'string', exposed: false }) }))
    const step = (id: string, properties: unknown[]) => ({ stepId: id, kind: 'feature', title: id, mapping: { applied: { mappingId: id, version: 1, propertyCount: properties.length, properties }, draft: null } })
    const small: BoundedWorkflow = { workflowId: 'w', journey: [{ stepId: 'in', kind: 'input' }, step('t1', big(3, 'a'))], notConnected: [], propertiesNotShown: [] }
    expect(boundWorkflow(small)).toEqual(small) // fits: exactly as read
    const full: BoundedWorkflow = { workflowId: 'w', journey: [{ stepId: 'in', kind: 'input' }, step('t1', big(150, 'a')), step('t2', big(200, 'b', 400)), step('t3', big(5, 'c'))], notConnected: [], propertiesNotShown: [] }
    expect(jsonBytes(full)).toBeGreaterThan(RESPONSE_BYTES)
    const overview = boundWorkflow(full)
    expect(jsonBytes(overview)).toBeLessThanOrEqual(RESPONSE_BYTES)
    expect(overview.propertiesNotShown.length).toBeGreaterThan(0)
    for (const s of overview.journey.filter((x) => x.mapping)) {
      const shown = s.mapping!.applied!.properties
      if (overview.propertiesNotShown.includes(s.stepId)) expect(shown).toBeNull()
      else expect(shown).toEqual(full.journey.find((x) => x.stepId === s.stepId)!.mapping!.applied!.properties)
    }
    // Each one left out, read in full, step by step, every answer within the bound.
    expect(overview.propertiesNotShown).toContain('t2') // too large for any one answer
    for (const id of overview.propertiesNotShown) {
      const read: unknown[] = []
      let from: number | null = 0
      let answers = 0
      while (from !== null) {
        const page = boundWorkflow(full, { stepId: id, from })
        expect(jsonBytes(page)).toBeLessThanOrEqual(RESPONSE_BYTES)
        const applied = page.journey.find((x) => x.stepId === id)!.mapping!.applied!
        expect(applied.propertiesFrom).toBe(from)
        read.push(...applied.properties!)
        for (const other of page.journey.filter((x) => x.mapping && x.stepId !== id)) expect(other.mapping!.applied!.properties).toBeNull()
        from = applied.propertiesNext ?? null
        answers++
      }
      expect(read).toEqual(full.journey.find((x) => x.stepId === id)!.mapping!.applied!.properties)
      // One that doesn't fit in any single answer is read across several; others may fit in one.
      if (jsonBytes(full.journey.find((x) => x.stepId === id)!.mapping!.applied!.properties) > RESPONSE_BYTES) expect(answers).toBeGreaterThan(1)
    }
  })

  it('shows an Execution as recorded when it fits, and otherwise each step’s first reasons, saying how many there are', () => {
    const issue = (i: number) => ({ problem: 'unexpected', path: [`${'k'.repeat(300)}${i}`] })
    const run = { executionId: 'e', run: [{ stepId: 's1', outcome: { kind: 'not_attempted', reason: 'invalid_input', issues: Array.from({ length: 400 }, (_, i) => issue(i)) } as Record<string, unknown> }, { stepId: 's2', outcome: { kind: 'succeeded' } as Record<string, unknown> }] }
    const small = { executionId: 'e', run: [{ stepId: 's1', outcome: { kind: 'not_attempted', reason: 'invalid_input', issues: [issue(1)] } as Record<string, unknown> }] }
    expect(boundExecution(small)).toEqual(small)
    const shown = boundExecution(run)
    expect(jsonBytes(shown)).toBeLessThanOrEqual(RESPONSE_BYTES)
    const outcome = shown.run[0]!.outcome as { issues: unknown[]; issuesShown: number; issuesTotal: number }
    expect(outcome.issuesTotal).toBe(400)
    expect(outcome.issuesShown).toBe(outcome.issues.length)
    expect(outcome.issues).toEqual((run.run[0]!.outcome.issues as unknown[]).slice(0, outcome.issuesShown)) // always the first ones
    expect(shown.run[1]!.outcome).toEqual({ kind: 'succeeded' })
  })
})

describe('An expectation, as assistants are shown it', () => {
  it('shows an expected refusal’s first reasons within the bound views use, always saying how many it has; anything else whole', () => {
    const many: Expectation = { kind: 'refused', reason: 'invalid_value', issues: Array.from({ length: 50 }, (_, i) => ({ problem: 'unexpected' as const, path: [`${'n'.repeat(300)}${i}`] })) }
    const shown = shownExpectation(many)
    if (shown.kind !== 'refused' || shown.reason !== 'invalid_value') throw new Error('shape')
    expect(shown.total).toBe(50)
    expect(shown.issues.length).toBeGreaterThan(0)
    expect(shown.issues.length).toBeLessThan(50)
    expect(shown.issues).toEqual(many.issues.slice(0, shown.issues.length)) // always the first ones
    expect(jsonBytes(shown.issues)).toBeLessThanOrEqual(EXPECTED_SHOWN_BYTES)
    const few: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] }
    expect(shownExpectation(few)).toEqual({ ...few, total: 1 })
    expect(shownExpectation({ kind: 'succeeds' })).toEqual({ kind: 'succeeds' })
    expect(shownExpectation({ kind: 'refused', reason: 'too_large', limit: 'text' })).toEqual({ kind: 'refused', reason: 'too_large', limit: 'text' })
  })
})
