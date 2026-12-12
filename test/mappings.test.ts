// Mappings, as pure domain (shared/features/mappings.ts, featureImplementations.ts, mappingDrafts.ts): the
// expression model and its checks against exact contracts, ported from the approved experiment's nested
// checker (d166c65) and tested here in production's terms; Transform v1's operations held to its
// pinned specification; and a draft's shape and assessment, the one the server applies with.
import { describe, expect, it } from 'vitest'
import { type DefinitionRef, type DefinitionVersion, type Field, type Resolve, deepFreeze, refOf, sameDefinition } from '../shared/features/definitions'
import { resolveFeature } from '../shared/features/featureCatalogue'
import { FEATURE_IMPLEMENTATIONS, mappingImplementationFor } from '../shared/features/featureImplementations'
import { type MappingDraft, MAPPING_PROPERTIES_MAX, assessMappingDraft, mayApply, parseMappingDraft, sameMappingDraft } from '../shared/features/mappingDrafts'
import { type Expression, type MappingProperty, checkMapping, operationIn, sameMappingProperties } from '../shared/features/mappings'
import { describeMappingIssue, locationWords } from '../shared/features/mappingWords'

const W = '11111111-1111-4111-8111-111111111111'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const version = (n: number, v: number, name: string, fields: Field[]): DefinitionVersion => deepFreeze({ id: id(n), version: v, name, workspaceId: W, fields })

const ADDRESS = version(1, 1, 'Address', [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }, { name: 'zip', type: 'string', optional: true }])
const ADDRESS_2 = version(1, 2, 'Address', [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }])
const POSTAL = version(2, 1, 'Postal address', [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }, { name: 'zip', type: 'string', optional: true }])
const PERSON = version(3, 1, 'Person', [
  { name: 'firstName', type: 'string' },
  { name: 'lastName', type: 'string' },
  { name: 'nickname', type: 'string', optional: true },
  { name: 'age', type: 'number', optional: true },
  { name: 'active', type: 'boolean' },
  { name: 'a.b', type: 'string' },
  { name: 'home', type: 'reference', optional: true, definition: refOf(ADDRESS) },
  { name: 'work', type: 'reference', definition: refOf(ADDRESS) },
  { name: 'contact', type: 'object', fields: [{ name: 'email', type: 'string' }, { name: 'phone', type: 'string', optional: true }] },
  { name: 'extra', type: 'object', optional: true, fields: [{ name: 'note', type: 'string' }] },
])
const BADGE = version(4, 1, 'Badge', [
  { name: 'initials', type: 'string' },
  { name: 'displayName', type: 'string' },
  { name: 'nickname', type: 'string', optional: true },
  { name: 'age', type: 'number', optional: true },
  { name: 'active', type: 'boolean' },
  { name: 'office', type: 'reference', definition: refOf(ADDRESS) },
  { name: 'home', type: 'reference', optional: true, definition: refOf(ADDRESS) },
  { name: 'mail', type: 'object', optional: true, fields: [{ name: 'email', type: 'string' }, { name: 'phone', type: 'string', optional: true }] },
])
const ALL = [ADDRESS, ADDRESS_2, POSTAL, PERSON, BADGE]
const resolve: Resolve = (ref) => ALL.find((d) => sameDefinition(d, ref)) ?? null

const TRANSFORM = mappingImplementationFor({ id: 'orbit.transform', version: 1 })!
const operations = TRANSFORM.operations
const lit = (value: string | number | boolean): Expression => ({ kind: 'literal', value })
const prop = (name: string): Expression => ({ kind: 'property', name })
const path = (...names: string[]): Expression => ({ kind: 'path', path: names })
const call = (fn: string, ...args: (Expression | { kind: 'list'; items: Expression[] })[]): Expression => ({ kind: 'call', fn, args })
const list = (...items: Expression[]) => ({ kind: 'list' as const, items })
const P = (name: string, source: Expression): MappingProperty => ({ name, source })

