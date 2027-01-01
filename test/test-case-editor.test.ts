// Mission 9.3.2: writing a Test case. Reading JSON exactly; what an expectation can be (only what Orbit's
// boundary can say); Fields and JSON over one Value without losing or reinterpreting anything; guidance
// from the boundary's own acceptance; and the editor's draft (dirty, ready, stale, kept edits). What a
// browser shows is checked by hand (the PR's QA).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { acceptValue } from '../shared/features/acceptance'
import type { DefinitionVersion, Field, Resolve } from '../shared/features/definitions'
import { canonicalJson, exactnessProblems, readJsonExactly } from '../shared/features/exactJson'
import { TEST_VALUE_BOUNDS, expectationFrom, expectationWords, parseExpectation, parseTestCaseContent, sameTestCase, testCaseNameProblem } from '../shared/features/testCases'
import { acceptValue as boundaryAccept } from '../server/execution/run'
import type { TestCaseDetail } from '../server/utils/testCases'
import { createTestCaseEditor, fieldsView, formatValue, guidanceFor, inContractOrder, valueSummary, withFields } from '../app/testCases/testCaseEditor'
import { exampleFields } from '../app/workflows/exampleEditor'
import { SUGGESTED_VALUES_NOTE, inputChangeWords, suggestedWords, suggestionChipWords } from '../app/testCases/suggestionWords'

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const WS = '00000000-0000-4000-8000-0000000000aa'
const PERSON = { id: '10000000-0000-4000-8000-000000000001', version: 1 }
const FIELDS: Field[] = [
  { name: 'firstName', type: 'string' },
  { name: 'age', type: 'number' },
  { name: 'active', type: 'boolean', optional: true },
  { name: 'contact', type: 'object', fields: [{ name: 'email', type: 'string' }] },
]
const VERSION: DefinitionVersion = { id: PERSON.id, version: 1, name: 'Person', workspaceId: WS, fields: FIELDS }
const resolve: Resolve = (ref) => (ref.id === PERSON.id && ref.version === 1 ? VERSION : null)
const layout = exampleFields(FIELDS, resolve)
const NUL = String.fromCharCode(0)
const LONE = String.fromCharCode(0xd800)

