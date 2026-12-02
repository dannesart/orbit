// Each Transform version owns its operations (Mission #39A, Phase 1). There is no global function
// table: a version's checks (compatibility, the Designer's review, Apply, preview) and its run use
// exactly the table it declares, lookup never reaches anything an object inherits, and every table,
// function and parameter list is frozen. That v1, v2 and v3 behave exactly as before is shown by
// expression-differential.test.ts; this file states the guarantees themselves.
import { describe, expect, it } from 'vitest'
import { type Data, type DefinitionVersion, deepFreeze, refOf } from '../shared/features/definitions'
import { type MappingFeature, invoke, mappingCompatibility, orbitTransformV1, orbitTransformV2, orbitTransformV3, transformData } from '../shared/features/features'
import { type Expression, type FunctionTable, FUNCTIONS_V1, checkMapping, checkNestedMapping, evaluate, evaluatePresent, functionIn } from '../shared/features/mappings'
import { checkWith, readingOf } from '../app/dev/designer/reading'
import { previewOutput, previewSource } from '../app/dev/designer/preview'
import { WORKSPACE } from '../app/dev/features/experiment'

const VERSIONS: readonly MappingFeature[] = [orbitTransformV1, orbitTransformV2, orbitTransformV3]
const NAMES = deepFreeze<DefinitionVersion>({ id: 'names', version: 1, name: 'Names', workspaceId: WORKSPACE, fields: [{ name: 'first', type: 'string' }, { name: 'last', type: 'string' }] })
const LABEL = deepFreeze<DefinitionVersion>({ id: 'label', version: 1, name: 'Label', workspaceId: WORKSPACE, fields: [{ name: 'label', type: 'string' }] })
const ADA: Data = { first: ' Ada ', last: 'Lovelace' }
const prop = (name: string): Expression => ({ kind: 'property', name })
const call = (fn: string, ...args: Expression[]): Expression => ({ kind: 'call', fn, args })
const one = (source: Expression) => [{ name: 'label', source }]
/** Names every plain object inherits, and identifiers that only differ from a real one by case or spaces. */
const INHERITED = ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', '__defineGetter__', '__lookupSetter__']
const NEAR = ['Trim', 'TRIM', ' trim', 'trim ', 'Join', '', 'uppercase', 'firstCharacter']

describe('each Transform version declares exactly the operations it owns', () => {
  it('v1, v2 and v3 own trim and join, and nothing else', () => {
    for (const v of VERSIONS) {
      expect(v.functions, `v${v.version}`).toBe(FUNCTIONS_V1)
      expect(Object.keys(v.functions).sort(), `v${v.version}`).toEqual(['join', 'trim'])
    }
  })

  it('v3’s capability boundary is frozen: nested reads, built objects, whole-value copies and v1’s operations', () => {
    // What it runs is pinned by the differential corpus; what it declares, here.
    const { run: _run, ...declared } = orbitTransformV3
    expect(declared).toEqual({ id: 'orbit.transform', version: 3, provisional: true, contract: 'mapping', absence: 'omitted', sources: 'nested', functions: FUNCTIONS_V1, localObjects: 'supported', references: 'supported' })
    expect(Object.isFrozen(orbitTransformV3)).toBe(true)
  })
})

describe('tables, functions and parameter lists are frozen', () => {
  it('the table, each function and each parameter list can’t be changed', () => {
    const table = FUNCTIONS_V1 as unknown as Record<string, { params: string[]; returns: string }>
    expect(Object.isFrozen(table)).toBe(true)
    expect(() => { table.shout = { params: ['string'], returns: 'string' } }).toThrow(TypeError)
    expect(() => { delete table.trim }).toThrow(TypeError)
    for (const [fn, spec] of Object.entries(table)) {
      expect(Object.isFrozen(spec), fn).toBe(true)
      expect(Object.isFrozen(spec.params), fn).toBe(true)
      expect(() => { spec.returns = 'number' }, fn).toThrow(TypeError)
      expect(() => { spec.params.push('string') }, fn).toThrow(TypeError)
      expect(() => { spec.params[0] = 'number' }, fn).toThrow(TypeError)
    }
    expect(FUNCTIONS_V1.trim!.params).toEqual(['string'])
    expect(FUNCTIONS_V1.join!.params).toEqual(['string[]', 'string'])
  })

  it('a table has no prototype, so nothing inherited is in it', () => {
    expect(Object.getPrototypeOf(FUNCTIONS_V1)).toBeNull()
    for (const name of INHERITED) expect((FUNCTIONS_V1 as Record<string, unknown>)[name], name).toBeUndefined()
  })
})

