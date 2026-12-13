// Mapping Studio's pure modules (app/mappings/): the pieces view of a source and its exact round trip,
// editing one place at any depth, the trees and their states from the shared assessment, switching
// contracts with properties set aside, the editor (Undo, save, Apply, conflicts) and the standing words
// the Designer shows. Nothing here assesses on its own: every state comes from the shared assessment.
import { describe, expect, it } from 'vitest'
import { type DefinitionRef, type DefinitionVersion, type Field, type Resolve, deepFreeze, refOf, sameDefinition } from '../shared/features/definitions'
import { mappingImplementationFor } from '../shared/features/featureImplementations'
import { type MappingDraft, assessMappingDraft, existingMappings } from '../shared/features/mappingDrafts'
import { type Expression, type MappingProperty, objectPaths, readablePaths, sourceType } from '../shared/features/mappings'
import type { TransformConfigurationView } from '../server/utils/mappings'
import { createMappingEditor } from '../app/mappings/mappingEditor'
import { canCombine, operationWords, stepsFor } from '../app/mappings/operations'
import { type Piece, fromPiece, ownIssues, partPaths, stepIssues, toPiece } from '../app/mappings/pieces'
import { scopeAt, setPlace } from '../app/mappings/scope'
import { mappingStanding } from '../app/mappings/standing'
import { describeSource } from '../app/mappings/summary'
import { asideReason, restore, switchContracts } from '../app/mappings/switching'
import { stepCard } from '../app/workflows/steps'
import { findInTree, inputTree, madeCount, nextToDo, outputTree, readsOf, revealFor, toDo } from '../app/mappings/trees'

const W = '11111111-1111-4111-8111-111111111111'
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const version = (n: number, v: number, name: string, fields: Field[]): DefinitionVersion => deepFreeze({ id: id(n), version: v, name, workspaceId: W, fields })

const ADDRESS = version(1, 1, 'Address', [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }])
const ADDRESS_2 = version(1, 2, 'Address', [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }, { name: 'zip', type: 'string', optional: true }])
const PERSON = version(3, 1, 'Person', [
  { name: 'firstName', type: 'string' },
  { name: 'lastName', type: 'string' },
  { name: 'nickname', type: 'string', optional: true },
  { name: 'age', type: 'number' },
  { name: 'home', type: 'reference', optional: true, definition: refOf(ADDRESS) },
  { name: 'contact', type: 'object', fields: [{ name: 'email', type: 'string' }] },
])
const PERSON_2 = version(3, 2, 'Person', [{ name: 'givenName', type: 'string' }, { name: 'lastName', type: 'string' }, { name: 'age', type: 'string' }])
const BADGE = version(4, 1, 'Badge', [
  { name: 'displayName', type: 'string' },
  { name: 'age', type: 'number' },
  { name: 'nickname', type: 'string', optional: true },
  { name: 'office', type: 'reference', definition: refOf(ADDRESS) },
])
const BADGE_2 = version(4, 2, 'Badge', [{ name: 'displayName', type: 'string' }, { name: 'age', type: 'string' }])
const ALL = [ADDRESS, ADDRESS_2, PERSON, PERSON_2, BADGE, BADGE_2]
const resolve: Resolve = (ref) => ALL.find((d) => sameDefinition(d, ref)) ?? null
const label = (ref: DefinitionRef) => { const v = resolve(ref); return v ? `${v.name} · v${ref.version}` : `v${ref.version}` }

const TRANSFORM = mappingImplementationFor({ id: 'orbit.transform', version: 1 })!
const operations = TRANSFORM.operations
const lit = (value: string | number | boolean): Expression => ({ kind: 'literal', value })
const prop = (name: string): Expression => ({ kind: 'property', name })
const path = (...names: string[]): Expression => ({ kind: 'path', path: names })
const call = (fn: string, ...args: (Expression | { kind: 'list'; items: Expression[] })[]): Expression => ({ kind: 'call', fn, args })
const list = (...items: Expression[]) => ({ kind: 'list' as const, items })
const P = (name: string, source: Expression): MappingProperty => ({ name, source })