describe('Reading JSON exactly', () => {
  const read = (text: string) => readJsonExactly(text, TEST_VALUE_BOUNDS)

  it('reads any JSON as the Value it is: objects, lists, text, numbers, yes or no, null', () => {
    expect(read('{"a": [1, "two", true, null, {"b": -3.5e2}]}')).toEqual({ ok: true, value: { a: [1, 'two', true, null, { b: -350 }] } })
    for (const [text, value] of [['null', null], ['"Ada"', 'Ada'], ['42', 42], ['[]', []], ['  {}  ', {}]] as const) expect(read(text)).toEqual({ ok: true, value })
    expect(read('{"__proto__": 1}')).toMatchObject({ ok: true, value: JSON.parse('{"__proto__": 1}') }) // a key like any other
    expect(Object.keys((read('{"__proto__": 1}') as { value: object }).value)).toEqual(['__proto__'])
  })

  it('says where text stops being JSON, and never turns it into anything', () => {
    expect(read('')).toMatchObject({ ok: false, kind: 'not_json' })
    expect(read('{ "a": 1, ')).toMatchObject({ ok: false, kind: 'not_json', problems: [{ line: 1, column: 11 }] })
    expect(read('{\n  "a": tru\n}')).toMatchObject({ ok: false, kind: 'not_json', problems: [{ line: 2 }] })
    expect(read("{'a': 1}")).toMatchObject({ ok: false, kind: 'not_json' })
    expect(read('{"a": 1} {}')).toMatchObject({ ok: false, kind: 'not_json' })
    expect(read('01')).toMatchObject({ ok: false, kind: 'not_json' })
  })

  it('holds back JSON Orbit would read or keep differently: a key twice, inexact numbers, -0, text jsonb can’t store', () => {
    expect(read('{"a": 1, "a": 2}')).toMatchObject({ ok: false, kind: 'not_exact', problems: [{ path: ['a'], message: expect.stringContaining('twice') }] })
    expect(read('{"n": 12345678901234567890}')).toMatchObject({ ok: false, kind: 'not_exact', problems: [{ path: ['n'] }] })
    expect(read('{"n": 0.1000000000000000000001}')).toMatchObject({ ok: false, kind: 'not_exact' })
    expect(read('{"n": 1e400}')).toMatchObject({ ok: false, kind: 'not_exact' })
    expect(read('{"n": -0}')).toMatchObject({ ok: false, kind: 'not_exact', problems: [{ message: '-0 would be kept as 0.' }] })
    expect(read('{"t": "a\\u0000b"}')).toMatchObject({ ok: false, kind: 'not_exact' })
    expect(read('{"t": "\\ud800"}')).toMatchObject({ ok: false, kind: 'not_exact' })
    expect(read('{"\\u0000": 1}')).toMatchObject({ ok: false, kind: 'not_exact' })
    // Numbers that are exactly what they say, however they're written, are fine.
    for (const n of ['1.50', '15e-1', '1E2', '0.1', '-7', '9007199254740991', '5e-324']) expect(read(`{"n": ${n}}`), n).toMatchObject({ ok: true })
    expect(read('{"t": "😀 \\ud83d\\ude00"}')).toMatchObject({ ok: true }) // a whole character, escaped or not
  })

  it('is bounded: too much text, or nesting too deep, is refused before or while reading', () => {
    expect(readJsonExactly(`"${'x'.repeat(300 * 1024)}"`, TEST_VALUE_BOUNDS)).toMatchObject({ ok: false, kind: 'too_large' })
    expect(readJsonExactly('['.repeat(65) + ']'.repeat(65), TEST_VALUE_BOUNDS)).toMatchObject({ ok: false, kind: 'too_large' })
    expect(readJsonExactly('['.repeat(64) + ']'.repeat(64), TEST_VALUE_BOUNDS)).toMatchObject({ ok: true })
    expect(readJsonExactly('['.repeat(100_000), TEST_VALUE_BOUNDS)).toMatchObject({ ok: false }) // never a stack overflow
  })

  it('checks Values made in Orbit the same way, and compares Values whatever their keys’ order', () => {
    expect(exactnessProblems({ a: -0 }, TEST_VALUE_BOUNDS)).toMatchObject({ kind: 'not_exact' })
    expect(exactnessProblems({ a: `x${NUL}` }, TEST_VALUE_BOUNDS)).toMatchObject({ kind: 'not_exact' })
    expect(exactnessProblems({ a: LONE }, TEST_VALUE_BOUNDS)).toMatchObject({ kind: 'not_exact' })
    expect(exactnessProblems({ a: Number.NaN }, TEST_VALUE_BOUNDS)).toMatchObject({ kind: 'not_exact' })
    expect(exactnessProblems(null, TEST_VALUE_BOUNDS)).toBeNull()
    expect(exactnessProblems({ a: [1, 'x', null, { b: true }] }, TEST_VALUE_BOUNDS)).toBeNull()
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }))
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]))
  })
})

