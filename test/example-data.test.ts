// Example data (shared/features/exampleData.ts, and its place in the graph): an exact Definition version,
// pinned, with information kept exactly as authored and judged by Orbit's own validation. Absent is
// never empty, zero or No; nothing is invented, coerced or reinterpreted; what may be kept (integrity)
// is apart from how complete and valid it is (readiness, derived).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DefinitionVersion, Field, Resolve } from '../shared/features/definitions'
import {
  type AuthoredObject, type ExampleConfig, authoredProblems, exampleReadiness, hasAuthored, parseExampleConfig, valueOf,
} from '../shared/features/exampleData'
import { type WorkflowGraph, addStep, canonicalGraph, configureInput, connect, emptyGraph, moveSteps, parseGraph, startDefinitions } from '../shared/features/workflowGraph'
import { sameDraft } from '../shared/features/workflows'
import {
  authoredAt, clearPlace, completeWhenEmpty, exampleFields, fieldAt, givenValue, incomingContract, leaveOut, presenceAt, problemsOf, setAuthored, standingWords, typedValue,
} from '../app/workflows/exampleEditor'
import { numberFromText } from '../shared/features/numberText'
import { type ExampleEntries, exampleData } from '../app/definitions/example'
import { stepCard } from '../app/workflows/steps'

const WS = 'ws-1'
const PERSON = '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a10'
const CONTACT = '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a20'
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const version = (id: string, v: number, name: string, fields: Field[]): DefinitionVersion => ({ id, version: v, name, workspaceId: WS, fields })
const CONTACT_V1 = version(CONTACT, 1, 'Contact', [{ name: 'email', type: 'string' }])
const PERSON_V1 = version(PERSON, 1, 'Person', [
  { name: 'name', type: 'string' },
  { name: 'age', type: 'number', optional: true },
  { name: 'subscribed', type: 'boolean', optional: true },
  { name: 'address', type: 'object', fields: [{ name: 'street', type: 'string' }, { name: 'city', type: 'string', optional: true }] },
  { name: 'manager', type: 'reference', optional: true, definition: { id: CONTACT, version: 1 } },
])
const PERSON_V2 = version(PERSON, 2, 'Person', [{ name: 'name', type: 'string' }, { name: 'email', type: 'string' }])
const VERSIONS = [CONTACT_V1, PERSON_V1, PERSON_V2]
const resolve: Resolve = (ref) => VERSIONS.find((v) => v.id === ref.id && v.version === ref.version) ?? null
const config = (values: AuthoredObject, v = 1): ExampleConfig => ({ definition: { id: PERSON, version: v }, values })
const COMPLETE: AuthoredObject = { name: 'Ada', address: { street: 'Main street 1' } }