describe('pieces: a way of looking at a source, exactly reversible', () => {
  const roundTrips: [string, Expression][] = [
    ['a top-level value', prop('firstName')],
    ['a value inside an object', path('contact', 'email')],
    ['a property literally named with a dot', prop('a.b')],
    ['fixed text', lit('Hello')],
    ['a space', lit(' ')],
    ['a fixed number', lit(42)],
    ['yes', lit(true)],
    ['steps, in the order they run', call('uppercase', call('firstCharacter', call('trim', prop('firstName'))))],
    ['a step repeated', call('trim', call('trim', prop('firstName')))],
    ['a combination with a separator', call('join', list(prop('firstName'), prop('lastName')), lit(' '))],
    ['a combination of nothing', call('join', list(), lit(''))],
    ['steps on a combination, and in a part', call('lowercase', call('join', list(call('trim', prop('firstName')), lit('x')), lit('-')))],
    ['a combination inside a combination', call('join', list(call('join', list(prop('a'), prop('b')), lit('')), prop('c')), lit(','))],
    ['a construction', { kind: 'construct', presence: { when: 'present', source: ['home'] }, properties: [P('street', path('home', 'street'))] }],
    ['a copy', { kind: 'copy', from: ['home'] }],
    ['a copy of the whole input', { kind: 'copy', from: [] }],
  ]
  it.each(roundTrips)('%s turns into pieces and back, exactly', (_, e) => {
    const piece = toPiece(e, operations)
    expect(piece.kind).not.toBe('advanced')
    expect(fromPiece(piece)).toEqual(e)
  })

  const advanced: [string, unknown][] = [
    ['an operation this version doesn’t own', call('reverse', prop('firstName'))],
    ['a step called with two arguments', call('trim', prop('a'), prop('b'))],
    ['a combination whose separator isn’t fixed text', call('join', list(prop('a')), prop('b'))],
    ['a step on a number', call('trim', lit(3))],
    ['a list on its own', list(prop('a'))],
    ['an extra key', { kind: 'property', name: 'a', note: 'kept' }],
    ['a path of one name', { kind: 'path', path: ['a'] }],
    ['an unknown kind', { kind: 'regex', pattern: '.*' }],
    ['not an object at all', 'firstName'],
    ['a construction with a malformed presence', { kind: 'construct', presence: { when: 'sometimes' }, properties: [] }],
  ]
  it.each(advanced)('%s stays exactly as it is, as advanced', (_, e) => {
    const piece = toPiece(e as Expression, operations)
    expect(piece.kind).toBe('advanced')
    expect(fromPiece(piece)).toBe(e)
  })

  it('offers steps and combining only from this version’s own operations', () => {
    expect(stepsFor(operations, 'string')).toEqual(['trim', 'firstCharacter', 'uppercase', 'lowercase'])
    expect(stepsFor(operations, 'number')).toEqual([])
    expect(stepsFor(operations, 'invalid')).toEqual([])
    expect(canCombine(operations)).toBe(true)
  })

  it('offers each modifier with an icon, a few words and a small fixed example that says truly what it does', () => {
    // The examples are written in advance (never worked out in the Studio); this keeps them honest.
    const does: Record<string, (s: string) => string> = { trim: (s) => s.trim(), firstCharacter: (s) => [...s.normalize('NFC')][0] ?? '', uppercase: (s) => s.toUpperCase(), lowercase: (s) => s.toLowerCase() }
    for (const fn of stepsFor(operations, 'string')) {
      const words = operationWords(fn)
      expect(words.icon, fn).toBeTruthy()
      expect(words.description, fn).toMatch(/\.$/)
      expect(does[fn]!(words.example!.before), fn).toBe(words.example!.after)
    }
    expect(operationWords('somethingNew')).toEqual({ name: 'somethingNew', description: 'The somethingNew operation.', summary: 'somethingNew' })
    expect(describeSource(call('lowercase', call('trim', prop('firstName'))), operations)).toBe('firstName (spaces removed, lowercase)')
  })

  it('places each problem on the part or step it’s about', () => {
    const e = call('uppercase', call('join', list(prop('nope'), call('trim', lit(1))), lit('')))
    const piece = toPiece(e, operations) as Extract<Piece, { kind: 'combine' }>
    expect(partPaths(piece, [])).toEqual([['uppercase', 0, 'join', 0, 0], ['uppercase', 0, 'join', 0, 1]])
    const found = [
      { code: 'unknown_property', expression: ['uppercase', 0, 'join', 0, 0] },
      { code: 'argument_type', expression: ['uppercase', 0, 'join', 0, 1, 'trim', 0] },
      { code: 'list_not_allowed', expression: [] },
    ]
    expect(ownIssues(piece, [], found).map((i) => i.code)).toEqual(['list_not_allowed'])
    const part = piece.parts[1]!
    expect(stepIssues(part, partPaths(piece, [])[1]!, found).map((s) => s.map((i) => i.code))).toEqual([])
  })

  it('describes a source in plain words', () => {
    expect(describeSource(call('join', list(call('trim', prop('firstName')), prop('lastName')), lit(' ')), operations)).toBe('firstName (spaces removed), lastName, with a space between')
    expect(describeSource(call('join', list(prop('a'), prop('b')), lit('')), operations)).toBe('a and b')
    expect(describeSource(path('contact', 'email'), operations)).toBe('contact › email')
    expect(describeSource('broken' as unknown as Expression, operations)).toMatch(/can’t describe/)
  })
})

