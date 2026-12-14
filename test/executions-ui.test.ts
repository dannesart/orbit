// How a run is said (app/executions/words.ts), and what its pages never do: keep or fetch what a
// Console showed, or tell a Feature by its name rather than its contract.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ExecutionStep } from '../server/utils/executions'
import { durationWords, outcomeWords, stepState, stepStory } from '../app/executions/words'

const PERSON = { id: 'p', version: 1 }
const BADGE = { id: 'b', version: 1 }
const labels = { 'p@1': 'Person · v1', 'b@1': 'Badge · v1' }
const step = (s: Partial<ExecutionStep> & Pick<ExecutionStep, 'outcome'>): ExecutionStep => ({ id: 'x', kind: 'feature', title: 'Transform', feature: { id: 'orbit.transform', version: 1 }, ...s }) as ExecutionStep

describe('What happened at a step, in words', () => {
  it('tells done, didn’t run, failed and not reached apart', () => {
    expect(stepState(step({ outcome: { kind: 'succeeded' } }))).toBe('succeeded')
    expect(stepState(step({ outcome: { kind: 'not_attempted', reason: 'not_configured' } }))).toBe('refused')
    expect(stepState(step({ outcome: { kind: 'failed', reason: 'pass_through_broken' } }))).toBe('failed')
    expect(stepState(step({ outcome: { kind: 'not_attempted', reason: 'not_reached' } }))).toBe('not_reached')
  })

  it('says what each step did, and why one didn’t, with the exact versions', () => {
    expect(stepStory(step({ kind: 'example', title: 'Example data', feature: undefined, output: PERSON, outcome: { kind: 'succeeded' } }), labels).says).toBe('Started with Person · v1.')
    expect(stepStory(step({ output: BADGE, mapping: { mappingId: 'm', version: 2, input: PERSON, output: BADGE }, outcome: { kind: 'succeeded' } }), labels).says).toBe('Made Badge · v1, with Mapping v2.')
    expect(stepStory(step({ feature: { id: 'orbit.console', version: 1 }, outcome: { kind: 'succeeded' } }), labels).says).toMatch(/Showed what reached it/)
    expect(stepStory(step({ outcome: { kind: 'not_attempted', reason: 'not_configured' } }), labels).says).toMatch(/no Mapping applied.*A draft never runs/)
    expect(stepStory(step({ outcome: { kind: 'not_attempted', reason: 'contract_mismatch', expected: PERSON, actual: { id: 'p', version: 2 } } }), labels).says).toMatch(/received v2, and its Mapping reads Person · v1/)
    expect(stepStory(step({ kind: 'example', outcome: { kind: 'not_attempted', reason: 'invalid_input', issues: [{ problem: 'missing', path: ['lastName'], expected: 'string' }] } }), labels))
      .toEqual({ says: expect.stringMatching(/Example data isn’t complete/), details: ['lastName is missing, and it’s required.'] })
    expect(stepStory(step({ outcome: { kind: 'failed', reason: 'threw', error: 'TypeError' } }), labels).says).toMatch(/TypeError.*isn’t kept/)
  })

  it('says the run in a sentence, and how long it took', () => {
    expect(outcomeWords({ outcome: 'succeeded', stoppedAt: null, steps: { total: 3, succeeded: 3 } })).toBe('Succeeded: all 3 steps')
    expect(outcomeWords({ outcome: 'failed', stoppedAt: 'Transform', steps: { total: 3, succeeded: 1 } })).toBe('Stopped at Transform')
    expect(durationWords('2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.120Z')).toBe('Under a second')
    expect(durationWords('2026-12-14T00:00:00.000Z', '2026-12-14T00:00:02.400Z')).toBe('2 seconds')
  })
})

describe('The Executions pages', () => {
  const source = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8')
  it('never fetch or keep what a Console showed: it’s only ever the answer to running it, in this tab', () => {
    const page = source('app/pages/w/[id]/executions/[executionId].vue')
    expect(page).toContain('useState<{ stepId: string; data: Record<string, unknown> }[] | null>(`execution-shown:')
    expect(page).not.toMatch(/localStorage|sessionStorage/)
    expect(source('app/pages/w/[id]/executions/new.vue')).not.toMatch(/localStorage|sessionStorage/)
  })
  it('tell a pass-through step by its contract kind, never by which Feature it is', () => {
    for (const f of ['app/pages/w/[id]/executions/[executionId].vue', 'app/executions/words.ts']) expect(source(f)).not.toContain('\'orbit.console\'')
  })
})
