// Running a Workflow's frozen composition (server/execution): the boundary around every step, the
// evaluator, and Orbit.Console v1 and Orbit.Transform v1 as they run. Pure and in memory: nothing here
// touches storage (executions-persistence.test.ts records runs).
import { describe, expect, it } from 'vitest'
import { type DefinitionVersion, type Field, type Resolve, deepFreeze, refOf, sameDefinition } from '../shared/features/definitions'
import { resolveFeature } from '../shared/features/featureCatalogue'
import { mappingImplementationFor } from '../shared/features/featureImplementations'
import type { MappingProperty } from '../shared/features/mappings'
import { build } from '../server/execution/evaluate'
import { executionFor, executionProblems } from '../server/execution/features'
import { TRANSFORM_V1_BEHAVIOUR } from '../server/execution/operations'
import { type AppliedMapping, type FrozenStep, acceptValue, presentPaths, runComposition } from '../server/execution/run'

const W = '11111111-1111-4111-8111-111111111111'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const version = (n: number, v: number, name: string, fields: Field[]): DefinitionVersion => deepFreeze({ id: id(n), version: v, name, workspaceId: W, fields })

const ADDRESS = version(1, 1, 'Address', [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }])
const PERSON = version(2, 1, 'Person', [
  { name: 'firstName', type: 'string' },
  { name: 'lastName', type: 'string' },
  { name: 'nickname', type: 'string', optional: true },
  { name: 'age', type: 'number' },
  { name: 'home', type: 'reference', optional: true, definition: refOf(ADDRESS) },
])
const PERSON_2 = version(2, 2, 'Person', [{ name: 'firstName', type: 'string' }])
const BADGE = version(3, 1, 'Badge', [
  { name: 'initials', type: 'string' },
  { name: 'displayName', type: 'string' },
  { name: 'nickname', type: 'string', optional: true },
  { name: 'age', type: 'number' },
  { name: 'office', type: 'reference', optional: true, definition: refOf(ADDRESS) },
])
const ALL = [ADDRESS, PERSON, PERSON_2, BADGE]
const resolve: Resolve = (ref) => ALL.find((d) => sameDefinition(d, ref)) ?? null

const prop = (name: string) => ({ kind: 'property' as const, name })
const call = (fn: string, ...args: unknown[]) => ({ kind: 'call', fn, args }) as MappingProperty['source']
const lit = (value: string) => ({ kind: 'literal' as const, value })
const PROPERTIES: MappingProperty[] = [
  { name: 'initials', source: call('join', { kind: 'list', items: [call('firstCharacter', call('trim', prop('firstName'))), call('firstCharacter', prop('lastName'))] }, lit('')) },
  { name: 'displayName', source: call('join', { kind: 'list', items: [call('trim', prop('firstName')), call('uppercase', prop('lastName'))] }, lit(' ')) },
  { name: 'nickname', source: prop('nickname') },
  { name: 'age', source: prop('age') },
  { name: 'office', source: { kind: 'copy', from: ['home'] } },
]
const APPLIED: AppliedMapping = { mappingId: id(90), version: 3, input: refOf(PERSON), output: refOf(BADGE) }

const STEPS: FrozenStep[] = [
  { id: id(10), kind: 'input', title: 'Input', expects: refOf(PERSON), source: 'manual' },
  { id: id(11), kind: 'feature', title: 'Transform', feature: { id: 'orbit.transform', version: 1 }, mapping: APPLIED },
  { id: id(12), kind: 'feature', title: 'Console', feature: { id: 'orbit.console', version: 1 } },
]
const ADA = { firstName: '  ada ', lastName: 'Lovelace', age: 36 }
/** A run started with `value`, supplied as `definition` (accepted by the boundary first, as every run is). */
function run(value: unknown, steps = STEPS, properties: readonly MappingProperty[] | null = PROPERTIES, definition = refOf(PERSON)) {
  const accepted = acceptValue(definition, value, resolve)
  if (!accepted.ok) throw new Error(`refused: ${accepted.rejection.reason}`)
  return runComposition(steps, { resolve, start: accepted.value, properties: (m) => (m.mappingId === APPLIED.mappingId && m.version === APPLIED.version ? properties : null) })
}
const outcomes = (r: ReturnType<typeof run>) => r.steps.map((s) => (s.outcome.kind === 'succeeded' ? 'succeeded' : `${s.outcome.kind}:${s.outcome.reason}`))