describe('editing one place, at any depth', () => {
  const office = BADGE.fields.find((f) => f.name === 'office')!
  it('sets a place inside a built object, and nothing else', () => {
    const before: MappingProperty[] = [P('displayName', prop('firstName')), P('office', { kind: 'construct', presence: { when: 'always' }, properties: [] })]
    const after = setPlace(before, ['office', 'street'], path('home', 'street'))
    expect(after[0]).toBe(before[0])
    expect(after[1]).toEqual(P('office', { kind: 'construct', presence: { when: 'always' }, properties: [P('street', path('home', 'street'))] }))
    expect(setPlace(after, ['office', 'street'], null)).toEqual(before)
  })
  it('says what stands in the way inside an object that isn’t built, or is copied', () => {
    expect(scopeAt(null, office, ['street'], resolve)).toEqual({ ok: false, at: ['office'], why: 'not_built' })
    expect(scopeAt({ kind: 'copy', from: ['home'] }, office, ['street'], resolve)).toEqual({ ok: false, at: ['office'], why: 'copied' })
  })
  it('knows the source objects present inside a construction built while they’re present', () => {
    const scope = scopeAt({ kind: 'construct', presence: { when: 'present', source: ['home'] }, properties: [] }, office, ['street'], resolve)
    expect(scope).toMatchObject({ ok: true, source: null, guaranteed: [['home']] })
  })
})

describe('the trees', () => {
  it('lays the input out with what may make each place absent, from its contract', () => {
    const tree = inputTree(PERSON, resolve)
    const home = tree.find((n) => n.name === 'home')!
    expect(home.children.map((c) => [c.name, c.absence])).toEqual([['street', [['home']]], ['city', [['home']]]])
    expect(readablePaths(PERSON, resolve).map((r) => r.path.join('.'))).toEqual(['firstName', 'lastName', 'nickname', 'age', 'home.street', 'home.city', 'contact.email'])
    expect(objectPaths(PERSON, resolve).map((o) => o.path.join('.'))).toEqual(['home', 'contact'])
    expect(findInTree(tree, 'city').map((n) => [n.name, n.children.map((c) => c.name)])).toEqual([['home', ['city']]])
  })

  it('takes each output place’s state from the shared assessment’s problems there', () => {
    const properties = [P('displayName', prop('firstName')), P('age', prop('firstName')), P('office', { kind: 'construct', presence: { when: 'always' }, properties: [P('street', path('home', 'street'))] })]
    const draft: MappingDraft = { input: refOf(PERSON), output: refOf(BADGE), properties, aside: [] }
    const assessment = assessMappingDraft(draft, { implementation: TRANSFORM, resolve, label, existing: { latest: null, applied: null } })
    const tree = outputTree(BADGE, properties, assessment.problems, { resolve, operations, pathWords: (p) => p.join(' › ') })
    const state = Object.fromEntries(tree.map((n) => [n.name, n.state]))
    expect(state).toEqual({ displayName: 'made', age: 'problem', nickname: 'left_out', office: 'partly' })
    const office = tree.find((n) => n.name === 'office')!
    expect(office.children.map((c) => [c.name, c.state])).toEqual([['street', 'problem'], ['city', 'needed']])
    expect(madeCount(tree)).toEqual({ made: 1, required: 3 })
    expect(readsOf(properties[2]!.source)).toEqual([['home', 'street']])
    expect([...revealFor([['home', 'street']])]).toEqual([JSON.stringify(['home'])])

    // What's still to do, in the output's order: offered as "Next to do", never taken for the person.
    expect(toDo(tree).map((n) => n.path.join('.'))).toEqual(['age', 'office.street', 'office.city'])
    expect(nextToDo(tree, null)?.path).toEqual(['age'])
    expect(nextToDo(tree, ['displayName'])?.path).toEqual(['age'])
    expect(nextToDo(tree, ['age'])?.path).toEqual(['office', 'street'])
    expect(nextToDo(tree, ['office'])?.path).toEqual(['office', 'street'])
    expect(nextToDo(tree, ['office', 'city'])?.path).toEqual(['age']) // round to the start
    const one = tree.filter((n) => n.name !== 'office' && n.name !== 'age')
    expect(nextToDo(one, ['displayName'])).toBeNull()
    expect(nextToDo(tree.filter((n) => n.name === 'age'), ['age'])).toBeNull() // only the one it's at
  })

  it('types a source exactly as the shared check does', () => {
    expect(sourceType(call('trim', prop('firstName')), PERSON, { operations, resolve })).toBe('string')
    expect(sourceType(prop('age'), PERSON, { operations, resolve })).toBe('number')
    expect(sourceType(call('trim', prop('age')), PERSON, { operations, resolve })).toBe('invalid')
  })
})