describe('What a Test case can hold', () => {
  it('a name of 1 to 64 characters, said like the rest of Orbit', () => {
    expect(testCaseNameProblem('  ')).toContain('Say what you’re testing')
    expect(testCaseNameProblem('x'.repeat(65))).toContain('64')
    expect(testCaseNameProblem('😀'.repeat(64))).toBeNull()
    expect(testCaseNameProblem('Two\nlines')).toContain('characters')
  })

  it('an expectation Orbit’s boundary could meet, and nothing else', () => {
    expect(parseExpectation({ kind: 'succeeds' })).toEqual({ ok: true, value: { kind: 'succeeds' } })
    expect(parseExpectation({ kind: 'refused', reason: 'too_large', limit: 'properties' })).toMatchObject({ ok: true })
    expect(parseExpectation({ kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }, { problem: 'not_an_object', path: [] }] })).toMatchObject({ ok: true })
    for (const bad of [null, { kind: null }, { kind: 'refused', reason: 'not_found' }, { kind: 'refused', reason: 'invalid_contract' }, { kind: 'refused', reason: 'stale_contract' },
      { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'format', path: ['email'] }] },
      { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['a'] }, { problem: 'missing', path: ['a'] }] },
      { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'not_an_object', path: ['a'] }] }]) {
      expect(parseExpectation(bad), JSON.stringify(bad)).toMatchObject({ ok: false })
    }
  })

  it('the same revision whatever the spaces around its name or its Value’s key order; a different expectation is different', () => {
    const a = { name: 'X', input: { definition: PERSON, value: { a: 1, b: 2 } }, expectation: { kind: 'succeeds' } } as const
    expect(sameTestCase(a, { ...a, name: ' X ', input: { definition: PERSON, value: { b: 2, a: 1 } } })).toBe(true)
    expect(sameTestCase(a, { ...a, expectation: { kind: 'refused', reason: 'too_large', limit: 'text' } })).toBe(false)
    expect(parseTestCaseContent({ name: 'X', input: { definition: PERSON, value: null }, expectation: { kind: 'succeeds' } })).toMatchObject({ ok: true, value: { input: { value: null } } })
  })

  it('“Expect these reasons” takes the boundary’s own reasons, exactly, and only those a Test case can expect', () => {
    const refused = acceptValue(PERSON, { age: '12', nickname: 'A' }, resolve)
    expect(refused.ok).toBe(false)
    const expected = expectationFrom(!refused.ok ? refused.rejection : null)
    expect(expected).toEqual({ kind: 'refused', reason: 'invalid_value', issues: [
      { problem: 'missing', path: ['firstName'] }, { problem: 'wrong_type', path: ['age'] }, { problem: 'missing', path: ['contact'] }, { problem: 'unexpected', path: ['nickname'] },
    ] })
    expect(parseExpectation(expected)).toMatchObject({ ok: true })
    expect(expectationFrom({ reason: 'not_found' })).toBeNull()
    expect(expectationWords(expected!)).toBe('Expects a refusal for 4 reasons')
    expect(expectationWords({ kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['contact', 'email'] }] })).toBe('Expects a refusal: contact › email is missing')
    // The guidance is the boundary's own function, wherever it's called from.
    expect(boundaryAccept).toBe(acceptValue)
    expect(guidanceFor(PERSON, { readable: true, value: { firstName: 'Ada', age: 3, contact: { email: 'e' } } }, resolve)).toEqual({ accepted: true })
    expect(guidanceFor(PERSON, { readable: false }, resolve)).toBeNull()
  })
})