/** A complete, valid Badge from a Person. */
const VALID: MappingProperty[] = [
  P('initials', call('join', list(call('firstCharacter', call('trim', prop('firstName'))), call('firstCharacter', prop('lastName'))), lit(''))),
  P('displayName', call('join', list(call('trim', prop('firstName')), call('uppercase', prop('lastName'))), lit(' '))),
  P('nickname', prop('nickname')),
  P('age', prop('age')),
  P('active', prop('active')),
  P('office', { kind: 'copy', from: ['work'] }),
  P('home', { kind: 'copy', from: ['home'] }),
  P('mail', { kind: 'construct', presence: { when: 'always' }, properties: [P('email', path('contact', 'email')), P('phone', path('contact', 'phone'))] }),
]
const check = (properties: readonly MappingProperty[], input = PERSON, output = BADGE) => checkMapping(properties, input, output, { operations, resolve })
const problems = (properties: readonly MappingProperty[], input = PERSON, output = BADGE) => check(properties, input, output).map((i) => i.problem)
const replace = (name: string, source: Expression) => VALID.map((p) => (p.name === name ? P(name, source) : p))

describe('A complete Mapping between exact contracts', () => {
  it('has no problems: operations, optional values left optional, a whole referenced value copied, an object built', () => {
    expect(check(VALID)).toEqual([])
  })
})

describe('Absence follows the contract', () => {
  it('refuses a required output fed by something that may be absent, naming every optional property on the way', () => {
    const issues = check(replace('initials', call('trim', prop('nickname'))))
    expect(issues).toEqual([{ problem: 'may_be_absent', optional: [['nickname']], at: { output: ['initials'], expression: [] } }])
    expect(describeMappingIssue(issues[0]!)).toBe('nickname may be missing, but this property is required.')
    expect(problems(replace('initials', path('home', 'street')))).toEqual(['may_be_absent']) // a parent is optional
    expect(check(replace('initials', path('extra', 'note')))[0]).toMatchObject({ optional: [['extra']] })
  })

  it('leaves an optional output optional when its source may be absent, through operations too', () => {
    expect(check(replace('nickname', call('uppercase', call('trim', prop('nickname')))))).toEqual([])
    expect(check(replace('nickname', path('home', 'zip')))).toEqual([])
  })

  it('keeps empty text, zero and false as values of their types; null is never a value', () => {
    expect(check(replace('displayName', lit('')))).toEqual([])
    expect(check(replace('age', lit(0)))).toEqual([])
    expect(check(replace('active', lit(false)))).toEqual([])
    expect(problems(replace('displayName', { kind: 'literal', value: null } as unknown as Expression))).toEqual(['invalid_literal'])
  })

  it('may build an object with nothing in it ({}): empty is not absent', () => {
    const mail = { kind: 'construct', presence: { when: 'always' }, properties: [P('email', lit(''))] } as Expression
    expect(check(replace('mail', mail))).toEqual([])
  })
})

describe('Nested reads: exact names, through local objects and references', () => {
  it('reads values inside a local object and a referenced Definition', () => {
    expect(check(replace('displayName', path('work', 'city')))).toEqual([])
    expect(check(replace('displayName', path('contact', 'email')))).toEqual([])
  })

  it('treats a dotted name as one name, never as a path, and matches names exactly, case included', () => {
    expect(check(replace('displayName', prop('a.b')))).toEqual([])
    expect(problems(replace('displayName', prop('FirstName')))).toEqual(['unknown_property'])
    expect(check(replace('displayName', path('work', 'City')))[0]).toMatchObject({ problem: 'unknown_path_property', step: 1, name: 'City' })
  })

  it('refuses malformed paths, and paths that end at an object or go past a value', () => {
    expect(problems(replace('displayName', path('work')))).toEqual(['malformed_path'])
    expect(problems(replace('displayName', path('work', 'street', 'x')))).toEqual(['path_through_value'])
    expect(problems(replace('displayName', prop('contact')))).toEqual(['object_property'])
    const nested = version(8, 1, 'Nested', [{ name: 'outer', type: 'object', fields: [{ name: 'inner', type: 'object', fields: [{ name: 'v', type: 'string' }] }] }])
    const out = version(9, 1, 'Out', [{ name: 'v', type: 'string' }])
    expect(checkMapping([P('v', path('outer', 'inner'))], nested, out, { operations, resolve }).map((i) => i.problem)).toEqual(['path_to_object'])
    expect(checkMapping([P('v', path('outer', 'inner', 'v'))], nested, out, { operations, resolve })).toEqual([])
  })

  it('refuses a path through a Definition that can’t be found here', () => {
    const issues = checkMapping(replace('displayName', path('work', 'street')), PERSON, BADGE, { operations, resolve: (ref) => (sameDefinition(ref, ADDRESS) ? null : resolve(ref)) })
    expect(issues.map((i) => i.problem)).toEqual(expect.arrayContaining(['unresolved_path']))
  })
})