describe('What an example may be, as written', () => {
  it('is exactly a Definition version and values authored as text, yes or no, or properties', () => {
    expect(parseExampleConfig({ definition: { id: PERSON, version: 1 }, values: { name: 'Ada', subscribed: false, address: { street: '' } } }, 'Step 1'))
      .toEqual({ config: { definition: { id: PERSON, version: 1 }, values: { name: 'Ada', subscribed: false, address: { street: '' } } } })
    const refused = (input: unknown) => 'problems' in parseExampleConfig(input, 'Step 1')
    expect(refused(null)).toBe(true)
    expect(refused({ definition: { id: PERSON, version: 1 } })).toBe(true)
    expect(refused({ definition: { id: PERSON, version: 1 }, values: {}, ready: true })).toBe(true) // readiness is never taken from a request
    expect(refused({ definition: { id: 'person', version: 1 }, values: {} })).toBe(true)
    expect(refused({ definition: { id: PERSON, version: 0 }, values: {} })).toBe(true)
    expect(refused({ definition: { id: PERSON, version: 'latest' }, values: {} })).toBe(true)
    expect(refused({ definition: { id: PERSON, version: 1, name: 'Person' }, values: {} })).toBe(true) // never client-provided metadata
    for (const value of [12, null, [], ['a']]) expect(refused({ definition: { id: PERSON, version: 1 }, values: { name: value } })).toBe(true)
    expect(refused({ definition: { id: PERSON, version: 1 }, values: { name: 'x'.repeat(10_001) } })).toBe(true)
    let deep: AuthoredObject = { leaf: 'x' }
    for (let i = 0; i < 20; i++) deep = { inner: deep }
    expect(refused({ definition: { id: PERSON, version: 1 }, values: deep })).toBe(true)
  })

  it('fits its contract only with the properties it has, each holding what it’s authored as', () => {
    expect(authoredProblems(PERSON_V1.fields, { name: 'Ada', age: '12a', subscribed: true, address: { street: 'x' }, manager: { email: 'a@b' } }, resolve)).toEqual([])
    expect(authoredProblems(PERSON_V1.fields, {}, resolve)).toEqual([]) // nothing yet: unfinished, not wrong
    expect(authoredProblems(PERSON_V1.fields, { nickname: 'x' }, resolve)).toEqual(['nickname isn’t one of its Definition’s properties.'])
    expect(authoredProblems(PERSON_V1.fields, { age: 12 as never }, resolve)).toEqual(['age is authored as text.'])
    expect(authoredProblems(PERSON_V1.fields, { subscribed: 'yes' }, resolve)).toEqual(['subscribed is yes or no.'])
    expect(authoredProblems(PERSON_V1.fields, { address: 'Main street' }, resolve)).toEqual(['address holds properties of its own.'])
    expect(authoredProblems(PERSON_V1.fields, { address: { zip: '1' } }, resolve)).toEqual(['address › zip isn’t one of its Definition’s properties.'])
    expect(authoredProblems(PERSON_V1.fields, { manager: { phone: '1' } }, resolve)).toEqual(['manager › phone isn’t one of its Definition’s properties.'])
    expect(authoredProblems(PERSON_V1.fields, { manager: { email: 'x' } }, () => null)).toEqual(['manager refers to a Definition version that can’t be found here.'])
  })
})