describe('Fields and JSON over one Value', () => {
  it('lets Fields edit exactly what goes through them and back unchanged', () => {
    const value = { firstName: 'Ada', age: 41, active: false, contact: { email: 'a@b.c' } }
    const view = fieldsView(value, layout)
    expect(view).toEqual({ ok: true, authored: { firstName: 'Ada', age: '41', active: false, contact: { email: 'a@b.c' } }, locked: {}, extra: [] })
    if (!view.ok) return
    expect(withFields(value, layout, view.authored, view.locked)).toEqual(value) // through Fields and back: the same Value
  })

  it('never reinterprets: text that reads as a number, null, lists and the wrong kind stay as they are, shown as only in JSON', () => {
    const value = { firstName: 7, age: '12', active: null, contact: ['x'], nickname: 'A' }
    const view = fieldsView(value, layout)
    if (!view.ok) throw new Error('expected a view')
    expect(Object.keys(view.locked).sort()).toHaveLength(4)
    expect(Object.values(view.locked).join('|')).toContain('Text that reads as a number (“12”)')
    expect(view.extra).toEqual([{ path: ['nickname'], kind: 'text' }])
    expect(view.authored).toEqual({})
    // Editing something else in Fields keeps every one of them exactly.
    expect(withFields(value, layout, { ...view.authored }, view.locked)).toEqual(value)
    // Text in a number's place that isn't a number is editable as the text it is (deliberately wrong, and saved so).
    const wrong = fieldsView({ age: '12a' }, layout)
    expect(wrong).toMatchObject({ ok: true, authored: { age: '12a' }, locked: {} })
    expect(withFields({ age: '12a' }, layout, { age: '12a' }, {})).toEqual({ age: '12a' })
    // A number only JSON writes exactly (1e21) stays a number, untouched.
    expect(fieldsView({ age: 1e21 }, layout)).toMatchObject({ ok: true, authored: {}, locked: { [JSON.stringify(['age'])]: expect.stringContaining('1e+21') } })
  })

  it('says a Value that isn’t an object can only be shown as JSON', () => {
    for (const v of [null, [], 'text', 3]) expect(fieldsView(v, layout)).toMatchObject({ ok: false, why: expect.stringContaining('only JSON can show it') })
  })

  it('shows JSON in the Definition’s own order (presentation only: nothing added or taken away)', () => {
    const value = { nickname: 'A', contact: { email: 'e' }, age: 1, firstName: 'Ada' }
    expect(Object.keys(inContractOrder(value, FIELDS, resolve) as object)).toEqual(['firstName', 'age', 'contact', 'nickname'])
    expect(JSON.parse(formatValue(value, FIELDS, resolve))).toEqual(value)
  })
})

describe('The editor’s draft', () => {
  const detail = (over: Partial<TestCaseDetail['current']> = {}): TestCaseDetail => ({
    id: 't', workflowId: 'w', createdAt: '', createdBy: { you: true, name: 'Mia' }, mayEdit: true,
    current: { revision: 2, name: 'No first name', input: { definition: PERSON, value: { age: 31 } }, expectation: { kind: 'succeeds' }, author: { you: true, name: 'Mia' }, createdAt: '', ...over },
  })
  const editorFor = (saved: TestCaseDetail | null, save: (r: unknown) => Promise<{ changed: boolean; testCase: TestCaseDetail }> = async () => { throw new Error('never') }) =>
    createTestCaseEditor({ saved, start: { definition: PERSON, value: {} }, mayEdit: true, format: (v) => JSON.stringify(v, null, 2), create: async () => detail(), save })

  it('starts as saved with nothing to save; a new one starts with what the Input expects, an empty object, and success expected', () => {
    const e = editorFor(detail())
    expect([e.dirty.value, e.ready.value]).toEqual([false, false])
    const fresh = editorFor(null)
    expect([fresh.definition.value, fresh.value.value, fresh.expectation.value]).toEqual([PERSON, {}, { kind: 'succeeds' }])
    expect(fresh.ready.value).toBe(false) // no name yet
    fresh.setName('Something')
    expect(fresh.ready.value).toBe(true)
  })

  it('keeps unreadable JSON as typed: something to lose, never saved, and Fields wait until it’s a Value', () => {
    const e = editorFor(detail())
    e.showJson()
    e.editJson('{ "age": ')
    expect([e.dirty.value, e.ready.value, e.current.value.readable]).toEqual([true, false, false])
    expect(e.problems.value.join(' ')).toContain('It ends before its value does.')
    expect(e.showFields()).toBe(false)
    expect(e.mode.value).toBe('json')
    expect(e.jsonText.value).toBe('{ "age": ')
    e.editJson('{ "age": "thirty" }')
    expect([e.current.value.readable, e.ready.value, e.value.value]).toEqual([true, true, { age: 'thirty' }])
    expect(e.showFields()).toBe(true)
  })

  it('never changes the expectation to match the Value, nor the Value to match the expectation', () => {
    const e = editorFor(detail())
    e.setValue({})
    expect(e.expectation.value).toEqual({ kind: 'succeeds' })
    e.setExpectation({ kind: 'refused', reason: 'too_large', limit: 'text' })
    expect(e.value.value).toEqual({})
  })

  it('saves from the revision it started at; a stale save keeps every edit and says which revision is latest', async () => {
    const sent: unknown[] = []
    const ok = editorFor(detail(), async (r) => { sent.push(r); return { changed: true, testCase: detail({ revision: 3, name: 'Renamed' }) } })
    ok.setName('  Renamed ')
    expect(await ok.submit()).toMatchObject({ current: { revision: 3 } })
    expect(sent).toEqual([{ basedOn: 2, name: 'Renamed', input: { definition: PERSON, value: { age: 31 } }, expectation: { kind: 'succeeds' } }])
    expect(ok.dirty.value).toBe(false)
    const stale = editorFor(detail(), async () => { throw Object.assign(new Error('409'), { statusCode: 409, data: { data: { reason: 'stale', latest: 5, problems: ['Revision 5 was saved.'] } } }) })
    stale.setName('Mine')
    expect(await stale.submit()).toBeNull()
    expect([stale.stale.value, stale.name.value, stale.ready.value, stale.shown.value]).toEqual([5, 'Mine', false, ['Revision 5 was saved.']])
  })

  it('starts from a suggestion exactly as suggested: nothing to lose yet, and ready to add as it is', async () => {
    const MISSING = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] } as const
    const sent: unknown[] = []
    const e = createTestCaseEditor({
      saved: null, start: { definition: PERSON, value: { age: 31 }, name: 'A newcomer without a first name', expectation: MISSING }, mayEdit: true,
      format: (v) => JSON.stringify(v), create: async (r) => { sent.push(r); return detail() }, save: async () => { throw new Error('never') },
    })
    expect([e.name.value, e.definition.value, e.value.value, e.expectation.value]).toEqual(['A newcomer without a first name', PERSON, { age: 31 }, MISSING])
    expect([e.dirty.value, e.ready.value]).toEqual([false, true]) // leaving loses nothing; adding it unchanged is fine
    e.setName('Changed')
    expect(e.dirty.value).toBe(true)
    await e.submit()
    expect(sent).toEqual([{ name: 'Changed', input: { definition: PERSON, value: { age: 31 } }, expectation: MISSING }]) // what the person sends, changed
  })

  it('holds the Value as plain JSON (never a reactive proxy the boundary’s own copy couldn’t take)', () => {
    const e = editorFor(detail())
    e.setValue({ firstName: 'Ada', age: 3, contact: { email: 'e' } })
    expect(() => structuredClone(e.value.value)).not.toThrow()
    expect(guidanceFor(PERSON, e.current.value, resolve)).toEqual({ accepted: true })
  })
})

