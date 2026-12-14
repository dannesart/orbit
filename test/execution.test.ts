// Running a Workflow's frozen composition (server/execution): the boundary around every step, the
// evaluator, and Orbit.Console v1 and Orbit.Transform v1 as they run. Pure and in memory: nothing here
// touches storage (executions-persistence.test.ts records runs).
import { describe, expect, it } from 'vitest'
import { type DefinitionVersion, type Field, type Resolve, deepFreeze, refOf, sameDefinition } from '../shared/features/definitions'
import type { ExampleConfig } from '../shared/features/exampleData'
import { resolveFeature } from '../shared/features/featureCatalogue'
import { mappingImplementationFor } from '../shared/features/featureImplementations'
import type { MappingProperty } from '../shared/features/mappings'
import { build } from '../server/execution/evaluate'
import { executionFor, executionProblems } from '../server/execution/features'
import { TRANSFORM_V1_BEHAVIOUR } from '../server/execution/operations'
import { type AppliedMapping, type FrozenStep, presentPaths, runComposition } from '../server/execution/run'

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
  { id: id(10), kind: 'example', title: 'Example data', example: refOf(PERSON) },
  { id: id(11), kind: 'feature', title: 'Transform', feature: { id: 'orbit.transform', version: 1 }, mapping: APPLIED },
  { id: id(12), kind: 'feature', title: 'Console', feature: { id: 'orbit.console', version: 1 } },
]
const ADA: ExampleConfig = { definition: refOf(PERSON), values: { firstName: '  ada ', lastName: 'Lovelace', age: '36' } }
const run = (example: ExampleConfig | undefined, steps = STEPS, properties: readonly MappingProperty[] | null = PROPERTIES) =>
  runComposition(steps, { resolve, example, properties: (m) => (m.mappingId === APPLIED.mappingId && m.version === APPLIED.version ? properties : null) })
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

describe('A run, from Example data to its end', () => {
  it('runs Example data → Transform → Console, and succeeds only on evidence: each step’s output checked against its exact contract', () => {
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
    const r = run({ ...ADA, values: { ...ADA.values, nickname: 'Countess', home: { street: 'St James’s Square', city: 'London' } } })
    expect(r.shown[0]!.data).toMatchObject({ nickname: 'Countess', office: { street: 'St James’s Square', city: 'London' } })
    expect(r.steps[2]!.present).toContainEqual(['office', 'city'])
    expect(presentPaths({ a: {}, b: 'x' })).toEqual([['a'], ['b']])
  })

  it('tells refused from failed from never reached, and never makes anything up to keep going', () => {
    expect(outcomes(run(undefined))).toEqual(['not_attempted:not_configured', 'not_attempted:not_reached', 'not_attempted:not_reached'])
    const incomplete = run({ definition: refOf(PERSON), values: { firstName: 'Ada', age: 'thirty' } })
    expect(outcomes(incomplete)).toEqual(['not_attempted:invalid_input', 'not_attempted:not_reached', 'not_attempted:not_reached'])
    // It handed nothing on: the version it declares is never evidence of an output.
    expect(incomplete.steps[0]).not.toHaveProperty('output')
    expect(incomplete.steps[0]).not.toHaveProperty('present')
    expect(incomplete.steps[0]!.outcome).toMatchObject({ issues: expect.arrayContaining([{ problem: 'missing', path: ['lastName'], expected: 'string' }, { problem: 'wrong_type', path: ['age'], expected: 'number', actual: 'string' }]) })
    // A step without an applied Mapping has nothing to run: its draft never runs.
    const unapplied = run(ADA, [STEPS[0]!, { ...STEPS[1]!, mapping: null }, STEPS[2]!])
    expect(outcomes(unapplied)).toEqual(['succeeded', 'not_attempted:not_configured', 'not_attempted:not_reached'])
    expect(unapplied.outcome).toBe('failed')
    expect(unapplied.shown).toEqual([])
  })

  it('refuses what isn’t exactly what the Mapping reads: alike isn’t enough', () => {
    const r = run({ definition: refOf(PERSON_2), values: { firstName: 'Ada' } })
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