describe('switching contracts, never silently', () => {
  const context = { operations, resolve, label }
  const base: MappingDraft = {
    input: refOf(PERSON), output: refOf(BADGE),
    properties: [P('displayName', call('trim', prop('firstName'))), P('age', prop('age')), P('nickname', prop('nickname'))],
    aside: [],
  }
  it('sets aside what the new output breaks, and keeps the rest exactly', () => {
    const { draft, setAside, restored } = switchContracts(base, { input: base.input, output: refOf(BADGE_2) }, context)
    expect(setAside).toEqual(['age', 'nickname'])
    expect(restored).toEqual([])
    expect(draft.properties).toEqual([base.properties[0]])
    expect(draft.aside).toEqual([base.properties[1], base.properties[2]])
    expect(asideReason(draft.aside[0]!, draft, context).words).toMatch(/doesn’t fit/)
    expect(asideReason(draft.aside[1]!, draft, context)).toEqual({ words: 'Badge · v2 has no nickname.', restorable: false })
  })
  it('brings properties set aside back when the contracts fit them again', () => {
    const away = switchContracts(base, { input: base.input, output: refOf(BADGE_2) }, context).draft
    const back = switchContracts(away, { input: base.input, output: refOf(BADGE) }, context)
    expect(back.restored).toEqual(['age', 'nickname'])
    expect(back.draft.aside).toEqual([])
    expect(back.draft.properties.map((p) => p.name)).toEqual(['displayName', 'age', 'nickname'])
  })
  it('sets aside what a new input breaks, but leaves what was already wrong where it was', () => {
    const wrong: MappingDraft = { ...base, properties: [...base.properties.slice(0, 2), P('nickname', prop('nope'))] }
    const { draft, setAside } = switchContracts(wrong, { input: refOf(PERSON_2), output: base.output }, context)
    expect(setAside).toEqual(['displayName', 'age'])
    expect(draft.properties.map((p) => p.name)).toEqual(['nickname'])
  })
  it('restores one property set aside, on purpose', () => {
    const away: MappingDraft = { ...base, properties: base.properties.slice(1), aside: [base.properties[0]!] }
    expect(asideReason(away.aside[0]!, away, context).restorable).toBe(true)
    expect(restore(away, 0).properties.map((p) => p.name)).toEqual(['age', 'nickname', 'displayName'])
  })
})