describe('Suggestions, in words', () => {
  const label = (r: { id: string; version: number }) => `Person · v${r.version}`
  it('says who suggested it and that it isn’t a Test case yet, and asks for its Values to be checked: never claims they’re illustrative', () => {
    expect(suggestedWords('Claude', '2026-12-22T10:15:00Z')).toBe('Claude suggested this on 22 Dec 2026, 10:15 UTC. It isn’t in the Test suite, and nothing has run, until you add it.')
    expect(SUGGESTED_VALUES_NOTE).toMatch(/^Check these Values before you add it to the suite/)
    expect(SUGGESTED_VALUES_NOTE).toMatch(/kept in every revision and visible to everyone in this workspace/)
    expect(`${SUGGESTED_VALUES_NOTE} ${suggestedWords('Claude', '2026-12-22T10:15:00Z')}`).not.toMatch(/(is|are) illustrative/i)
    expect([suggestionChipWords(1), suggestionChipWords(3)]).toEqual(['1 suggestion', '3 suggestions'])
  })
  it('explains a change to the Workflow’s Input since it was suggested, then and now, and that the suggestion keeps what it was suggested with', () => {
    const v1 = { id: 'p', version: 1 }
    const v2 = { id: 'p', version: 2 }
    expect(inputChangeWords({ then: v1, now: v2 }, v1, label)).toBe('When this was suggested, the Workflow started with Person · v1. It now starts with Person · v2. The suggestion still gives Person · v1, as it was suggested: change it in the Value drawer if it should give another.')
    expect(inputChangeWords({ then: null, now: v2 }, v1, label)).toMatch(/^When this was suggested, the Workflow had no Definition for its Input. It now starts with Person · v2./)
    expect(inputChangeWords({ then: v1, now: null }, v1, label)).toMatch(/Its Input now has no Definition./)
  })
})