describe('What the information is, and how it stands', () => {
  it('keeps absent, empty, zero and No apart, and coerces nothing', () => {
    expect(valueOf(PERSON_V1.fields, { name: '', age: '0', subscribed: false, address: {} }, resolve)).toEqual({ name: '', age: 0, subscribed: false, address: {} })
    expect(valueOf(PERSON_V1.fields, { name: 'Ada' }, resolve)).toEqual({ name: 'Ada' }) // absent stays absent
    expect(valueOf(PERSON_V1.fields, { age: '12a' }, resolve)).toEqual({ age: '12a' }) // not a number: stays text, and validation says so
    expect(valueOf(PERSON_V1.fields, { age: '' }, resolve)).toEqual({ age: '' })
    expect(valueOf(PERSON_V1.fields, { age: ' 1.5 ' }, resolve)).toEqual({ age: 1.5 })
    expect(valueOf(PERSON_V1.fields, { manager: { email: 'a@b' } }, resolve)).toEqual({ manager: { email: 'a@b' } })
  })

  it('is unconfigured, then incomplete (with Orbit’s own words for what’s missing), then ready', () => {
    expect(exampleReadiness(undefined, resolve)).toEqual({ state: 'unconfigured' })
    const empty = exampleReadiness(config({}), resolve)
    expect(empty.state).toBe('incomplete')
    // Nothing given yet is incomplete, never a mistake: still needed, quietly
    expect(problemsOf(empty)).toEqual({ byPath: {}, list: [], needed: ['name', 'address'] })
    expect(standingWords(empty)).toEqual({ label: '2 still needed', tone: 'quiet' })
    const ready = exampleReadiness(config(COMPLETE), resolve)
    expect(ready).toMatchObject({ state: 'ready', data: { name: 'Ada', address: { street: 'Main street 1' } } })
    expect(standingWords(ready)).toEqual({ label: 'Complete', tone: 'ready' })
    expect(standingWords({ state: 'unconfigured' })).toEqual({ label: 'Choose a Definition', tone: 'quiet' })
  })

  it('takes empty text, zero and No as real values, and an absent optional property as fine', () => {
    expect(exampleReadiness(config({ name: '', age: '0', subscribed: false, address: { street: '' } }), resolve).state).toBe('ready')
    expect(exampleReadiness(config({ name: 'Ada', address: { street: 'x' } }), resolve).state).toBe('ready') // age, subscribed, city, manager left out
  })

  it('says what’s invalid, at its place, inside objects and references too', () => {
    const r = exampleReadiness(config({ name: 'Ada', age: '12a', address: { street: 'x' }, manager: {} }), resolve)
    const { byPath, list, needed } = problemsOf(r)
    expect(list).toEqual(['age should be a number, not text.'])
    expect(byPath).toEqual({ [JSON.stringify(['age'])]: 'age should be a number, not text.' }) // what's authored wrong, at its place
    expect(needed).toEqual(['manager › email']) // what's not given yet inside a given reference: still needed, not wrong
    expect(standingWords(r)).toEqual({ label: '1 thing to fix', tone: 'problem' }) // what's wrong comes first
    expect(exampleReadiness(config({ name: 'Ada', address: {} }), resolve).state).toBe('incomplete') // a required property inside a local object
  })

  it('is unavailable when its Definition version can’t be found here, another workspace’s included', () => {
    expect(exampleReadiness(config(COMPLETE), () => null)).toEqual({ state: 'unavailable', definition: { id: PERSON, version: 1 } })
    expect(standingWords({ state: 'unavailable', definition: { id: PERSON, version: 1 } }).tone).toBe('problem')
  })

  it('stays pinned: a newer version of its Definition changes nothing about it', () => {
    const c = config(COMPLETE, 1)
    expect(exampleReadiness(c, resolve)).toMatchObject({ state: 'ready', definition: { id: PERSON, version: 1 } })
    const PERSON_V3 = version(PERSON, 3, 'Person', [{ name: 'id', type: 'number' }])
    const later: Resolve = (ref) => [...VERSIONS, PERSON_V3].find((v) => v.id === ref.id && v.version === ref.version) ?? null
    expect(exampleReadiness(c, later)).toMatchObject({ state: 'ready', definition: { id: PERSON, version: 1 } })
  })

  it('never reads values authored for one version as another’s', () => {
    const r = exampleReadiness(config(COMPLETE, 2), resolve) // Person v1's values under Person v2
    expect(r).toMatchObject({ state: 'incomplete', mismatched: ['address isn’t one of its Definition’s properties.'] })
    expect(standingWords(r)).toEqual({ label: 'Doesn’t fit its Definition', tone: 'problem' })
    expect(hasAuthored(config({}))).toBe(false)
    expect(hasAuthored(config({ name: '' }))).toBe(true)
  })
})