describe('Presence: objects built only while a source object is present', () => {
  const homeCopy = (presence: unknown, street: Expression = path('home', 'street')) =>
    ({ kind: 'construct', presence, properties: [P('street', street), P('city', path('home', 'city'))] }) as Expression

  it('guarantees the source object inside its construction, never outside it', () => {
    expect(check(replace('home', homeCopy({ when: 'present', source: ['home'] })))).toEqual([])
    // Without the guarantee, the same reads may be absent where they're required.
    expect(problems(replace('home', homeCopy({ when: 'always' })))).toEqual(['may_be_absent', 'may_be_absent'])
  })

  it('never builds a required object on a condition that may not hold', () => {
    const issues = check(replace('office', homeCopy({ when: 'present', source: ['home'] })))
    expect(issues.map((i) => [i.problem, i.at.expression])).toEqual([['may_be_absent', ['presence']]])
  })

  it('asks for a source object to be chosen, and refuses one that is a value', () => {
    expect(check(replace('home', homeCopy({ when: 'present', source: [] })))[0]).toMatchObject({ problem: 'condition_not_chosen' })
    // A value isn't a source object, so it guarantees nothing: what's read inside may still be absent.
    expect(problems(replace('home', homeCopy({ when: 'present', source: ['firstName'] })))).toEqual(['condition_not_object', 'may_be_absent', 'may_be_absent'])
    expect(problems(replace('home', { kind: 'construct', presence: { when: 'sometimes' }, properties: [] } as unknown as Expression))).toEqual(['malformed_construction'])
  })
})

describe('Copying a whole value: exactly the same Definition and version, or not at all', () => {
  it('copies only a reference of exactly the target’s identity and version', () => {
    const otherVersion = version(5, 1, 'Holder', [{ name: 'office', type: 'reference', definition: refOf(ADDRESS_2) }])
    const issues = checkMapping([P('office', { kind: 'copy', from: ['work'] })], PERSON, otherVersion, { operations, resolve })
    expect(issues).toEqual([{ problem: 'copy_identity_mismatch', expected: refOf(ADDRESS_2), actual: refOf(ADDRESS), at: { output: ['office'], expression: [] } }])
    expect(describeMappingIssue(issues[0]!)).toMatch(/version 1 of this Definition, and this property needs version 2/)
    const alike = version(6, 1, 'Holder', [{ name: 'office', type: 'reference', definition: refOf(POSTAL) }])
    expect(checkMapping([P('office', { kind: 'copy', from: ['work'] })], PERSON, alike, { operations, resolve })[0]).toMatchObject({ problem: 'copy_identity_mismatch' }) // same structure, another Definition
  })

  it('never copies a local object or a value, and copies the whole input only into exactly its version', () => {
    expect(problems(replace('mail', { kind: 'copy', from: ['contact'] }))).toEqual(['copy_into_local_object'])
    expect(problems(replace('office', { kind: 'copy', from: ['contact'] }))).toEqual(['copy_from_local_object'])
    expect(problems(replace('office', { kind: 'copy', from: ['firstName'] }))).toEqual(['copy_from_value'])
    expect(problems(replace('displayName', { kind: 'copy', from: ['work'] }))).toEqual(['copy_into_value'])
    const echo = version(7, 1, 'Echo', [{ name: 'person', type: 'reference', definition: refOf(PERSON) }])
    expect(checkMapping([P('person', { kind: 'copy', from: [] })], PERSON, echo, { operations, resolve })).toEqual([])
  })

  it('may not fill a required property from an optional source', () => {
    expect(problems(replace('office', { kind: 'copy', from: ['home'] }))).toEqual(['may_be_absent'])
  })
})