describe('Orbit.Transform v1 and Orbit.Console v1 run, exactly as specified', () => {
  it('has exactly one server implementation for each version that says it runs, and none other', () => {
    expect(executionProblems()).toEqual([])
    expect(executionFor({ id: 'orbit.console', version: 1 })?.kind).toBe('pass-through')
    expect(executionFor({ id: 'orbit.transform', version: 1 })?.kind).toBe('mapping')
    expect(executionFor({ id: 'orbit.console', version: 2 })).toBeNull()
  })

  it('does exactly the operations its signatures name, and nothing inherited', () => {
    expect(Object.keys(TRANSFORM_V1_BEHAVIOUR)).toEqual(Object.keys(mappingImplementationFor({ id: 'orbit.transform', version: 1 })!.operations))
    expect(Object.getPrototypeOf(TRANSFORM_V1_BEHAVIOUR)).toBeNull()
    expect(() => build([{ name: 'x', source: call('toString', prop('a')) }], { a: 'b' }, TRANSFORM_V1_BEHAVIOUR)).toThrow(ReferenceError)
  })

  it('makes its specification’s own example, operation by operation', () => {
    const x = resolveFeature({ id: 'orbit.transform', version: 1 })!.version.examples[0]!
    const made = build(PROPERTIES.slice(0, 2), x.input.data as never, TRANSFORM_V1_BEHAVIOUR)
    expect(made).toEqual(x.output.data)
    // Order is meaning; text may grow; a combined character stays one.
    expect(build([{ name: 'a', source: call('uppercase', call('firstCharacter', lit('ßa'))) }, { name: 'b', source: call('firstCharacter', call('uppercase', lit('ßa'))) }, { name: 'c', source: call('firstCharacter', lit('Åx')) }], {}, TRANSFORM_V1_BEHAVIOUR))
      .toEqual({ a: 'SS', b: 'S', c: 'Å' })
  })
})

describe('A run, from its Input to its end', () => {
  it('runs Input → Transform → Console, and succeeds only on evidence: each step’s output checked against its exact contract', () => {
    const r = run(ADA)
    expect(r.outcome).toBe('succeeded')
    expect(outcomes(r)).toEqual(['succeeded', 'succeeded', 'succeeded'])
    expect(r.steps.map((s) => [s.input && s.input.version, s.output])).toEqual([[undefined, refOf(PERSON)], [1, refOf(BADGE)], [1, refOf(BADGE)]])
    // What the Console showed, for the person who ran it: exactly what reached it.
    expect(r.shown).toEqual([{ stepId: id(12), data: { initials: 'aL', displayName: 'ada LOVELACE', age: 36 } }])
    // Absence is never filled in: no nickname, no office.
    expect(r.steps[1]!.present).toEqual([['age'], ['displayName'], ['initials']])
  })

  it('keeps no values in its evidence: references, outcomes, kinds and paths only', () => {
    const evidence = JSON.stringify(run(ADA).steps)
    for (const value of ['ada', 'Lovelace', 'LOVELACE', 'aL', '36']) expect(evidence).not.toContain(value)
  })

  it('copies a whole value exactly, and leaves an absent optional object out rather than making it empty', () => {
    const r = run({ ...ADA, nickname: 'Countess', home: { street: 'St James’s Square', city: 'London' } })
    expect(r.shown[0]!.data).toMatchObject({ nickname: 'Countess', office: { street: 'St James’s Square', city: 'London' } })
    expect(r.steps[2]!.present).toContainEqual(['office', 'city'])
    expect(presentPaths({ a: {}, b: 'x' })).toEqual([['a'], ['b']])
  })

  it('tells refused from failed from never reached, and never makes anything up to keep going', () => {
    // A Value for another version than the Input expects never starts: nothing is handed on, and that's not evidence of an output.
    const other = run({ firstName: 'Ada' }, STEPS, PROPERTIES, refOf(PERSON_2))
    expect(outcomes(other)).toEqual(['not_attempted:contract_mismatch', 'not_attempted:not_reached', 'not_attempted:not_reached'])
    expect(other.steps[0]).not.toHaveProperty('output')
    expect(other.steps[0]).not.toHaveProperty('present')
    // A step without an applied Mapping has nothing to run: its draft never runs.
    const unapplied = run(ADA, [STEPS[0]!, { ...STEPS[1]!, mapping: null }, STEPS[2]!])
    expect(outcomes(unapplied)).toEqual(['succeeded', 'not_attempted:not_configured', 'not_attempted:not_reached'])
    expect(unapplied.outcome).toBe('failed')
    expect(unapplied.shown).toEqual([])
  })

  it('refuses what isn’t exactly what the Mapping reads: alike isn’t enough', () => {
    const r = run({ firstName: 'Ada' }, [{ ...STEPS[0]!, expects: refOf(PERSON_2) }, STEPS[1]!, STEPS[2]!], PROPERTIES, refOf(PERSON_2))
    expect(outcomes(r)).toEqual(['succeeded', 'not_attempted:contract_mismatch', 'not_attempted:not_reached'])
    expect(r.steps[1]!.outcome).toEqual({ kind: 'not_attempted', reason: 'contract_mismatch', expected: refOf(PERSON), actual: refOf(PERSON_2) })
  })

  it('refuses a Mapping the running version doesn’t accept, before running it', () => {
    const r = run(ADA, STEPS, [...PROPERTIES.slice(1), { name: 'initials', source: call('reverse', prop('firstName')) }])
    expect(outcomes(r)).toEqual(['succeeded', 'not_attempted:invalid_mapping', 'not_attempted:not_reached'])
    expect(r.steps[1]!.outcome).toMatchObject({ issues: [{ problem: 'unknown_function', fn: 'reverse' }] })
  })

  it('refuses a step whose Feature version doesn’t run in Orbit, and one whose Mapping version can’t be found', () => {
    expect(outcomes(run(ADA, [STEPS[0]!, { ...STEPS[2]!, feature: { id: 'orbit.console', version: 2 } }]))).toEqual(['succeeded', 'not_attempted:not_executable'])
    expect(outcomes(run(ADA, STEPS, null))).toEqual(['succeeded', 'not_attempted:not_found', 'not_attempted:not_reached'])
  })
})

