// Differential evidence that giving each Transform version its own operations (Mission #39A) leaves
// v1, v2 and v3 exactly as they were. The golden file was recorded from the implementation before
// that change (87e0711, one global function table) and is compared, structurally, with what the
// current implementation does over:
//   - an expression corpus (every function-call shape the checks distinguish, known and unknown
//     identifiers, inherited object property names, malformed calls, nested reads, calls inside
//     constructions), each checked and previewed by each version, and run where that version accepts it;
//   - the playground's own Mappings (Simple, Candidate to Employee, Candidate contact), invoked
//     through the boundary with every Record, and previewed as the Designer previews them;
//   - the Apply corpus (corpus.ts): each draft assessed, applied, and what was applied run.
// Structure only (issue kinds and places, types, absence, values, outcomes, states, categories):
// never words, which are presentation and are tested where they're made. Regenerate only on purpose:
//   ORBIT_WRITE_GOLDEN=1 npx vitest run test/expression-differential.test.ts
import { describe, expect, it, vi } from 'vitest'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Data, type DefinitionVersion, type Field, deepFreeze, refOf } from '../shared/features/definitions'
import { type MappingFeature, invoke, mappingCompatibility, orbitTransformV1, orbitTransformV2, orbitTransformV3, orbitTransformV4, resolverIn, transformData } from '../shared/features/features'
import type { Expression, Mapping } from '../shared/features/mappings'
import { checkWith, readingOf } from '../app/dev/designer/reading'
import { previewOutput, previewSource } from '../app/dev/designer/preview'
import { allDefinitions, assessApply, findMapping } from '../app/dev/designer/config'
import { applyDraft } from '../app/dev/designer/view'
import { placeIn } from '../app/dev/definitions/designer'
import { A1, B1, DEFINITIONS, INITIAL_DATA, INITIAL_MAPPING, WORKSPACE } from '../app/dev/features/experiment'
import { CANDIDATE, CANDIDATE_AMARA, CANDIDATE_CONTACT_MAPPING, CANDIDATE_TO_EMPLOYEE, CANDIDATE_TOMASZ, EMPLOYEE } from '../app/dev/features/realistic'
import { corpus } from './corpus'

vi.setConfig({ testTimeout: 120_000 })

const GOLDEN = join(__dirname, 'fixtures', 'expression-differential.golden.json')
const VERSIONS: readonly MappingFeature[] = [orbitTransformV1, orbitTransformV2, orbitTransformV3]

const prop = (name: string): Expression => ({ kind: 'property', name })
const lit = (value: unknown) => ({ kind: 'literal', value }) as Expression
const call = (fn: unknown, ...args: unknown[]) => ({ kind: 'call', fn, args }) as unknown as Expression
const list = (...items: unknown[]) => ({ kind: 'list', items }) as unknown as Expression
const path = (...names: string[]): Expression => ({ kind: 'path', path: names })

/** A flat input with every scalar type and an optional value. */
const FLAT_IN = deepFreeze<DefinitionVersion>({ id: 'probe-flat', version: 1, name: 'Probe', workspaceId: WORKSPACE, fields: [
  { name: 'firstName', type: 'string' }, { name: 'lastName', type: 'string' }, { name: 'middleName', type: 'string', optional: true },
  { name: 'age', type: 'number' }, { name: 'active', type: 'boolean' },
] })
const out = (id: string, field: Field) => deepFreeze<DefinitionVersion>({ id, version: 1, name: id, workspaceId: WORKSPACE, fields: [field] })
const OUTPUTS = [
  out('probe-optional-text', { name: 'value', type: 'string', optional: true }),
  out('probe-required-text', { name: 'value', type: 'string' }),
  out('probe-optional-number', { name: 'value', type: 'number', optional: true }),
]
const resolve = resolverIn([...DEFINITIONS, FLAT_IN, ...OUTPUTS], WORKSPACE)