describe('What the editor says of a Test case, briefly', () => {
  const fields = [
    { name: 'name', kind: 'value', type: 'string', optional: false, path: ['name'], children: [] },
    { name: 'age', kind: 'value', type: 'number', optional: true, path: ['age'], children: [] },
  ] as const
  it('words an expectation as what the person expects, never as an outcome', () => {
    expect(expectationWords({ kind: 'succeeds' })).toBe('Expects success')
    expect(expectationWords({ kind: 'refused', reason: 'too_large', limit: 'text' })).toBe('Expects a refusal: its text is too long')
  })
  it('summarises a Value of any size by its first properties: the Definition’s own first, then the rest by name', () => {
    const big: Record<string, unknown> = { zeta: 1, name: 'Ada', alpha: [1, 2], age: 36 }
    for (let i = 0; i < 500; i++) big[`extra${i}`] = { deep: { er: i } }
    const s = valueSummary(big, fields as never)
    expect(s).toEqual({ kind: 'object', total: 504, shown: [
      { name: 'name', words: '"Ada"' }, { name: 'age', words: '36' }, { name: 'alpha', words: 'a list of 2' }, { name: 'extra0', words: '1 property' },
    ] })
  })
  it('shortens long text, keeps what can’t be seen visible, and says when a Value isn’t an object', () => {
    const s = valueSummary({ name: 'x'.repeat(100) + '\n' }, fields as never)
    expect(s.kind === 'object' && s.shown[0]!.words).toBe(`"${'x'.repeat(48)}"…`)
    expect(valueSummary({ name: 'a\tb' }, [] as never)).toMatchObject({ shown: [{ words: '"a\\tb"' }] })
    expect(valueSummary([1], [] as never)).toEqual({ kind: 'other', words: 'A list, not an object' })
    expect(valueSummary({}, [] as never)).toEqual({ kind: 'object', total: 0, shown: [] })
  })
})