describe('The Input in the graph: what it expects, and its sample (authored as Example data was)', () => {
  function graph(example?: ExampleConfig): WorkflowGraph {
    let g = addStep(emptyGraph(), { kind: 'input' }, ID(1), { x: 0, y: 0 })
    g = addStep(g, { kind: 'feature', feature: { id: 'orbit.console', version: 1 } }, ID(2), { x: 300, y: 0 })
    g = addStep(g, { kind: 'feature', feature: { id: 'orbit.console', version: 1 } }, ID(3), { x: 600, y: 0 })
    g = addStep(g, { kind: 'feature', feature: { id: 'orbit.transform', version: 1 } }, ID(4), { x: 900, y: 0 })
    g = addStep(g, { kind: 'feature', feature: { id: 'orbit.console', version: 1 } }, ID(5), { x: 1200, y: 0 })
    for (const [a, b] of [[1, 2], [2, 3], [3, 4], [4, 5]] as const) {
      const r = connect(g, { source: ID(a), target: ID(b) })
      if (!r.ok) throw new Error(r.reason)
      g = r.graph
    }
    return example ? configureInput(g, ID(1), { definition: example.definition, sample: example.values }) : g
  }

  it('reads an unconfigured Input, and every earlier draft (Example data included), exactly as they are', () => {
    const g = graph()
    expect(parseGraph(JSON.parse(JSON.stringify(g)))).toEqual({ graph: g })
    expect(g.steps[0]).toEqual({ id: ID(1), kind: 'input', position: { x: 0, y: 0 } })
    const earlier = { steps: [{ id: ID(1), kind: 'example', position: { x: 0, y: 0 }, example: config({ name: 'Ada' }) }], connections: [] }
    expect(parseGraph(JSON.parse(JSON.stringify(earlier)))).toEqual({ graph: earlier })
  })

  it('keeps a configuration exactly, and configuring keeps identity, place and connections', () => {
    const g = graph(config({ name: 'Ada', age: '12a', address: {} }))
    expect(parseGraph(JSON.parse(JSON.stringify(g)))).toEqual({ graph: g })
    expect(g.steps[0]).toEqual({ id: ID(1), kind: 'input', position: { x: 0, y: 0 }, definition: { id: PERSON, version: 1 }, sample: { name: 'Ada', age: '12a', address: {} } })
    expect(g.connections).toEqual(graph().connections)
    expect(configureInput(g, ID(1), {}).steps[0]).toEqual({ id: ID(1), kind: 'input', position: { x: 0, y: 0 } })
    expect(startDefinitions(g)).toEqual([{ id: PERSON, version: 1 }])
    expect(parseGraph({ steps: [{ id: ID(1), kind: 'example', position: { x: 0, y: 0 }, example: { definition: { id: PERSON, version: 1 }, values: { age: 12 } } }], connections: [] }))
      .toEqual({ problems: ['Step 1: its example values are kept as authored: text, yes or no, or properties.'] })
    expect(parseGraph({ steps: [{ id: ID(2), kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 0, y: 0 }, example: {} }], connections: [] }))
      .toEqual({ problems: ['Step 1 has something steps don’t have: example.'] })
  })

  it('compares drafts by what the example says, not the order it was written in', () => {
    const a = graph(config({ name: 'Ada', address: { street: 'x', city: 'y' } }))
    const b = graph(config({ address: { city: 'y', street: 'x' }, name: 'Ada' }))
    expect(canonicalGraph(a)).toBe(canonicalGraph(b))
    const draft = (g: WorkflowGraph) => ({ name: 'W', description: '', graph: g })
    expect(sameDraft(draft(a), draft(b))).toBe(true)
    expect(sameDraft(draft(a), draft(graph(config({ name: 'Ada ', address: { street: 'x', city: 'y' } }))))).toBe(false) // a space is authored
    expect(sameDraft(draft(a), draft(graph(config({ name: 'Ada', address: { street: 'x', city: 'y' } }, 2))))).toBe(false)
    expect(sameDraft(draft(a), draft(moveSteps(a, new Map([[ID(1), { x: 0, y: 0 }]]))))).toBe(true)
  })

  it('tells downstream steps what they would receive, by intention, never as evidence', () => {
    expect(incomingContract(graph(), ID(2))).toEqual({ kind: 'unknown', reason: 'unconfigured_input' })
    const g = graph(config({}))
    expect(incomingContract(g, ID(1))).toEqual({ kind: 'none' })
    expect(incomingContract(g, ID(2))).toEqual({ kind: 'known', definition: { id: PERSON, version: 1 }, from: ID(1) }) // even with nothing authored yet
    expect(incomingContract(g, ID(3))).toEqual({ kind: 'known', definition: { id: PERSON, version: 1 }, from: ID(1) }) // through a Console, unchanged
    expect(incomingContract(g, ID(4))).toEqual({ kind: 'known', definition: { id: PERSON, version: 1 }, from: ID(1) })
    expect(incomingContract(g, ID(5))).toEqual({ kind: 'unknown', reason: 'configured', from: ID(4) }) // a Transform's output isn't known
    // ...until it has applied a Mapping: then what that Mapping builds, as the server says.
    const BADGE = { id: '00000000-0000-4000-8000-0000000000bb', version: 2 }
    expect(incomingContract(g, ID(5), (id) => (id === ID(4) ? BADGE : null))).toEqual({ kind: 'known', definition: BADGE, from: ID(4) })
    const loose = addStep(addStep(emptyGraph(), { kind: 'feature', feature: { id: 'orbit.console', version: 1 } }, ID(7), { x: 0, y: 0 }), { kind: 'feature', feature: { id: 'orbit.console', version: 1 } }, ID(8), { x: 300, y: 0 })
    const linked = connect(loose, { source: ID(7), target: ID(8) })
    if (!linked.ok) throw new Error('not linked')
    expect(incomingContract(linked.graph, ID(8))).toEqual({ kind: 'unknown', reason: 'nothing_before' })
  })

  it('shows what it expects on the card, asks until it knows, and says its sample apart, quietly', () => {
    const look = { resolve, label: (r: { id: string; version: number }) => `${resolve(r)?.name ?? 'Unknown'} · v${r.version}`, appearance: () => null }
    expect(stepCard(graph(), graph().steps[0]!, look)).toMatchObject({ note: 'What are we starting with?', tone: 'quiet', contract: null })
    expect(stepCard(graph(config({})), graph(config({})).steps[0]!, look)).toMatchObject({ note: 'Given each time it runs', tone: 'ready', contract: { label: 'Person · v1' }, detail: null })
    // A sample, complete or not, never changes how the Input stands: it's illustrative.
    expect(stepCard(graph(config({ age: '1e3' })), graph(config({ age: '1e3' })).steps[0]!, look)).toMatchObject({ note: 'Given each time it runs', tone: 'ready', detail: 'With a sample' })
    const gone = configureInput(graph(), ID(1), { definition: { id: ID(77), version: 1 } })
    expect(stepCard(gone, gone.steps[0]!, look)).toMatchObject({ note: 'Its Definition can’t be found here', tone: 'problem' })
    expect(stepCard(graph(config(COMPLETE)), graph(config(COMPLETE)).steps[1]!, look)).toMatchObject({ note: 'Nothing to set up', tone: 'quiet', contract: null }) // a Console: pass-through, nothing to configure
  })
})