/** Identifiers that are no function of v1–v3, including names every plain object inherits. */
const NOT_FUNCTIONS = ['uppercase', 'lowercase', 'firstCharacter', 'upper', 'first', 'toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'TRIM', 'Join', ' trim', 'trim ', '']

const FLAT_EXPRESSIONS: Record<string, unknown> = {
  firstName: prop('firstName'), middleName: prop('middleName'), age: prop('age'), active: prop('active'), missing: prop('nope'),
  text: lit('x'), spaces: lit('  '), empty: lit(''), number: lit(3), yes: lit(true), nullLiteral: lit(null), objectLiteral: lit({}),
  trimFirst: call('trim', prop('firstName')), trimMiddle: call('trim', prop('middleName')), trimAge: call('trim', prop('age')), trimText: call('trim', lit('  a  ')),
  trimNone: call('trim'), trimTwo: call('trim', prop('firstName'), prop('lastName')), trimList: call('trim', list(prop('firstName'))),
  trimTwice: call('trim', call('trim', prop('firstName'))), trimJoin: call('trim', call('join', list(lit(' '), prop('firstName'), lit(' ')), lit(''))),
  fullName: call('join', list(call('trim', prop('firstName')), lit(' '), prop('lastName')), lit('')),
  joinEmpty: call('join', list(), lit('-')), joinSeparatorField: call('join', list(prop('firstName')), prop('lastName')),
  joinNumberItem: call('join', list(prop('firstName'), prop('age')), lit('')), joinNotList: call('join', prop('firstName'), lit('')),
  joinOneArg: call('join', list(prop('firstName'))), joinNumberSeparator: call('join', list(prop('firstName')), lit(1)),
  joinWithMiddle: call('join', list(call('trim', prop('firstName')), prop('middleName'), prop('lastName')), lit(' ')),
  joinNested: call('join', list(call('join', list(prop('firstName'), prop('lastName')), lit('.')), lit('x')), lit('')),
  bareList: list(prop('firstName')),
  ...Object.fromEntries(NOT_FUNCTIONS.map((fn) => [`fn:${JSON.stringify(fn)}`, call(fn, prop('firstName'))])),
  unknownInsideTrim: call('trim', call('uppercase', prop('firstName'))), unknownInsideJoin: call('join', list(call('firstCharacter', prop('firstName'))), lit('')),
  unknownNoArgs: call('lowercase'), fnNumber: call(5, prop('firstName')), fnNull: call(null), argsNotList: { kind: 'call', fn: 'trim', args: 'firstName' },
  noArgs: { kind: 'call', fn: 'trim' }, unknownKind: { kind: 'regex' }, nothing: null, aString: 'firstName',
  pathSource: path('contact', 'email'), construction: { kind: 'construct', presence: { when: 'always' }, properties: [] }, copyAll: { kind: 'copy', from: [] },
  trimConstruction: call('trim', { kind: 'construct', presence: { when: 'always' }, properties: [] }), joinCopy: call('join', list({ kind: 'copy', from: [] }), lit('')),
}

const NESTED_EXPRESSIONS: Record<string, unknown> = {
  first: prop('legalFirstName'), middle: prop('legalMiddleNames'),
  jobTitle: path('offer', 'offeredJobTitle'), trimJobTitle: call('trim', path('offer', 'offeredJobTitle')),
  mobile: path('contactDetails', 'mobilePhoneNumber'), method: path('contactDetails', 'preferredContactMethod'),
  joinNames: call('join', list(prop('legalFirstName'), lit(' '), prop('legalLastName')), lit('')),
  joinNested: call('join', list(prop('legalFirstName'), path('contactDetails', 'preferredContactMethod')), lit(' ')),
  trimDeep: call('trim', path('application', 'screening', 'screenedByRecruiterName')),
  trimNumberPath: call('trim', path('offer', 'offeredAnnualGrossSalaryAmount')),
  uppercasePath: call('uppercase', path('offer', 'offeredJobTitle')), firstCharacterName: call('firstCharacter', prop('legalFirstName')),
  joinUnknownPath: call('join', list(call('lowercase', path('contactDetails', 'mobilePhoneNumber'))), lit('')),
  protoPath: call('__proto__', path('offer', 'offeredJobTitle')), toStringPath: call('toString', path('offer', 'offeredJobTitle')),
}

const CONTEXTS = [
  { name: 'flat', input: FLAT_IN, records: [{ firstName: '  Ada ', lastName: 'Lovelace', age: 36, active: true }, { firstName: 'Ada', lastName: 'Lovelace', middleName: ' King ', age: 36, active: false }] as Data[], expressions: FLAT_EXPRESSIONS },
  { name: 'nested', input: CANDIDATE, records: [CANDIDATE_AMARA, CANDIDATE_TOMASZ], expressions: { ...FLAT_EXPRESSIONS, ...NESTED_EXPRESSIONS } },
]

/** A Candidate to Employee variant whose built objects read through functions (inside presence guarantees), known and not. */
const withPreferences = (id: string, source: unknown): Mapping => deepFreeze({
  ...CANDIDATE_TO_EMPLOYEE, id,
  properties: CANDIDATE_TO_EMPLOYEE.properties.map((p) => p.name !== 'workPreferences' || p.source.kind !== 'construct' ? p : {
    ...p, source: { ...p.source, properties: p.source.properties.map((q) => (q.name === 'preferredOfficeLocation' ? { ...q, source: source as Expression } : q)) },
  }),
})
const MAPPINGS: readonly { mapping: Mapping; input: DefinitionVersion; target: DefinitionVersion; records: readonly Data[] }[] = [
  { mapping: INITIAL_MAPPING, input: A1, target: B1, records: [INITIAL_DATA] },
  ...[CANDIDATE_TO_EMPLOYEE, withPreferences('prefs-trim', call('trim', path('workPreferences', 'preferredOfficeLocation'))), withPreferences('prefs-uppercase', call('uppercase', path('workPreferences', 'preferredOfficeLocation')))]
    .map((mapping) => ({ mapping, input: CANDIDATE, target: EMPLOYEE, records: [CANDIDATE_AMARA, CANDIDATE_TOMASZ] })),
  { mapping: CANDIDATE_CONTACT_MAPPING, input: CANDIDATE, target: DEFINITIONS.find((d) => d.id === 'candidate-contact')!, records: [CANDIDATE_AMARA, CANDIDATE_TOMASZ] },
]

const plain = (x: unknown) => JSON.parse(JSON.stringify(x ?? null))
const attempt = <T>(f: () => T): T | { threw: string } => {
  try { return f() } catch (e) { return { threw: e instanceof Error ? e.name : 'Error' } }
}
/** A preview's structure: its value, absence or object; how many problems, never their words. */
const shape = (p: ReturnType<typeof previewSource>) => ('problems' in p ? { problems: p.problems.length } : p)
/** A problem's facts, never its words. */
const facts = (p: { kind: string; category: string; at: unknown; index: unknown; issue?: unknown; reason?: unknown }) => ({ kind: p.kind, category: p.category, at: p.at, index: p.index, issue: p.issue, reason: p.reason })

/** What one version does with every corpus expression: its checks, the Designer's check, its run where it accepts, the preview. */
function observeExpressions(feature: MappingFeature, into: Record<string, unknown>, keyVersion = feature.version) {
  const reading = readingOf(feature, resolve)
  for (const ctx of CONTEXTS) {
    for (const [label, source] of Object.entries(ctx.expressions)) {
      const properties = [{ name: 'value', source: source as Expression }]
      const compatibility = OUTPUTS.map((o) => attempt(() => mappingCompatibility(feature, { properties }, ctx.input, o, resolve)))
      const accepted = Array.isArray(compatibility[0]) && compatibility[0].length === 0
      into[`v${keyVersion} ${ctx.name} ${label}`] = {
        compatibility,
        checked: attempt(() => checkWith(reading, properties, ctx.input)),
        runs: accepted ? ctx.records.map((data) => attempt(() => transformData(feature, properties, data))) : null,
        previews: ctx.records.map((data) => attempt(() => shape(previewSource(source as Expression, ctx.input, { data }, reading)))),
      }
    }
  }
}

/** What one version does with the playground's Mappings: invoked through the boundary, and previewed. */
function observeMappings(feature: MappingFeature, into: Record<string, unknown>, keyVersion = feature.version) {
  const catalog = { definitions: DEFINITIONS, records: [], mappings: MAPPINGS.map((m) => m.mapping) }
  const reading = readingOf(feature, resolverIn(DEFINITIONS, WORKSPACE))
  for (const { mapping, input, target, records } of MAPPINGS) {
    into[`v${keyVersion} ${mapping.id}`] = records.map((data) => {
      const result = invoke(catalog, { workspaceId: WORKSPACE, feature, input: { definition: refOf(input), data }, mapping: { id: mapping.id, version: mapping.version } })
      const preview = previewOutput(mapping.properties, input, target, { data }, reading)
      return {
        // The Feature that ran is in the evidence, not the outcome: outcomes compare across versions.
        outcome: result.evidence.outcome, output: result.output?.data,
        preview: { kind: preview.kind, refused: preview.refused.length, fits: preview.fits && preview.fits.issues.length, values: preview.values.map(shape) },
      }
    })
  }
}

function observe() {
  const expressions: Record<string, unknown> = {}
  const mappings: Record<string, unknown> = {}
  for (const feature of VERSIONS) {
    observeExpressions(feature, expressions)
    observeMappings(feature, mappings)
  }

  const apply: Record<string, unknown> = {}
  for (const c of corpus()) {
    const context = { feature: c.feature, workspaceId: c.workspaceId }
    const assessment = assessApply(c.config, c.draft, context)
    const next = applyDraft(c.config, c.draft, context)
    const runs = next && c.data.map((data) => {
      const config = next.config
      const catalog = placeIn({ definitions: allDefinitions(config), records: [], mappings: config.mappings }, c.workspaceId)
      return invoke(catalog, { workspaceId: c.workspaceId, feature: c.feature, input: { definition: refOf(findMapping(config, config.mapping)!.from), data }, mapping: config.mapping }).evidence.outcome
    })
    apply[c.name] = { state: assessment.state, problems: assessment.problems.map(facts), runs }
  }
  return plain({ expressions, mappings, apply })
}

describe('v1, v2 and v3 are exactly as they were before each version owned its operations', () => {
  const now = observe()
  if (process.env.ORBIT_WRITE_GOLDEN === '1' || !existsSync(GOLDEN)) {
    if (process.env.ORBIT_WRITE_GOLDEN !== '1') throw new Error(`No golden file at ${GOLDEN}: record it on purpose (ORBIT_WRITE_GOLDEN=1)`)
    writeFileSync(GOLDEN, `${JSON.stringify(now, null, 1)}\n`)
  }
  const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'))

  it('covers what it claims to: every version, both contexts, accepted and refused sources, every Apply state', () => {
    const keys = Object.keys(golden.expressions)
    expect(keys.length).toBeGreaterThan(300)
    for (const v of [1, 2, 3]) expect(keys.some((k) => k.startsWith(`v${v} nested`))).toBe(true)
    const outcomes = Object.values(golden.expressions as Record<string, { runs: unknown[] | null }>)
    expect(outcomes.filter((o) => o.runs).length).toBeGreaterThan(50)
    expect(outcomes.filter((o) => !o.runs).length).toBeGreaterThan(100)
    expect(new Set(Object.values(golden.apply as Record<string, { state: string }>).map((a) => a.state)).size).toBe(6)
  })

  it('v4 does exactly what v3 did with everything that doesn’t use its new operations', () => {
    const NEW = /"fn":"(firstCharacter|uppercase|lowercase)"/
    const expressions: Record<string, unknown> = {}
    observeExpressions(orbitTransformV4, expressions, 3)
    const sources = Object.fromEntries(CONTEXTS.flatMap((ctx) => Object.entries(ctx.expressions).map(([label, source]) => [`v3 ${ctx.name} ${label}`, JSON.stringify(source) ?? ''])))
    const same = Object.keys(expressions).filter((k) => !NEW.test(sources[k]!))
    expect(same.length).toBeGreaterThan(100)
    expect(same.filter((k) => JSON.stringify(plain(expressions[k])) !== JSON.stringify(golden.expressions[k]))).toEqual([])
    // And those that do use them: refused by v3 (as recorded), accepted or refused by v4 on their own merits.
    const changed = Object.keys(expressions).filter((k) => NEW.test(sources[k]!))
    expect(changed.length).toBeGreaterThan(5)
    for (const k of changed) expect(JSON.stringify(golden.expressions[k]), k).toContain('unknown_function')

    const mappings: Record<string, unknown> = {}
    observeMappings(orbitTransformV4, mappings, 3)
    for (const { mapping } of MAPPINGS) {
      const k = `v3 ${mapping.id}`
      if (NEW.test(JSON.stringify(mapping.properties))) expect(JSON.stringify(plain(mappings[k])), k).not.toBe(JSON.stringify(golden.mappings[k]))
      else expect(plain(mappings[k]), k).toEqual(golden.mappings[k])
    }
  })

  for (const part of ['expressions', 'mappings', 'apply'] as const) {
    it(`${part}: the same checks, previews, runs and outcomes`, () => {
      const differ = Object.keys({ ...golden[part], ...now[part] }).filter((k) => JSON.stringify(golden[part][k]) !== JSON.stringify(now[part][k]))
      expect(differ).toEqual([])
    })
  }
})