describe('lookup finds only an own, exact identifier', () => {
  it('functionIn: own entries by exact string, nothing inherited, nothing near, nothing that isn’t a string', () => {
    expect(functionIn(FUNCTIONS_V1, 'trim')).toBe(FUNCTIONS_V1.trim)
    expect(functionIn(FUNCTIONS_V1, 'join')).toBe(FUNCTIONS_V1.join)
    for (const fn of [...INHERITED, ...NEAR]) expect(functionIn(FUNCTIONS_V1, fn), JSON.stringify(fn)).toBeNull()
    // Even a table with a prototype (made by hand) never yields what it inherits.
    const inherited = Object.freeze(Object.assign(Object.create({ shout: FUNCTIONS_V1.trim }), { trim: FUNCTIONS_V1.trim })) as FunctionTable
    expect(functionIn(inherited, 'shout')).toBeNull()
    for (const fn of [5, null, undefined, {}, ['trim'], Symbol.iterator]) expect(functionIn(FUNCTIONS_V1, fn)).toBeNull()
  })

  it('every version refuses an identifier it doesn’t own before running, and its run never calls one', () => {
    for (const v of VERSIONS) {
      for (const fn of [...INHERITED, ...NEAR]) {
        const properties = one(call(fn, prop('first')))
        expect(mappingCompatibility(v, { properties }, NAMES, LABEL).map((i) => i.problem), `v${v.version} ${fn}`).toEqual(['unknown_function'])
        // Forced past the check, the run still has nothing to call: it throws, and the boundary would report failed, never a value.
        expect(() => transformData(v, properties, ADA), `v${v.version} ${fn}`).toThrow()
      }
    }
  })

  it('evaluation calls only what the given table has, inherited names included', () => {
    for (const fn of [...INHERITED, ...NEAR]) {
      expect(() => evaluate(call(fn, prop('first')), ADA, FUNCTIONS_V1), fn).toThrow('this Transform version does not have')
      expect(() => evaluatePresent(call(fn, prop('first')), ADA, FUNCTIONS_V1), fn).toThrow('this Transform version does not have')
    }
  })
})

describe('every check, preview and run uses the version’s own table', () => {
  // A table with trim only: what it accepts and refuses shows whose table is asked.
  const TRIM_ONLY = Object.freeze(Object.assign(Object.create(null), { trim: FUNCTIONS_V1.trim })) as FunctionTable
  const joined = call('join', { kind: 'list', items: [prop('first'), prop('last')] } as unknown as Expression, { kind: 'literal', value: ' ' })

  it('the domain’s checks: exactly the table they’re given', () => {
    expect(checkMapping({ properties: one(joined) }, NAMES, LABEL, { functions: FUNCTIONS_V1 }).issues).toEqual([])
    expect(checkMapping({ properties: one(joined) }, NAMES, LABEL, { functions: TRIM_ONLY }).issues.map((i) => i.problem)).toEqual(['unknown_function'])
    expect(checkNestedMapping({ properties: one(joined) }, NAMES, LABEL, { functions: TRIM_ONLY }).issues.map((i) => i.problem)).toEqual(['unknown_function'])
  })

  it('compatibility, the Designer’s review and the preview follow the version they’re given, never a default', () => {
    const narrow: MappingFeature = Object.freeze({ ...orbitTransformV3, version: 99, functions: TRIM_ONLY })
    expect(mappingCompatibility(orbitTransformV3, { properties: one(joined) }, NAMES, LABEL)).toEqual([])
    expect(mappingCompatibility(narrow, { properties: one(joined) }, NAMES, LABEL).map((i) => i.problem)).toEqual(['unknown_function'])
    const reading = readingOf(narrow, () => null)
    expect(checkWith(reading, one(joined), NAMES).issues.map((i) => i.problem)).toEqual(['unknown_function'])
    expect(previewSource(joined, NAMES, { data: ADA }, readingOf(orbitTransformV3, () => null))).toEqual({ value: ' Ada  Lovelace' })
    expect(previewSource(joined, NAMES, { data: ADA }, reading)).toHaveProperty('problems')
    const output = previewOutput(one(joined), NAMES, LABEL, { data: ADA }, reading)
    expect(output.kind).toBe('illustration')
    expect(output.refused.length).toBe(1)
  })

  it('each version’s run agrees with its table: every operation it owns runs, through the boundary', () => {
    for (const v of VERSIONS) {
      const catalog = { definitions: [NAMES, LABEL], records: [], mappings: [
        { id: 'm-trim', version: 1, workspaceId: WORKSPACE, from: refOf(NAMES), to: refOf(LABEL), properties: one(call('trim', prop('first'))) },
        { id: 'm-join', version: 1, workspaceId: WORKSPACE, from: refOf(NAMES), to: refOf(LABEL), properties: one(joined) },
      ] }
      for (const [id, made] of [['m-trim', 'Ada'], ['m-join', ' Ada  Lovelace']] as const) {
        const result = invoke(catalog, { workspaceId: WORKSPACE, feature: v, input: { definition: refOf(NAMES), data: ADA }, mapping: { id, version: 1 } })
        expect(result.evidence.outcome, `v${v.version} ${id}`).toEqual({ kind: 'succeeded' })
        expect(result.output?.data).toEqual({ label: made })
        expect(result.evidence.feature).toEqual({ id: 'orbit.transform', version: v.version })
      }
    }
  })
})