describe('Completeness and types at every level', () => {
  it('needs every required property, refuses ones the object doesn’t have, and checks types', () => {
    const without = VALID.filter((p) => p.name !== 'displayName')
    expect(check(without)).toEqual([{ problem: 'missing_output_property', name: 'displayName', at: { output: ['displayName'], expression: [] } }])
    expect(problems([...VALID, P('extra', lit('x'))])).toEqual(['unknown_output_property'])
    expect(check(replace('active', prop('firstName')))[0]).toMatchObject({ problem: 'wrong_output_type', expected: 'boolean', actual: 'string' })
    expect(problems(replace('office', prop('firstName')))).toEqual(['value_into_object'])
    expect(problems(replace('displayName', { kind: 'construct', presence: { when: 'always' }, properties: [] }))).toEqual(['construct_into_value'])
    const nestedMissing = replace('mail', { kind: 'construct', presence: { when: 'always' }, properties: [] })
    expect(check(nestedMissing)).toEqual([{ problem: 'missing_output_property', name: 'email', at: { output: ['mail', 'email'], expression: [] } }])
  })

  it('names every property once, and each needs a name', () => {
    expect(problems([...VALID, P('initials', lit('again'))])).toEqual(['duplicate_name'])
    expect(problems([...VALID, P('', lit('x'))])).toEqual(['empty_name'])
  })
})

describe('Operations: only the five Transform v1 owns, with their types', () => {
  it('refuses any other operation, inherited names included', () => {
    for (const fn of ['reverse', 'toString', '__proto__', 'constructor', 'TRIM']) {
      expect(check(replace('displayName', call(fn, prop('firstName'))))[0], fn).toMatchObject({ problem: 'unknown_function', fn })
      expect(operationIn(operations, fn), fn).toBeNull()
    }
  })

  it('checks how many arguments and of which types, and what can go in a list', () => {
    expect(check(replace('displayName', call('trim', prop('firstName'), prop('lastName'))))[0]).toMatchObject({ problem: 'argument_count', expected: 1, actual: 2 })
    expect(check(replace('displayName', call('trim', prop('age'))))[0]).toMatchObject({ problem: 'argument_type', expected: 'string', actual: 'number', at: { expression: ['trim', 0] } })
    expect(check(replace('displayName', call('join', list(prop('firstName'), prop('active')), lit(''))))[0]).toMatchObject({ problem: 'list_item_type', at: { expression: ['join', 0, 1] } })
    expect(problems(replace('displayName', list(prop('firstName')) as unknown as Expression))).toEqual(['list_not_allowed'])
  })

  it('refuses anything the language doesn’t have: never guessed at, never run', () => {
    for (const source of ['firstName', { kind: 'javascript', code: 'x' }, { kind: 'call', fn: 'trim' }, null, 42] as unknown[]) {
      expect(problems(replace('displayName', source as Expression)), JSON.stringify(source)).toContain('unsupported_source')
    }
    expect(problems(replace('displayName', call('trim', { kind: 'construct', presence: { when: 'always' }, properties: [] })))).toEqual(['construction_in_expression'])
    expect(problems(replace('displayName', call('trim', { kind: 'copy', from: ['work'] })))).toEqual(['copy_in_expression'])
  })

  it('locates a problem in two parts: the output property, then the place in its source', () => {
    const [issue] = check(replace('mail', { kind: 'construct', presence: { when: 'always' }, properties: [P('email', call('trim', prop('age')))] }))
    expect(issue!.at).toEqual({ output: ['mail', 'email'], expression: ['trim', 0] })
    expect(locationWords(issue!.at)).toBe('mail › email › trim › 1')
  })
})