describe('the editor', () => {
  const view = (over: Partial<TransformConfigurationView> = {}): TransformConfigurationView => ({
    workflowId: id(90), stepId: id(91), feature: { id: 'orbit.transform', version: 1 }, draft: null, applied: null, mappings: [],
    assessment: { state: 'incomplete', problems: [], plan: null }, mayEdit: true, ...over,
  })
  const savedView = (draft: MappingDraft, revision: number, over: Partial<TransformConfigurationView> = {}) =>
    view({ draft: { ...draft, revision, updatedAt: '2026-12-13T00:00:00.000Z', updatedBy: { you: true, name: null } }, ...over })
  const complete: MappingDraft = {
    input: refOf(PERSON), output: refOf(BADGE),
    properties: [P('displayName', prop('firstName')), P('age', prop('age')), P('office', { kind: 'construct', presence: { when: 'always' }, properties: [P('street', prop('firstName')), P('city', path('contact', 'email'))] })],
    aside: [],
  }
  function editor(saved: TransformConfigurationView, server: { save?: (r: MappingDraft & { basedOn: number | null }) => Promise<TransformConfigurationView>; apply?: (r: { basedOn: number }) => Promise<TransformConfigurationView> } = {}) {
    const calls: string[] = []
    const e = createMappingEditor({
      saved, implementation: TRANSFORM, resolve, label, incoming: refOf(PERSON),
      save: async (r) => { calls.push(`save:${r.basedOn}`); return { changed: true, configuration: await (server.save ?? (async (x) => savedView(x, (x.basedOn ?? 0) + 1)))(r) } },
      apply: async (r) => { calls.push(`apply:${r.basedOn}`); return { changed: true, configuration: await server.apply!(r) } },
    })
    return { e, calls }
  }

  it('starts a brand-new Mapping from what arrives, without calling it unsaved work', () => {
    const { e } = editor(view())
    expect(e.draft.value.input).toEqual(refOf(PERSON))
    expect(e.dirty.value).toBe(true)
    expect(e.unsaved.value).toBe(false)
    expect(e.canSave.value).toBe(true)
  })
  it('never changes a saved draft because of what arrives', () => {
    const saved: MappingDraft = { input: refOf(PERSON_2), output: null, properties: [], aside: [] }
    const { e } = editor(savedView(saved, 3))
    expect(e.draft.value.input).toEqual(refOf(PERSON_2))
    expect(e.dirty.value).toBe(false)
  })
  it('undoes and redoes, with a burst of typing in one box as one change', () => {
    const { e } = editor(view())
    const d0 = e.draft.value
    e.edit({ ...d0, output: refOf(BADGE) })
    const d1 = e.draft.value
    e.edit({ ...d1, properties: [P('displayName', lit('A'))] }, 'text:displayName')
    e.edit({ ...d1, properties: [P('displayName', lit('Ab'))] }, 'text:displayName')
    e.undo()
    expect(e.draft.value).toBe(d1)
    e.undo()
    expect(e.draft.value).toBe(d0)
    expect(e.canUndo.value).toBe(false)
    e.redo()
    expect(e.draft.value).toBe(d1)
    e.edit({ ...d1, aside: [] })
    expect(e.canRedo.value).toBe(false)
  })
  it('assesses what’s on screen with the shared assessment, the server’s Mappings included', () => {
    const appliedView = savedView(complete, 2, {
      applied: { mappingId: id(70), input: refOf(PERSON), output: refOf(BADGE), version: 1 },
      mappings: [{ id: id(70), input: refOf(PERSON), output: refOf(BADGE), versions: [{ version: 1, feature: TRANSFORM.feature, properties: [...complete.properties], appliedAt: '', appliedBy: { you: true, name: null } }] }],
    })
    const { e } = editor(appliedView)
    expect(e.assessment.value.state).toBe('unchanged')
    expect(e.assessment.value).toEqual(assessMappingDraft(complete, { implementation: TRANSFORM, resolve, label, existing: existingMappings(complete, appliedView.mappings, appliedView.applied) }))
    e.edit({ ...complete, properties: complete.properties.slice(1) })
    expect(e.assessment.value.state).toBe('incomplete')
    expect(e.canApply.value).toBe(false)
  })
  it('Apply saves first, then applies exactly that revision', async () => {
    const { e, calls } = editor(savedView({ ...complete, properties: [] }, 4), { apply: async () => savedView(complete, 5, { applied: { mappingId: id(70), input: refOf(PERSON), output: refOf(BADGE), version: 1 } }) })
    e.edit(complete)
    expect(e.canApply.value).toBe(true)
    expect(await e.apply()).toBe(true)
    expect(calls).toEqual(['save:4', 'apply:5'])
    expect(e.notice.value).toEqual({ kind: 'applied', version: 1, changed: true })
    expect(e.dirty.value).toBe(false)
  })
  it('keeps the saved draft saved, and says so, when Apply is refused after saving', async () => {
    const refusal = Object.assign(new Error('409'), { statusCode: 409, data: { data: { reason: 'not_applicable', problems: ['Something changed.'] } } })
    const { e, calls } = editor(savedView({ ...complete, properties: [] }, 4), { apply: async () => { throw refusal } })
    e.edit(complete)
    expect(await e.apply()).toBe(false)
    expect(calls).toEqual(['save:4', 'apply:5'])
    expect(e.dirty.value).toBe(false)
    expect(e.notice.value).toEqual({ kind: 'saved_not_applied', revision: 5 })
    expect(e.problems.value).toEqual(['Something changed.'])
  })
  it('keeps every edit, and pauses saving, when someone else saved meanwhile', async () => {
    const stale = Object.assign(new Error('409'), { statusCode: 409, data: { data: { reason: 'stale', latest: 7, problems: ['Saved by someone else.'] } } })
    const { e } = editor(savedView(complete, 6), { save: async () => { throw stale } })
    const mine = { ...complete, properties: complete.properties.slice(0, 1) }
    e.edit(mine)
    expect(await e.save()).toBe(false)
    expect(e.stale.value).toBe(7)
    expect(e.draft.value).toBe(mine)
    expect(e.canSave.value).toBe(false)
    e.reset(savedView(complete, 7))
    expect(e.stale.value).toBeNull()
    expect(e.canUndo.value).toBe(false)
  })
  it('changes nothing for someone who may only look', () => {
    const { e } = editor(savedView(complete, 1, { mayEdit: false }))
    const before = e.draft.value
    e.edit({ ...complete, properties: [] })
    expect(e.draft.value).toBe(before)
    expect(e.canSave.value).toBe(false)
  })
})

