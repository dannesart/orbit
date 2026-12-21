// Mission 10.1: what the Workflow tools show of an expectation (server/assistant/workflow-tools.ts). The tools
// themselves are exercised end to end, through a real MCP client, in test/assistant-integration.
import { describe, expect, it } from 'vitest'
import { shownExpectation } from '../server/assistant/workflow-tools'
import { EXPECTED_SHOWN_BYTES } from '../server/utils/testRuns'
import { utf8Bytes } from '../shared/features/exactJson'
import type { Expectation } from '../shared/features/testCases'

describe('An expectation, as assistants are shown it', () => {
  it('shows an expected refusal’s first reasons within the bound views use, always saying how many it has; anything else whole', () => {
    const many: Expectation = { kind: 'refused', reason: 'invalid_value', issues: Array.from({ length: 50 }, (_, i) => ({ problem: 'unexpected' as const, path: [`${'n'.repeat(300)}${i}`] })) }
    const shown = shownExpectation(many)
    if (shown.kind !== 'refused' || shown.reason !== 'invalid_value') throw new Error('shape')
    expect(shown.total).toBe(50)
    expect(shown.issues.length).toBeGreaterThan(0)
    expect(shown.issues.length).toBeLessThan(50)
    expect(shown.issues).toEqual(many.issues.slice(0, shown.issues.length)) // always the first ones
    expect(utf8Bytes(JSON.stringify(shown.issues))).toBeLessThanOrEqual(EXPECTED_SHOWN_BYTES)
    const few: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] }
    expect(shownExpectation(few)).toEqual({ ...few, total: 1 })
    expect(shownExpectation({ kind: 'succeeds' })).toEqual({ kind: 'succeeds' })
    expect(shownExpectation({ kind: 'refused', reason: 'too_large', limit: 'text' })).toEqual({ kind: 'refused', reason: 'too_large', limit: 'text' })
  })
})