describe('Editing example information', () => {
  it('lays the exact contract out, references resolved, and changes one place at a time without touching what it’s given', () => {
    const fields = exampleFields(PERSON_V1.fields, resolve)
    expect(fields.map((f) => [f.name, f.kind, f.optional])).toEqual([['name', 'value', false], ['age', 'value', true], ['subscribed', 'value', true], ['address', 'object', false], ['manager', 'reference', true]])
    expect(fields[4]!.children.map((c) => c.path)).toEqual([['manager', 'email']])
    const before: AuthoredObject = { name: 'Ada' }
    const after = setAuthored(before, ['address', 'street'], 'Main street')
    expect(after).toEqual({ name: 'Ada', address: { street: 'Main street' } })
    expect(before).toEqual({ name: 'Ada' })
    expect(authoredAt(after, ['address', 'street'])).toBe('Main street')
    expect(authoredAt(after, ['address', 'city'])).toBeUndefined()
    expect(leaveOut(after, ['address', 'street'])).toEqual({ name: 'Ada', address: {} })
    expect(leaveOut(after, ['address'])).toEqual({ name: 'Ada' })
    expect(after).toEqual({ name: 'Ada', address: { street: 'Main street' } })
  })

  it('never invents a value: giving starts empty, or with the person’s own choice', () => {
    const [name, age, subscribed, address] = exampleFields(PERSON_V1.fields, resolve)
    expect([givenValue(name!), givenValue(age!), givenValue(address!)]).toEqual(['', '', {}])
    expect([givenValue(subscribed!, true), givenValue(subscribed!, false)]).toEqual([true, false])
  })
})