describe('the Transform step on the canvas', () => {
  const T = id(5)
  const graph = { steps: [{ id: T, kind: 'feature' as const, feature: { id: 'orbit.transform', version: 1 }, position: { x: 0, y: 0 } }], connections: [] }
  const look = (mapping: ReturnType<typeof mappingStanding> | null) => ({ resolve, label, appearance: () => null, mapping: () => mapping })
  it('shows its Mapping, applied and draft apart', () => {
    const card = stepCard(graph, graph.steps[0]!, look(mappingStanding({ stepId: T, draft: { revision: 2, input: null, output: null }, applied: { input: refOf(PERSON), output: refOf(BADGE), version: 1 }, state: 'invalid', problems: { unfinished: 0, invalid: 1, unresolved: 0 } })))
    expect(card).toMatchObject({ note: 'Mapping v1 applied', tone: 'ready', detail: 'Draft changes: 1 thing to fix', contract: { label: 'Badge · v1' } })
  })
})

describe('what the Designer says about a step’s Mapping', () => {
  const summary = (over: object) => ({ stepId: id(1), draft: null, applied: null, state: 'incomplete' as const, problems: { unfinished: 1, invalid: 0, unresolved: 0 }, ...over })
  it('says the applied Mapping and the draft apart', () => {
    expect(mappingStanding(null)).toMatchObject({ note: 'Not set up yet', started: false })
    expect(mappingStanding(summary({ draft: { revision: 1, input: null, output: null } }))).toMatchObject({ note: 'Mapping not finished', tone: 'quiet', draft: null })
    const applied = { input: refOf(PERSON), output: refOf(BADGE), version: 2 }
    expect(mappingStanding(summary({ draft: { revision: 3, input: null, output: null }, applied, state: 'unchanged' }))).toMatchObject({ note: 'Mapping v2 applied', tone: 'ready', draft: null, builds: refOf(BADGE) })
    // An invalid draft never makes the applied Mapping sound any less applied.
    expect(mappingStanding(summary({ draft: { revision: 4, input: null, output: null }, applied, state: 'invalid', problems: { unfinished: 0, invalid: 2, unresolved: 0 } })))
      .toMatchObject({ note: 'Mapping v2 applied', tone: 'ready', draft: 'Draft changes: 2 things to fix' })
  })
})
