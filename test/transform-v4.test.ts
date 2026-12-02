// Orbit.Transform v4 (provisional): text operations in the typed call tree (Mission #39A, Phases 2
// and 3). firstCharacter, uppercase and lowercase beside v1's trim and join, composed freely; older
// versions refuse them before running and say which version does have them. Absence, presence
// guarantees, connections, preview parity and immutability work exactly as for every other call.
import { describe, expect, it } from 'vitest'
import { type Data, type DefinitionVersion, deepFreeze, refOf, validate } from '../shared/features/definitions'
import {
  type MappingFeature, TRANSFORM_VERSIONS, invoke, mappingCompatibility, orbitTransformV1, orbitTransformV2, orbitTransformV3, orbitTransformV4,
  resolverIn, transformData, transformVersionsWith,
} from '../shared/features/features'
import {
  type Expression, type Mapping, type MappingProperty, FUNCTIONS_V1, FUNCTIONS_V4, evaluate, evaluatePresent, functionIn, reviseMapping, sameMappingProperties,
} from '../shared/features/mappings'
import { categoryOf } from '../app/dev/designer/problems'
import { previewOutput, previewSource } from '../app/dev/designer/preview'
import { readingOf } from '../app/dev/designer/reading'
import { readsOf } from '../app/dev/designer/studio'
import { DEFINITIONS, WORKSPACE, describeMappingIssue, outcomeIssues } from '../app/dev/features/experiment'
import { CANDIDATE, CANDIDATE_AMARA, CANDIDATE_TO_EMPLOYEE, CANDIDATE_TOMASZ, EMPLOYEE } from '../app/dev/features/realistic'

// --- Building blocks ---