describe('The boundary’s one way in for a supplied Value (acceptValue)', () => {
  it('accepts exactly what its version describes, frozen, and converts nothing', () => {
    const accepted = acceptValue(refOf(PERSON), { ...ADA, nickname: '' }, resolve)
    expect(accepted).toMatchObject({ ok: true, value: { definition: refOf(PERSON), data: { firstName: '  ada ', lastName: 'Lovelace', age: 36, nickname: '' } } })
    expect(accepted.ok && Object.isFrozen(accepted.value.data)).toBe(true)
  })

  it('refuses everything else with a structured reason: paths and kinds, never the Value', () => {
    const reasons = (definition: { id: string; version: number }, value: unknown) => {
      const r = acceptValue(definition, value, resolve)
      return r.ok ? 'accepted' : r.rejection
    }
    const wrong = reasons(refOf(PERSON), { firstName: 'Ada', age: '36', shoeSize: 9 })
    expect(wrong).toEqual({ reason: 'invalid_value', issues: expect.arrayContaining([
      { problem: 'missing', path: ['lastName'], expected: 'string' },
      { problem: 'wrong_type', path: ['age'], expected: 'number', actual: 'string' },
      { problem: 'unexpected', path: ['shoeSize'] },
    ]) })
    expect(JSON.stringify(wrong)).not.toContain('Ada')
    expect(reasons(refOf(PERSON), null)).toEqual({ reason: 'invalid_value', issues: [{ problem: 'not_an_object', path: [], actual: 'null' }] })
    expect(reasons(refOf(PERSON), [ADA])).toMatchObject({ reason: 'invalid_value' })
    // Not this workspace's, or no such version: never told apart.
    expect(reasons({ id: id(99), version: 1 }, ADA)).toEqual({ reason: 'not_found' })
    expect(reasons({ id: PERSON.id, version: 7 }, ADA)).toEqual({ reason: 'not_found' })
    // Larger than Orbit takes in one Value.
    expect(reasons(refOf(PERSON), { ...ADA, firstName: 'a'.repeat(10_001) })).toEqual({ reason: 'too_large', limit: 'text' })
    expect(reasons(refOf(PERSON), { ...ADA, firstName: 'a'.repeat(10_000) })).toBe('accepted')
  })

  it('refuses a version that can’t be used as a whole here', () => {
    const broken = version(5, 1, 'Broken', [{ name: 'at', type: 'reference', definition: { id: id(98), version: 1 } }])
    const r = acceptValue(refOf(broken), { at: {} }, (ref) => (sameDefinition(ref, broken) ? broken : resolve(ref)))
    expect(r).toMatchObject({ ok: false, rejection: { reason: 'invalid_contract', definition: refOf(broken) } })
  })
})

describe('What entered the Workflow, and what came out of it (for the person who ran it, never evidence)', () => {
  it('gives the accepted Value it started with, and what its last step handed on when every step succeeded', () => {
    const r = run(ADA)
    expect(r.values).toEqual({
      input: { definition: refOf(PERSON), data: ADA },
      output: { definition: refOf(BADGE), data: { initials: 'aL', displayName: 'ada LOVELACE', age: 36 } },
    })
    // Without a Console at the end, the output is still what the boundary saw handed on.
    expect(run(ADA, STEPS.slice(0, 2)).values.output).toEqual({ definition: refOf(BADGE), data: { initials: 'aL', displayName: 'ada LOVELACE', age: 36 } })
    expect(JSON.stringify(r.steps)).not.toContain('Lovelace')
  })

  it('never calls an earlier step’s Value the output of a run that stopped', () => {
    const unapplied = run(ADA, [STEPS[0]!, { ...STEPS[1]!, mapping: null }, STEPS[2]!])
    expect(unapplied.outcome).toBe('failed')
    expect(unapplied.values).toEqual({ input: { definition: refOf(PERSON), data: ADA }, output: null })
    const refused = run(ADA, STEPS, [...PROPERTIES.slice(1), { name: 'initials', source: call('reverse', prop('firstName')) }])
    expect(refused.values.output).toBeNull()
    const mismatch = run({ firstName: 'Ada' }, STEPS, PROPERTIES, refOf(PERSON_2))
    expect(mismatch.values).toEqual({ input: { definition: refOf(PERSON_2), data: { firstName: 'Ada' } }, output: null })
  })
})