describe('Authoring a number', () => {
  const ACCEPTED: [string, number][] = [['42', 42], ['-7', -7], ['0', 0], ['-0', 0], ['3.5', 3.5], ['-0.25', -0.25], ['007', 7], [' 12 ', 12], ['\t1.5\n', 1.5]]
  const REFUSED = ['', '   ', '1e3', '1E3', '-1e-3', '0x10', '0b1', '0o7', 'Infinity', '-Infinity', 'NaN', '+5', '.5', '5.', '-.5', '1,5', '1 000', '1_000', '12a', '--1', '١٢', '9'.repeat(400)]

  it('accepts ordinary decimal notation only: integers, negatives, decimal fractions and zero', () => {
    for (const [text, value] of ACCEPTED) expect(numberFromText(text), text).toBe(value)
    expect(Object.is(numberFromText('-0'), 0)).toBe(true) // never -0
    for (const text of REFUSED) expect(numberFromText(text), text).toBeNull()
  })

  it('is one rule for the Definition Preview and Example data, and keeps refused text exactly as typed', () => {
    const fields: Field[] = [{ name: 'n', type: 'number' }]
    const nodes = [{ id: '1', name: 'n', kind: 'value' as const, type: 'number' as const, optional: false, path: ['n'], children: [] }]
    const preview = (text: string) => exampleData(nodes, { 1: { given: true, value: text, edited: true, type: 'number', raw: false } } satisfies ExampleEntries)
    for (const text of [...ACCEPTED.map(([t]) => t), ...REFUSED]) {
      expect(valueOf(fields, { n: text }, resolve), text).toEqual(preview(text))
      if (numberFromText(text) === null) expect(valueOf(fields, { n: text }, resolve), text).toEqual({ n: text }) // never tidied
    }
  })

  it('judges refused text as authored wrong, an empty number as still needed, and leaves the Number contract alone', () => {
    const wrong = exampleReadiness(config({ ...COMPLETE, age: '1e3' }), resolve)
    expect(problemsOf(wrong)).toEqual({ byPath: { [JSON.stringify(['age'])]: 'age should be a number, not text.' }, list: ['age should be a number, not text.'], needed: [] })
    expect(exampleReadiness(config({ ...COMPLETE, age: ' ' }), resolve)).toMatchObject({ state: 'incomplete', invalid: [], pending: [{ path: ['age'] }] })
    expect(exampleReadiness(config({ ...COMPLETE, age: '-0.5' }), resolve)).toMatchObject({ state: 'ready', data: { age: -0.5 } })
    // The parsed graph keeps what was typed; nothing is coerced on the way in or out.
    const g = configureInput(addStep(emptyGraph(), { kind: 'input' }, ID(1), { x: 0, y: 0 }), ID(1), { definition: { id: PERSON, version: 1 }, sample: { age: '0x10' } })
    expect(parseGraph(JSON.parse(JSON.stringify(g)))).toEqual({ graph: g })
  })
})