describe('Transform v1’s operations are its specification’s', () => {
  it('registers exactly the operations its pinned specification names, in order, with matching arity and result', () => {
    const spec = resolveFeature({ id: 'orbit.transform', version: 1 })!.version
    expect(Object.keys(operations)).toEqual(spec.operations.map((o) => o.name))
    for (const o of spec.operations) {
      const [params, result] = o.signature.split('→').map((s) => s.trim())
      expect(operations[o.name]!.params.length, o.name).toBe(params!.split(',').length)
      expect(result, o.name).toBe('text')
      expect(operations[o.name]!.returns, o.name).toBe('string')
    }
    expect(operations.join!.params).toEqual(['string[]', 'string'])
  })

  it('is registered only for a version configured by a Mapping, by its exact identity', () => {
    expect(FEATURE_IMPLEMENTATIONS.map((c) => `${c.feature.id}@${c.feature.version}`)).toEqual(['orbit.transform@1'])
    expect(mappingImplementationFor({ id: 'orbit.console', version: 1 })).toBeNull()
    for (const ref of [{ id: 'orbit.transform', version: 2 }, { id: 'orbit.transform', version: '1' }, { id: 'Orbit.Transform', version: 1 }]) {
      expect(mappingImplementationFor(ref), JSON.stringify(ref)).toBeNull()
    }
    expect(Object.getPrototypeOf(operations)).toBeNull()
    expect(Object.isFrozen(operations) && Object.isFrozen(operations.trim) && Object.isFrozen(operations.trim!.params)).toBe(true)
  })
})

describe('Comparing Mappings: order is presentation, everything else is meaning', () => {
  it('ignores the order of properties (at every depth), never the order inside a source', () => {
    expect(sameMappingProperties(VALID, [...VALID].reverse())).toBe(true)
    const swapped = replace('displayName', call('join', list(call('uppercase', prop('lastName')), call('trim', prop('firstName'))), lit(' ')))
    expect(sameMappingProperties(VALID, swapped)).toBe(false)
    const mailReordered = replace('mail', { kind: 'construct', presence: { when: 'always' }, properties: [P('phone', path('contact', 'phone')), P('email', path('contact', 'email'))] })
    expect(sameMappingProperties(VALID, mailReordered)).toBe(true)
    expect(sameMappingProperties(VALID, replace('nickname', path('home', 'zip')))).toBe(false)
  })
})

const ref = (d: DefinitionVersion): DefinitionRef => refOf(d)
const draft = (change: Partial<MappingDraft> = {}): MappingDraft => ({ input: ref(PERSON), output: ref(BADGE), properties: VALID, aside: [], ...change })
const NONE = { latest: null, applied: null }
const assess = (d: MappingDraft, existing: Parameters<typeof assessMappingDraft>[1]['existing'] = NONE, r: Resolve = resolve) => assessMappingDraft(d, { implementation: TRANSFORM, resolve: r, existing })