const prop = (name: string): Expression => ({ kind: 'property', name })
const path = (...names: string[]): Expression => ({ kind: 'path', path: names })
const lit = (value: string | number | boolean): Expression => ({ kind: 'literal', value })
const call = (fn: string, ...args: unknown[]) => ({ kind: 'call', fn, args }) as unknown as Expression
const list = (...items: Expression[]) => ({ kind: 'list', items }) as unknown as Expression
const trim = (e: Expression) => call('trim', e)
const join = (items: Expression[], separator = '') => call('join', list(...items), lit(separator))
const first = (e: Expression) => call('firstCharacter', e)
const upper = (e: Expression) => call('uppercase', e)
const lower = (e: Expression) => call('lowercase', e)
/** What v4 makes of a source for some data (evaluation only: what a sound Mapping's run does). */
const v4 = (source: Expression, data: Data = {}) => evaluate(source, data, FUNCTIONS_V4)
const text = (value: string) => v4(lit(value))
const ops = { first: (t: string) => v4(first(lit(t))), upper: (t: string) => v4(upper(lit(t))), lower: (t: string) => v4(lower(lit(t))) }
/** Text from code points: combining marks and lone surrogates are written by number, never as invisible characters. */
const u = (...cps: number[]) => String.fromCodePoint(...cps)
const codePoints = (s: unknown) => [...String(s)].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`)

/** The two examples the operations exist for. */
const INITIALS = join([upper(first(trim(prop('legalFirstName')))), upper(first(trim(prop('legalLastName'))))])
const USERNAME = lower(join([trim(prop('legalFirstName')), trim(prop('legalLastName'))], '.'))

/** Where they go: an account made from a Candidate. */
const ACCOUNT = deepFreeze<DefinitionVersion>({ id: 'account', version: 1, name: 'Account', workspaceId: WORKSPACE, fields: [
  { name: 'initials', type: 'string' }, { name: 'username', type: 'string' },
  { name: 'middleInitials', type: 'string', optional: true }, { name: 'managerInitial', type: 'string', optional: true },
] })
const ACCOUNT_MAPPING: Mapping = deepFreeze({
  id: 'candidate-to-account', version: 1, workspaceId: WORKSPACE, from: refOf(CANDIDATE), to: refOf(ACCOUNT),
  properties: [
    { name: 'initials', source: INITIALS },
    { name: 'username', source: USERNAME },
    // Optional inputs: legalMiddleNames, and offer (an optional object) for the manager.
    { name: 'middleInitials', source: upper(first(prop('legalMiddleNames'))) },
    { name: 'managerInitial', source: first(path('offer', 'hiringManagerFullName')) },
  ],
})
const DEFS = [...DEFINITIONS, ACCOUNT]
const resolve = resolverIn(DEFS, WORKSPACE)
const catalog = { definitions: DEFS, records: [], mappings: [ACCOUNT_MAPPING] }
const run = (feature: MappingFeature, data: Data, mapping: Mapping = ACCOUNT_MAPPING, cat: typeof catalog = catalog) =>
  invoke(cat, { workspaceId: WORKSPACE, feature, input: { definition: refOf(CANDIDATE), data }, mapping: { id: mapping.id, version: mapping.version } })
const problems = (feature: MappingFeature, properties: readonly MappingProperty[], output: DefinitionVersion = ACCOUNT) =>
  mappingCompatibility(feature, { properties }, CANDIDATE, output, resolve)

describe('Transform v4 owns v3’s operations and three text operations, nothing else', () => {
  it('declares exactly what v3 declares, but its own table', () => {
    const { run: _a, functions: f3, ...v3 } = orbitTransformV3
    const { run: _b, functions: f4, ...v4d } = orbitTransformV4
    expect({ ...v4d, version: 3 }).toEqual(v3)
    expect(orbitTransformV4.provisional).toBe(true)
    expect(Object.keys(f4).sort()).toEqual(['firstCharacter', 'join', 'lowercase', 'trim', 'uppercase'])
    // v3's operations are the very same specifications in v4: what v3 makes with them, v4 makes.
    for (const fn of Object.keys(f3)) expect(f4[fn]).toBe(f3[fn])
  })

  it('every new operation takes text and gives text; tables and parameters are frozen', () => {
    for (const fn of ['firstCharacter', 'uppercase', 'lowercase']) {
      expect(FUNCTIONS_V4[fn], fn).toMatchObject({ params: ['string'], returns: 'string' })
      expect(Object.isFrozen(FUNCTIONS_V4[fn]) && Object.isFrozen(FUNCTIONS_V4[fn]!.params), fn).toBe(true)
    }
    expect(Object.isFrozen(FUNCTIONS_V4) && Object.getPrototypeOf(FUNCTIONS_V4) === null && Object.isFrozen(orbitTransformV4)).toBe(true)
  })

  it('which versions own an operation: exact identifiers, own entries only', () => {
    expect(transformVersionsWith('uppercase').map((v) => v.version)).toEqual([4])
    expect(transformVersionsWith('trim').map((v) => v.version)).toEqual([1, 2, 3, 4])
    for (const fn of ['toString', '__proto__', 'constructor', 'Uppercase', 'upper', '', 5]) expect(transformVersionsWith(fn), String(fn)).toEqual([])
    expect(TRANSFORM_VERSIONS.map((v) => v.version)).toEqual([1, 2, 3, 4])
  })
})

describe('initials and usernames, derived from the incoming names', () => {
  it('runs through the boundary with v4: “AO” and “amara.okafor-lindqvist”; optional parts as the data has them', () => {
    const amara = run(orbitTransformV4, CANDIDATE_AMARA)
    expect(amara.evidence.outcome).toEqual({ kind: 'succeeded' })
    expect(amara.evidence.feature).toEqual({ id: 'orbit.transform', version: 4 })
    expect(amara.output!.data).toEqual({ initials: 'AO', username: 'amara.okafor-lindqvist', middleInitials: 'N', managerInitial: 'I' })
    // Tomasz has no middle names and no offer: those optional properties are left out, nothing is invented.
    const tomasz = run(orbitTransformV4, CANDIDATE_TOMASZ)
    expect(tomasz.output!.data).toEqual({ initials: 'TW', username: 'tomasz.wiśniewski' })
  })

  it('is dynamic: other names make other initials, never a stored literal', () => {
    for (const [firstName, lastName, initials, username] of [
      ['Ada', 'Lovelace', 'AL', 'ada.lovelace'], [' grace ', 'hopper', 'GH', 'grace.hopper'], ['Øyvind', 'Ødegård', 'ØØ', 'øyvind.ødegård'],
      ['Ægir', 'Þórsson', 'ÆÞ', 'ægir.þórsson'], ['ßigrid', 'Straße', 'SSS', 'ßigrid.straße'], ['Zoë', 'Ångström', 'ZÅ', 'zoë.ångström'],
    ]) {
      const data = { legalFirstName: firstName, legalLastName: lastName }
      expect(v4(INITIALS, data), firstName).toBe(initials)
      expect(v4(USERNAME, data), firstName).toBe(username)
    }
  })

  it('older versions refuse the very same Mapping before running, and say which version has the operations', () => {
    for (const feature of [orbitTransformV1, orbitTransformV2, orbitTransformV3]) {
      const result = run(feature, CANDIDATE_AMARA)
      expect(result.output, `v${feature.version}`).toBeUndefined()
      if (feature.version < 3) {
        // v1 and v2 don't even take a composed Candidate: refused before the Mapping is looked at.
        expect(result.evidence.outcome).toMatchObject({ kind: 'not_attempted', reason: 'unsupported_contract' })
        continue
      }
      expect(result.evidence.outcome).toMatchObject({ kind: 'not_attempted', reason: 'invalid_mapping' })
      const issues = (result.evidence.outcome as { issues: { problem: string; fn?: string }[] }).issues
      expect(new Set(issues.map((i) => `${i.problem} ${i.fn}`))).toEqual(new Set(['unknown_function firstCharacter', 'unknown_function uppercase', 'unknown_function lowercase']))
      expect(outcomeIssues(result.evidence.outcome, result.evidence.feature)).toContain('initials › join › argument 1 › item 1: Transform v3 doesn’t support the function “uppercase”. Transform v4 (provisional) has it.')
    }
  })
})

describe('composition: any order the types allow, on parts and on results', () => {
  it('repeated and nested operations', () => {
    expect(v4(upper(upper(lit('ada'))))).toBe('ADA')
    expect(v4(first(first(lit('Ada'))))).toBe('A')
    expect(v4(trim(trim(lit('  a  '))))).toBe('a')
    expect(v4(lower(upper(lit('Ada'))))).toBe('ada')
    expect(v4(first(upper(trim(lower(lit('  ÅSA  '))))))).toBe('Å')
    expect(v4(join([join([first(lit('ada')), first(lit('byron'))], '.'), lit('!')], ''))).toBe('a.b!')
  })

  it('operations on individual parts, and on the combined result', () => {
    const parts = join([upper(lit('ada')), lower(lit('LOVELACE'))], ' ')
    expect(v4(parts)).toBe('ADA lovelace')
    expect(v4(upper(parts))).toBe('ADA LOVELACE')
    expect(v4(first(parts))).toBe('A')
    expect(v4(lower(join([lit('Ada'), lit('Lovelace')], '.')))).toBe('ada.lovelace')
  })

  it('order is meaning: different orders, different results', () => {
    expect(v4(upper(first(lit('ßa'))))).toBe('SS')
    expect(v4(first(upper(lit('ßa'))))).toBe('S')
    expect(v4(first(trim(lit(' Ada'))))).toBe('A')
    expect(v4(trim(first(lit(' Ada'))))).toBe('')
    expect(v4(lower(upper(lit('ǆ'))))).toBe('ǆ')
    expect(v4(first(lower(lit('İx'))))).toBe('i')
    expect(v4(lower(first(lit('İx'))))).toBe(u(0x69, 0x307))
    // And a Mapping that differs only in order is a different Mapping (a new version, never "the same").
    const a = [{ name: 'p', source: upper(first(prop('legalFirstName'))) }]
    const b = [{ name: 'p', source: first(upper(prop('legalFirstName'))) }]
    expect(sameMappingProperties(a, b)).toBe(false)
  })
})

describe('text semantics and edge cases', () => {
  it('empty text and whitespace are text: never absent, never an error, never filled in', () => {
    expect([ops.first(''), ops.upper(''), ops.lower('')]).toEqual(['', '', ''])
    expect(ops.first('   ')).toBe(' ')
    expect(ops.first('\tAda')).toBe('\t')
    expect(v4(first(trim(lit('   '))))).toBe('')
    expect(ops.upper('  a b  ')).toBe('  A B  ')
    // Empty initials are valid text: a required text property accepts them, as its contract says.
    const blank = { ...CANDIDATE_TOMASZ, legalFirstName: '', legalLastName: ' ' }
    const result = run(orbitTransformV4, blank)
    expect(result.evidence.outcome).toEqual({ kind: 'succeeded' })
    expect(result.output!.data).toMatchObject({ initials: '', username: '.' })
  })

  it('composed and decomposed accented letters give the same, composed first character (NFC)', () => {
    expect(ops.first(u(0xC5) + 'sa')).toBe(u(0xC5))
    expect(ops.first(u(0x41, 0x30A) + 'sa')).toBe(u(0xC5))
    expect(ops.first(u(0x65, 0x301) + 'va')).toBe(u(0xE9))
    expect(ops.first(u(0x1100, 0x1161) + 'x')).toBe(u(0xAC00))
    // Only the first character is normalized; uppercase and lowercase don't normalize.
    expect(codePoints(ops.upper(u(0x61, 0x30A)))).toEqual(['U+0041', 'U+030A'])
  })

  it('characters outside the Basic Multilingual Plane are one code point, never half a surrogate pair', () => {
    expect(ops.first('𝒜da')).toBe('𝒜')
    expect(ops.first('😀 smile')).toBe('😀')
    expect(ops.first('𠮷野家')).toBe('𠮷')
    expect(ops.upper('𐐨')).toBe('𐐀')
    expect(ops.lower('𐐀')).toBe('𐐨')
  })

  it('known limits of a code point against what a reader sees as one character (grapheme cluster)', () => {
    // A combining mark with no composed form: only the base.
    expect(codePoints(ops.first(u(0x71, 0x307) + 'rs'))).toEqual(['U+0071'])
    // Emoji sequences: the first code point only.
    expect(ops.first('👩‍👩‍👧 family')).toBe('👩')
    expect(codePoints(ops.first('🇸🇪 Sweden'))).toEqual(['U+1F1F8'])
    expect(codePoints(ops.first('👍🏽 ok'))).toEqual(['U+1F44D'])
    // A Devanagari conjunct: its first consonant.
    expect(ops.first('क्षितिज')).toBe('क')
    // Text that isn't well-formed UTF-16: a lone surrogate first gives that lone surrogate.
    expect(codePoints(ops.first(u(0xD800) + 'x'))).toEqual(['U+D800'])
  })

  it('case mappings are locale-independent and may expand the text', () => {
    expect(ops.upper('ß')).toBe('SS')
    expect(ops.upper('ŉ')).toBe('ʼN')
    expect(ops.upper('ﬁ')).toBe('FI')
    expect(codePoints(ops.lower('İ'))).toEqual(['U+0069', 'U+0307'])
    expect(ops.upper('istanbul')).toBe('ISTANBUL')
    expect(ops.lower('ISTANBUL')).toBe('istanbul')
    expect(ops.lower('ΟΔΟΣ')).toBe('οδος')
    expect(ops.upper('ǆemal')).toBe('ǄEMAL')
    expect(text('Ada')).toBe('Ada')
  })
})

describe('absence and presence guarantees pass through operations unchanged', () => {
  it('a call may be absent exactly when what it reads may be: required outputs refuse it, optional ones are left out', () => {
    const required = [{ name: 'initials', source: upper(first(prop('legalMiddleNames'))) }, { name: 'username', source: USERNAME }]
    expect(problems(orbitTransformV4, required).map((i) => [i.problem, 'optional' in i ? i.optional : null])).toEqual([['may_be_absent', [['legalMiddleNames']]]])
    expect(evaluatePresent(upper(first(prop('legalMiddleNames'))), CANDIDATE_TOMASZ, FUNCTIONS_V4)).toEqual({ present: false })
    expect(evaluatePresent(join([prop('legalFirstName'), upper(prop('legalMiddleNames'))], ' '), CANDIDATE_TOMASZ, FUNCTIONS_V4)).toEqual({ present: false })
    expect(evaluatePresent(upper(first(prop('legalMiddleNames'))), CANDIDATE_AMARA, FUNCTIONS_V4)).toEqual({ present: true, value: 'N' })
  })

  it('inside an object built when offer is present, operations on offer’s values aren’t absent; outside, they may be', () => {
    const withOps = deepFreeze<Mapping>({
      ...CANDIDATE_TO_EMPLOYEE, id: 'employee-with-ops',
      properties: CANDIDATE_TO_EMPLOYEE.properties.map((p) => p.name !== 'employment' || p.source.kind !== 'construct' ? p : {
        ...p, source: { ...p.source, properties: p.source.properties.map((q) => (q.name === 'jobTitle' ? { ...q, source: upper(trim(path('offer', 'offeredJobTitle'))) } : q.name === 'department' ? { ...q, source: lower(path('offer', 'offeredDepartment')) } : q)) },
      }),
    })
    expect(problems(orbitTransformV4, withOps.properties, EMPLOYEE)).toEqual([])
    const cat = { definitions: DEFS, records: [], mappings: [withOps] }
    const made = run(orbitTransformV4, CANDIDATE_AMARA, withOps, cat)
    expect(made.evidence.outcome).toEqual({ kind: 'succeeded' })
    expect(made.output!.data.employment).toMatchObject({ jobTitle: 'LEAD PRODUCT DESIGNER', department: 'product design' })
    // Tomasz has no offer: the employment object isn't built at all, so nothing in it is evaluated.
    expect(run(orbitTransformV4, CANDIDATE_TOMASZ, withOps, cat).output!.data).not.toHaveProperty('employment')
    // The guarantee doesn't reach outside: the same operation on a required top-level property may be absent.
    const outside = withOps.properties.map((p) => (p.name === 'legalFirstName' ? { ...p, source: upper(path('offer', 'offeredJobTitle')) } : p))
    expect(problems(orbitTransformV4, outside, EMPLOYEE).map((i) => i.problem)).toEqual(['may_be_absent'])
    // v3 refuses the operations themselves, wherever they are.
    expect(problems(orbitTransformV3, withOps.properties, EMPLOYEE).map((i) => 'fn' in i && i.fn)).toEqual(['uppercase', 'lowercase'])
  })
})

describe('arguments are checked before running', () => {
  // Only what's about this one property: the account's required properties aren't made here (missing_output_property).
  const issueOf = (source: Expression) => problems(orbitTransformV4, [{ name: 'managerInitial', source }]).filter((i) => i.at.output[0] === 'managerInitial').map(({ at: _at, ...rest }) => rest)
  it('argument counts', () => {
    expect(issueOf(call('uppercase'))).toEqual([{ problem: 'argument_count', fn: 'uppercase', expected: 1, actual: 0 }])
    expect(issueOf(call('firstCharacter', prop('legalFirstName'), prop('legalLastName')))).toEqual([{ problem: 'argument_count', fn: 'firstCharacter', expected: 1, actual: 2 }])
  })

  it('argument types: text only, no conversion, and lists are not text', () => {
    expect(issueOf(first(prop('noticePeriodInWeeks')))).toEqual([{ problem: 'argument_type', fn: 'firstCharacter', expected: 'string', actual: 'number' }])
    expect(issueOf(upper(lit(true)))).toEqual([{ problem: 'argument_type', fn: 'uppercase', expected: 'string', actual: 'boolean' }])
    expect(issueOf(lower(list(prop('legalFirstName'))))).toEqual([{ problem: 'argument_type', fn: 'lowercase', expected: 'string', actual: 'string[]' }])
    expect(issueOf(join([upper(prop('yearsOfRelevantProfessionalExperience'))]))).toEqual([{ problem: 'argument_type', fn: 'uppercase', expected: 'string', actual: 'number' }])
    // Text where a number is needed: refused, never converted.
    const numberOut = deepFreeze<DefinitionVersion>({ id: 'n', version: 1, name: 'N', workspaceId: WORKSPACE, fields: [{ name: 'n', type: 'number', optional: true }] })
    expect(problems(orbitTransformV4, [{ name: 'n', source: first(prop('legalFirstName')) }], numberOut).map((i) => i.problem)).toEqual(['wrong_output_type'])
  })

  it('where the problem is: located inside the composed tree', () => {
    const [issue] = problems(orbitTransformV4, [{ name: 'managerInitial', source: join([upper(first(prop('noticePeriodInWeeks')))]) }])
    expect(issue).toMatchObject({ problem: 'argument_type', at: { output: ['managerInitial'], expression: ['join', 0, 0, 'uppercase', 0, 'firstCharacter', 0] } })
  })
})

describe('unknown and unsupported function identifiers', () => {
  it('v4 refuses identifiers it doesn’t own, inherited names included', () => {
    for (const fn of ['titlecase', 'Uppercase', 'upper', 'first', 'toString', '__proto__', 'constructor', 'hasOwnProperty']) {
      expect(problems(orbitTransformV4, [{ name: 'managerInitial', source: call(fn, prop('legalFirstName')) }]).filter((i) => i.at.output[0] === 'managerInitial').map((i) => i.problem), fn).toEqual(['unknown_function'])
      expect(functionIn(FUNCTIONS_V4, fn), fn).toBeNull()
      expect(() => v4(call(fn, prop('legalFirstName')), CANDIDATE_AMARA), fn).toThrow()
    }
  })

  it('older versions refuse v4’s operations before running, and the words name the version that refused and the one that has it', () => {
    for (const feature of [orbitTransformV1, orbitTransformV2, orbitTransformV3]) {
      for (const fn of ['firstCharacter', 'uppercase', 'lowercase']) {
        expect(functionIn(feature.functions, fn)).toBeNull()
        const [issue] = mappingCompatibility(feature, { properties: [{ name: 'fullName', source: call(fn, prop('firstName')) }] }, DEFINITIONS[0]!, DEFINITIONS[4]!)
        expect(issue?.problem, `v${feature.version} ${fn}`).toBe('unknown_function')
        expect(describeMappingIssue(issue!, feature)).toBe(`Transform v${feature.version} doesn’t support the function “${fn}”. Transform v4 (provisional) has it.`)
        // A capability another version has: incompatible with this step's version, not invalid.
        expect(categoryOf(issue!)).toBe('incompatible')
        expect(() => transformData(feature, [{ name: 'fullName', source: call(fn, prop('firstName')) }], { firstName: 'Ada', lastName: 'L' })).toThrow()
      }
    }
  })

  it('an identifier no version has: named as such, and invalid for every version', () => {
    const [issue] = problems(orbitTransformV4, [{ name: 'managerInitial', source: call('titlecase', prop('legalFirstName')) }])
    expect(describeMappingIssue(issue!, orbitTransformV4)).toBe('Transform v4 has no function “titlecase”, and no version of Orbit.Transform has one.')
    expect(categoryOf(issue!)).toBe('invalid')
    // Where no version is known, the words don't pretend to know one.
    expect(describeMappingIssue(issue!)).toBe('This Transform version has no function “titlecase”.')
  })
})

describe('connections: what a composed expression reads', () => {
  it('every input a composed source reads, through every operation, and nothing else', () => {
    expect(readsOf(INITIALS)).toEqual([['legalFirstName'], ['legalLastName']])
    expect(readsOf(USERNAME)).toEqual([['legalFirstName'], ['legalLastName']])
    expect(readsOf(upper(first(join([path('offer', 'hiringManagerFullName'), lit(' '), lower(path('contactDetails', 'preferredContactMethod'))]))))).toEqual([
      ['offer', 'hiringManagerFullName'], ['contactDetails', 'preferredContactMethod'],
    ])
    expect(readsOf(upper(lit('fixed')))).toEqual([])
  })
})

describe('preview and execution agree', () => {
  const reading = readingOf(orbitTransformV4, resolve)
  const SOURCES: Record<string, Expression> = {
    initials: INITIALS, username: USERNAME, middle: upper(first(prop('legalMiddleNames'))), manager: first(path('offer', 'hiringManagerFullName')),
    reversed: first(upper(prop('legalLastName'))), shouting: upper(join([prop('legalFirstName'), path('application', 'screening', 'screenedByRecruiterName')], ' & ')),
  }

  it('each value: the preview is what the run makes (or leaves out), for every Record', () => {
    for (const data of [CANDIDATE_AMARA, CANDIDATE_TOMASZ]) {
      for (const [name, source] of Object.entries(SOURCES)) {
        const preview = previewSource(source, CANDIDATE, { data }, reading)
        const made = transformData(orbitTransformV4, [{ name, source }], data)
        if (Object.hasOwn(made, name)) expect(preview, name).toEqual({ value: made[name] })
        else expect(preview, name).toHaveProperty('absent')
      }
    }
  })

  it('the whole Mapping: a transformation exactly when the run succeeds, with the run’s very output', () => {
    for (const data of [CANDIDATE_AMARA, CANDIDATE_TOMASZ]) {
      const preview = previewOutput(ACCOUNT_MAPPING.properties, CANDIDATE, ACCOUNT, { data }, reading)
      expect(preview.kind).toBe('transformation')
      expect(preview.fits).toEqual({ issues: [] })
      const result = run(orbitTransformV4, data)
      expect(result.evidence.outcome).toEqual({ kind: 'succeeded' })
      expect(validate(ACCOUNT, result.output!.data, resolve)).toEqual([])
      const shown = Object.fromEntries(ACCOUNT_MAPPING.properties.flatMap((p, i) => ('value' in preview.values[i]! ? [[p.name, (preview.values[i] as { value: unknown }).value]] : [])))
      expect(shown).toEqual(result.output!.data)
    }
  })

  it('previewed with v3, the same Mapping is refused, as v3’s run refuses it: never shown as a result', () => {
    const preview = previewOutput(ACCOUNT_MAPPING.properties, CANDIDATE, ACCOUNT, { data: CANDIDATE_AMARA }, readingOf(orbitTransformV3, resolve))
    expect(preview.kind).toBe('illustration')
    expect(preview.refused).toContain('Transform v3 doesn’t support the function “uppercase”. Transform v4 (provisional) has it.')
  })
})

describe('Mapping and Feature versions stay what they are', () => {
  it('a Mapping version is immutable; changing an operation makes a new version and leaves the old one exactly as it was', () => {
    expect(Object.isFrozen(ACCOUNT_MAPPING.properties[0]!.source)).toBe(true)
    const next = reviseMapping(ACCOUNT_MAPPING, ACCOUNT_MAPPING.properties.map((p) => (p.name === 'initials' ? { ...p, source: join([first(prop('legalFirstName')), first(prop('legalLastName'))]) } : p)))
    expect(next.version).toBe(2)
    expect(ACCOUNT_MAPPING.properties[0]!.source).toEqual(INITIALS)
    expect(sameMappingProperties(next.properties, ACCOUNT_MAPPING.properties)).toBe(false)
    const cat = { definitions: DEFS, records: [], mappings: [ACCOUNT_MAPPING, next] }
    expect(run(orbitTransformV4, CANDIDATE_AMARA, next, cat).output!.data).toMatchObject({ initials: 'AO' })
    expect(run(orbitTransformV4, { ...CANDIDATE_AMARA, legalFirstName: 'ada', legalLastName: 'lovelace' }, next, cat).output!.data).toMatchObject({ initials: 'al' })
    expect(run(orbitTransformV4, { ...CANDIDATE_AMARA, legalFirstName: 'ada', legalLastName: 'lovelace' }, ACCOUNT_MAPPING, cat).output!.data).toMatchObject({ initials: 'AL' })
  })

  it('evidence names the exact Feature and Mapping versions that ran or refused', () => {
    expect(run(orbitTransformV4, CANDIDATE_AMARA).evidence).toMatchObject({ feature: { id: 'orbit.transform', version: 4 }, mapping: { id: 'candidate-to-account', version: 1 } })
    expect(run(orbitTransformV3, CANDIDATE_AMARA).evidence).toMatchObject({ feature: { id: 'orbit.transform', version: 3 }, mapping: { id: 'candidate-to-account', version: 1 } })
  })

  it('v1, v2 and v3 own exactly what they owned; v4 doesn’t change them', () => {
    for (const v of [orbitTransformV1, orbitTransformV2, orbitTransformV3]) expect(v.functions).toBe(FUNCTIONS_V1)
    expect(Object.keys(FUNCTIONS_V1).sort()).toEqual(['join', 'trim'])
  })
})