describe('Authoring required and optional properties', () => {
  const FORM = version(ID(90), 1, 'Form', [
    { name: 'title', type: 'string' },
    { name: 'count', type: 'number' },
    { name: 'active', type: 'boolean' },
    { name: 'note', type: 'string', optional: true },
    { name: 'prefs', type: 'object', fields: [{ name: 'theme', type: 'string', optional: true }] },
    { name: 'home', type: 'object', fields: [{ name: 'street', type: 'string' }, { name: 'geo', type: 'object', fields: [{ name: 'lat', type: 'number' }] }] },
    { name: 'extra', type: 'object', optional: true, fields: [{ name: 'code', type: 'string' }] },
  ])
  const fields = exampleFields(FORM.fields, resolve)
  const f = (...path: string[]) => fieldAt(fields, path)!
  const form = (values: AuthoredObject): ExampleConfig => ({ definition: { id: ID(90), version: 1 }, values })
  const formResolve: Resolve = (ref) => (ref.id === ID(90) ? FORM : resolve(ref))

  it('shows required boxes and choices without putting anything in the information', () => {
    const values: AuthoredObject = Object.freeze({})
    expect(fields.map((x) => presenceAt(values, x))).toEqual(['absent', 'absent', 'absent', 'absent', 'absent', 'absent', 'absent'])
    expect(presenceAt(values, f('home', 'geo', 'lat'))).toBe('absent')
    expect(values).toEqual({}) // laying it out, and asking how it stands, changes nothing
    const untouched = exampleReadiness(form(values), formResolve)
    expect(untouched).toMatchObject({ state: 'incomplete', invalid: [] }) // untouched is incomplete, never a mistake
    expect(problemsOf(untouched).needed).toEqual(['title', 'count', 'active', 'prefs', 'home'])
    expect(standingWords(untouched)).toEqual({ label: '5 still needed', tone: 'quiet' })
    // Opening the panel emits nothing: the sample changes only from set() and Remove the sample, which only an action calls.
    const panel = readFileSync(join(__dirname, '..', 'app/workflows/SamplePanel.vue'), 'utf8')
    expect(panel.match(/emit\('change'/g)).toHaveLength(2)
    expect(panel).not.toMatch(/watch\(|onMounted\([^)]*set\(/)
  })

  it('keeps absent, explicit empty text, zero and No apart', () => {
    // An empty required box is not given; an optional one, once included, holds empty text.
    expect([typedValue(f('title'), ''), typedValue(f('title'), 'Hi'), typedValue(f('count'), ''), typedValue(f('note'), '')]).toEqual([undefined, 'Hi', undefined, ''])
    let v: AuthoredObject = {}
    v = setAuthored(v, ['title'], '') // Give empty text, deliberately
    v = setAuthored(v, ['count'], '0')
    v = setAuthored(v, ['active'], false)
    expect([presenceAt(v, f('title')), presenceAt(v, f('count')), presenceAt(v, f('active'))]).toEqual(['empty', 'given', 'given'])
    expect(valueOf(FORM.fields, v, formResolve)).toEqual({ title: '', count: 0, active: false })
    expect(problemsOf(exampleReadiness(form(v), formResolve)).needed).toEqual(['prefs', 'home'])
    // Clear leaves each out again: absent, not empty, zero or No.
    for (const name of ['title', 'count', 'active']) v = clearPlace(fields, v, [name])
    expect(v).toEqual({})
  })

  it('gives a required object when something inside it is, and not given again once emptied', () => {
    let v = setAuthored({}, ['home', 'geo', 'lat'], '5')
    expect(v).toEqual({ home: { geo: { lat: '5' } } })
    expect(clearPlace(fields, v, ['home', 'geo', 'lat'])).toEqual({}) // back to before anything was typed
    v = setAuthored(v, ['home', 'street'], 'Main street 1')
    expect(clearPlace(fields, v, ['home', 'geo', 'lat'])).toEqual({ home: { street: 'Main street 1' } })
    expect(valueOf(FORM.fields, v, formResolve)).toEqual({ home: { street: 'Main street 1', geo: { lat: 5 } } })
  })

  it('keeps a deliberately empty object where that is complete, and an optional property’s own inclusion', () => {
    expect([completeWhenEmpty(f('prefs')), completeWhenEmpty(f('home')), completeWhenEmpty(f('extra'))]).toEqual([true, false, false])
    const prefs = setAuthored({}, ['prefs'], {}) // Give it with nothing inside
    expect(presenceAt(prefs, f('prefs'))).toBe('empty')
    expect(clearPlace(fields, setAuthored(prefs, ['prefs', 'theme'], 'dark'), ['prefs', 'theme'])).toEqual({ prefs: {} })
    expect(clearPlace(fields, prefs, ['prefs'])).toEqual({})
    // An optional object stays included (its switch decides), whatever is cleared inside it.
    const extra = setAuthored(setAuthored({}, ['extra'], {}), ['extra', 'code'], 'A1')
    expect(typedValue(f('extra', 'code'), '')).toBeUndefined()
    expect(clearPlace(fields, extra, ['extra', 'code'])).toEqual({ extra: {} })
    expect(problemsOf(exampleReadiness(form({ extra: {} }), formResolve)).needed).toContain('extra › code')
  })
})