describe('A draft as sent', () => {
  it('keeps unfinished work, within bounds; refuses anything that isn’t a draft', () => {
    expect(parseMappingDraft({ input: null, output: null, properties: [], aside: [] })).toEqual({ ok: true, value: { input: null, output: null, properties: [], aside: [] } })
    expect(parseMappingDraft({ input: ref(PERSON), output: null, properties: [P('', { kind: 'nothing yet' } as unknown as Expression)] })).toMatchObject({ ok: true })
    for (const bad of [
      { input: { id: 'x', version: 1 }, output: null, properties: [] },
      { input: { ...ref(PERSON), name: 'Person' }, output: null, properties: [] },
      { input: { id: id(3), version: 0 }, output: null, properties: [] },
      { output: null, properties: [] },
      { input: null, output: null, properties: {} },
      { input: null, output: null, properties: [{ name: 'a', source: lit('x'), extra: 1 }] },
      { input: null, output: null, properties: Array.from({ length: MAPPING_PROPERTIES_MAX + 1 }, (_, i) => P(`p${i}`, lit('x'))) },
    ]) expect(parseMappingDraft(bad as never).ok, JSON.stringify(bad).slice(0, 80)).toBe(false)
    let deep: unknown = lit('x')
    for (let i = 0; i < 50; i++) deep = { kind: 'call', fn: 'trim', args: [deep] }
    expect(parseMappingDraft({ input: null, output: null, properties: [P('a', deep as Expression)] })).toMatchObject({ ok: false, problems: [expect.stringMatching(/nests at most/)] })
  })

  it('is the same draft whatever the order of its properties', () => {
    expect(sameMappingDraft(draft(), draft({ properties: [...VALID].reverse() }))).toBe(true)
    expect(sameMappingDraft(draft(), draft({ output: ref(ADDRESS) }))).toBe(false)
    expect(sameMappingDraft(draft(), draft({ aside: [P('x', lit('y'))] }))).toBe(false)
  })
})

describe('The assessment: whether a draft may be applied, and why not', () => {
  it('is incomplete while a contract isn’t chosen, and checks nothing against a stand-in', () => {
    const a = assess(draft({ input: null, output: null }))
    expect([a.state, a.plan, a.problems.map((p) => p.code)]).toEqual(['incomplete', null, ['input_not_chosen', 'output_not_chosen']])
    expect(mayApply(a)).toBe(false)
  })

  it('is unresolved when a contract, or a Definition it reaches, can’t be found here', () => {
    expect(assess(draft({ output: { id: id(99), version: 1 } })).state).toBe('unresolved')
    const missingAddress: Resolve = (r) => (sameDefinition(r, ADDRESS) ? null : resolve(r))
    const a = assess(draft(), NONE, missingAddress)
    expect(a.state).toBe('unresolved')
    expect(a.problems.map((p) => p.code)).toEqual(expect.arrayContaining(['unresolved_reference']))
  })

  it('is invalid for wrong sources, incomplete for unfinished ones; properties set aside are never assessed', () => {
    expect(assess(draft({ properties: replace('active', prop('firstName')) })).state).toBe('invalid')
    expect(assess(draft({ properties: VALID.filter((p) => p.name !== 'initials') })).state).toBe('incomplete')
    expect(assess(draft({ aside: [P('initials', call('nonsense'))] })).state).toBe('applicable')
  })

  it('plans the Mapping for exactly the draft’s contracts: v1 when new; no new version for the same properties; the next for different ones', () => {
    expect(assess(draft()).plan).toEqual({ input: ref(PERSON), output: ref(BADGE), mappingExists: false, version: 1, createsVersion: true, changesApplied: true })
    const latest = { version: 3, properties: [...VALID].reverse(), feature: TRANSFORM.feature }
    const applied = { input: ref(PERSON), output: ref(BADGE), version: 3 }
    const same = assess(draft(), { latest, applied })
    expect([same.state, same.plan?.createsVersion, same.plan?.changesApplied]).toEqual(['unchanged', false, false])
    // Back to a pair applied before: its latest version, applied again, no new version.
    const back = assess(draft(), { latest, applied: { input: ref(PERSON), output: ref(ADDRESS), version: 1 } })
    expect([back.state, back.plan?.version, back.plan?.createsVersion, back.plan?.changesApplied]).toEqual(['applicable', 3, false, true])
    const changed = assess(draft({ properties: replace('nickname', path('home', 'zip')) }), { latest, applied })
    expect([changed.state, changed.plan?.version, changed.plan?.createsVersion]).toEqual(['applicable', 4, true])
    // Assessed for another Feature version: never the same version.
    const otherFeature = assess(draft(), { latest: { ...latest, feature: { id: 'orbit.transform', version: 2 } }, applied })
    expect([otherFeature.plan?.version, otherFeature.plan?.createsVersion]).toEqual([4, true])
  })
})