describe('The places and pages, as built', () => {
  const editor = source('app/testCases/TestCaseEditor.vue')
  const suite = source('app/pages/w/[id]/workflows/[workflowId]/tests/index.vue')
  const header = source('app/workflows/WorkflowPlaceHeader.vue')
  const drawer = source('app/testCases/TestValueDrawer.vue')

  it('asks the three questions and says what test data is; the editor itself runs nothing (its results run apart, M9.3.3)', () => {
    for (const q of ['What are we testing?', 'What are we giving it?', 'What should happen?']) expect(editor).toContain(q)
    expect(editor).toContain('{{ TEST_DATA_NOTE }}')
    expect(suite).toContain('TEST_DATA_NOTE')
    // Writing never runs: running is TestCaseResults' (beside the editor) and the suite's own toolbar.
    expect(editor).not.toMatch(/\/runs|\$fetch[^\n]*runs/)
    expect(editor).toContain('<TestCaseResults')
    for (const file of [editor, suite]) expect(file.slice(file.indexOf('<template>'))).not.toMatch(/Publish|Test, then run/i)
  })

  it('offers “Expect these reasons” only as the person’s own action, and the sample only when asked', () => {
    expect(editor).toMatch(/data-expect-these @click="editor\.setExpectation\(offered!\)"/)
    expect(drawer).toMatch(/data-test-case-copy-sample @click="askSample"/)
    expect(source('app/testCases/testCaseEditor.ts')).not.toMatch(/setExpectation\([^)]*guidance/)
  })

  it('reuses the shared pieces: PageActions, .page-columns, the Definition’s own form, one list of runs', () => {
    expect(editor).toContain('<PageActions>')
    expect(editor).toContain('<div class="page-columns">')
    expect(drawer).toMatch(/<ExampleValues [^>]* flat \/>/)
    expect(drawer).toMatch(/<ExampleValues [^>]*:locked="view\.locked"/)
    expect(source('app/pages/w/[id]/workflows/[workflowId]/executions.vue')).toContain('<ExecutionsList')
    expect(source('app/pages/w/[id]/executions/index.vue')).toContain('<ExecutionsList')
  })

  it('gives writing a Test case its full attention: quiet context and the way back, never the Workflow’s header', () => {
    for (const page of ['new.vue', '[testCaseId].vue']) {
      const file = source(`app/pages/w/[id]/workflows/[workflowId]/tests/${page}`)
      expect(file, page).toContain('<FocusedContext :back="testSuitePath(ws.id, id)" back-label="Back to its Test suite"')
      expect(file, page).not.toContain('WorkflowPlaceHeader')
    }
    // The three authored answers on one surface; Orbit's judgement beside it, apart from them.
    expect(editor).toMatch(/data-test-case-surface[\s\S]*data-test-case-name[\s\S]*data-test-case-input[\s\S]*<ExpectationEditor[\s\S]*data-test-case-side[\s\S]*data-test-case-guidance/)
  })

  it('keeps the editor compact however large the Input is: a summary, and a drawer that edits the same unsaved Value and saves nothing', () => {
    expect(editor).toContain('data-test-value-summary')
    expect(editor).toContain('valueSummary(value.value, layout.value)')
    expect(editor).not.toContain('<ExampleValues')
    expect(editor).not.toContain('data-value-json-text')
    // The drawer is given the editor itself: no copy of the Value to lose on closing, unfinished JSON included.
    expect(editor).toMatch(/<TestValueDrawer[^>]*:editor="editor"/)
    // Outside the form: Enter in a field there can't submit it.
    expect(editor.indexOf('<TestValueDrawer')).toBeGreaterThan(editor.indexOf('</form>'))
    expect(drawer).toContain('const { definition, value, mode, jsonText, jsonRead, current, valueProblems } = props.editor')
    expect(drawer).not.toMatch(/\$fetch|submit\(|emit\('saved'/)
    expect(drawer).toContain('data-test-case-choose-definition')
    expect(drawer).toContain('data-value-json-text')
    expect(drawer).toContain('class="surface-drawer"')
  })

  it('moves between a Workflow’s places by address, saying which is current; the Designer is entered from there', () => {
    expect(header).toContain(':aria-current="current === p.key ? \'page\' : undefined"')
    for (const place of ['Overview', 'Test suite', 'Executions']) expect(header).toContain(`label: '${place}'`)
    expect(header).toContain(':to="designerPath(workspaceId, workflow.id)"')
  })

  it('keeps the Workflow’s actions the same in every place: the pencil and Open Designer primary; nothing of a place’s own (Run is its Executions’)', () => {
    expect(header).not.toMatch(/PRIMARY|current ===\s*'(tests|executions|overview)'\s*\?\s*'btn-/)
    expect(header).toContain('class="btn-primary flex-1 sm:flex-none" data-overview-designer')
    expect(header.indexOf('data-workflow-edit')).toBeLessThan(header.indexOf('data-overview-designer'))
    expect(header).not.toMatch(/newTestCasePath|data-new-test-case|newExecutionPath|data-overview-run|>\s*Run\s*</)
    expect(source('app/executions/ExecutionsList.vue')).toContain('<NuxtLink v-if="!withinWorkflow" :to="newExecutionPath(')
  })

  it('puts New Test case in the Test suite’s own toolbar, outlined in the accent, once, for whoever may write them', () => {
    expect(suite).toContain('data-test-suite-toolbar')
    expect(suite).toContain('<NuxtLink v-if="suite!.mayEdit" :to="newTestCasePath(ws.id, workflow!.id)" class="btn-outline max-sm:flex-1" data-new-test-case>')
    expect(suite.match(/newTestCasePath\(/g)).toHaveLength(1)
    expect(suite.indexOf('data-test-suite-count')).toBeLessThan(suite.indexOf('data-new-test-case'))
    expect(source('app/assets/css/main.css')).toMatch(/\.btn-outline \{\s*@apply border-accent-300 bg-white text-accent-700/)
  })
})

describe('Suggestions on the Test suite and in the editor, as built', () => {
  const editor = source('app/testCases/TestCaseEditor.vue')
  const suite = source('app/pages/w/[id]/workflows/[workflowId]/tests/index.vue')
  const review = source('app/pages/w/[id]/workflows/[workflowId]/tests/suggestions/[suggestionId].vue')
  it('offers them as a chip in the toolbar beside the count and status, only when any wait, opening them above the saved Test cases and apart from them', () => {
    const toolbar = suite.slice(suite.indexOf('data-test-suite-toolbar'), suite.indexOf('data-run-suite'))
    expect(toolbar).toMatch(/<button\s+v-if="suggestions\.length"[\s\S]*:aria-expanded="showingSuggestions"[\s\S]*aria-controls="test-suggestions"[\s\S]*data-test-suggestions-chip/)
    expect(toolbar).toContain('class="suggestion-chip"')
    expect(source('app/assets/css/main.css')).toMatch(/\.suggestion-chip \{[^}]*border-accent-200 bg-accent-50/) // the accent: never a verdict's colour
    expect(toolbar).toMatch(/v-else-if="suggestionsError"[\s\S]*Try again/) // a failure: quietly, with a way to try again
    const panel = suite.slice(suite.indexOf('id="test-suggestions"'), suite.indexOf('</section>', suite.indexOf('id="test-suggestions"')))
    expect(suite.indexOf('id="test-suggestions"')).toBeLessThan(suite.indexOf('data-test-case-list'))
    expect(panel).not.toMatch(/VerdictBadge|runSuite|SuiteStatus|countWords\(/)
    expect(suite).toMatch(/countWords\(suite!\.testCases\.length\)/) // the count is the suite's alone
    expect(suite).toMatch(/\(status\.value \|\| statusError\.value\) && suggestionsKnown\.value \? 'ready' : 'loading'/) // shown once known: nothing moves
  })
  it('reviews one in the Test case editor and its Value drawer: added with its id, in place of a Test case’s note the reminder to check its Values', () => {
    expect(review).toMatch(/<TestCaseEditor[\s\S]*:suggestion="suggestion"[\s\S]*@dismissed="onDismissed"/)
    expect(editor).toMatch(/body: suggested \? \{ \.\.\.request, suggestion: suggested\.id \} : request/)
    expect(editor).toMatch(/<p v-if="suggestion"[^>]*data-suggested-values-note>\{\{ SUGGESTED_VALUES_NOTE \}\}<\/p>\s*<p v-else[^>]*data-test-data-note>\{\{ TEST_DATA_NOTE \}\}<\/p>/)
    expect(editor).toContain('<TestValueDrawer')
    expect(editor).toMatch(/:note="suggestion \? SUGGESTED_VALUES_NOTE : undefined"/) // the drawer says the same, never the general note
    expect(editor).toMatch(/title="Dismiss this suggestion\?"/)
  })
  it('tells the person, when they connect an assistant, what it may do with suggestions: only in workspaces they give it access to that allow it, and only they add them', () => {
    const consent = source('app/pages/connect/[uid].vue')
    expect(consent).toContain('<span>It can’t change anything in your workspaces.</span>')
    expect(consent).not.toMatch(/it can only read what each workspace allows/) // never contradicting it
    expect(consent).toContain('There it can only use what each workspace allows assistants, within your own permissions. At most:') // every kind named beneath, by place
    expect(consent).toContain(':permissions="everything"')
    expect(consent).toContain('Suggestions are private: only you see them, and only you can save them.')
    expect(consent.indexOf('Connecting gives it no access to your workspaces.')).toBeLessThan(consent.indexOf('Later, in workspaces you choose'))
  })
})
