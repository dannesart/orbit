// Writing a Test case, apart from its page so it can be tested without a browser. Three questions, each
// answered by the person, never by Orbit on their behalf:
//   What are we testing?   its name.
//   What are we giving it? an exact Definition version and a Value: edited as Fields or as JSON, one
//                          Value either way.
//   What should happen?    it succeeds, or it's refused for named reasons (testCases.ts).
// The Input and the expectation are independent: changing one never changes the other. What Orbit's
// boundary would say about the Value (acceptValue) guides, and becomes the expectation only when the
// person asks ("Expect these reasons").
//
// Fields and JSON over one Value, never losing or reinterpreting anything:
//   - Fields shows a property for editing only when its value goes through Fields and back exactly as
//     it is (fieldsView). Anything else (null, a list, text in a number's place that reads as a number,
//     a number written in a way only JSON can show, the wrong kind of value) stays exactly as it is and
//     is shown as "Only in JSON"; a property the Definition doesn't have is listed apart. A Value that
//     isn't an object can only be edited as JSON.
//   - JSON is read exactly (exactJson.ts). Text that isn't JSON yet is kept here as it's typed, never
//     saved and never turned into anything; JSON that Orbit would read differently (a key twice, a
//     number it can't hold exactly) is held back the same way. Fields opens only once the text is a
//     Value.
//   - Order and whitespace aren't information: JSON is shown in the Definition's own order.
import { type Rejection, acceptValue } from '#shared/features/acceptance'
import type { DefinitionRef, Field, Resolve } from '#shared/features/definitions'
import type { AuthoredObject, AuthoredValue } from '#shared/features/exampleData'
import { type ExactJson, canonicalJson, exactnessProblems, jsonPathWords, prettyJson, readJsonExactly } from '#shared/features/exactJson'
import { numberFromText } from '#shared/features/numberText'
import { type Expectation, type TestCaseContent, TEST_VALUE_BOUNDS, parseExpectation, testCaseNameProblem } from '#shared/features/testCases'
import type { TestCaseDetail } from '~~/server/utils/testCases'
import { pathKey } from '../definitions/example'
import { orderedProperties } from '../executions/order'
import { statusOf } from '../definitions/library'
import type { ExampleField } from '../workflows/exampleEditor'
import { computed, ref, shallowRef, toRaw } from 'vue'

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** Plain data, never a reactive proxy: the raw object Vue keeps behind it (its contents are raw too). */
const plain = <T>(v: T): T => toRaw(v)
const define = (o: Record<string, unknown>, key: string, value: unknown) => Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true })

/** What kind of value something is, in words. */
export function kindWords(v: unknown): string {
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'a list'
  if (typeof v === 'string') return 'text'
  if (typeof v === 'number') return 'a number'
  if (typeof v === 'boolean') return 'yes or no'
  return 'an object'
}

/** A scalar property's value as Fields edit it, when it goes through Fields and back exactly; null otherwise. */
function scalarAuthored(field: ExampleField, v: unknown): AuthoredValue | null {
  if (field.type === 'string') return typeof v === 'string' ? v : null
  if (field.type === 'boolean') return typeof v === 'boolean' ? v : null
  if (typeof v === 'number') {
    const text = String(v)
    return Object.is(numberFromText(text), v) ? text : null
  }
  // Text in a number's place: editable as it is, unless it reads as a number (Fields would make it one).
  if (typeof v === 'string') return numberFromText(v) === null ? v : null
  return null
}

function lockedWords(field: ExampleField, v: unknown): string {
  if (field.type === 'number' && typeof v === 'string') return `Text that reads as a number (“${v}”): it stays text, so only JSON shows it`
  if (field.type === 'number' && typeof v === 'number') return `A number written as ${String(v)}, which only JSON shows exactly`
  if (field.kind !== 'value' && field.unresolved) return 'Its Definition can’t be found here, so only JSON shows it'
  return `${kindWords(v).replace(/^./, (c) => c.toUpperCase())}, where ${field.kind === 'value' ? (field.type === 'string' ? 'text' : field.type === 'number' ? 'a number' : 'yes or no') : 'an object'} goes: only JSON shows it`
}

export type FieldsView =
  | { ok: true; authored: AuthoredObject; locked: Record<string, string>; extra: { path: string[]; kind: string }[] }
  | { ok: false; why: string }

/** The Value as Fields edit it (see above): what they can edit exactly, what only JSON shows, and what the Definition doesn't have. */
export function fieldsView(value: unknown, fields: readonly ExampleField[]): FieldsView {
  if (!isObject(value)) return { ok: false, why: `The Value is ${kindWords(value)}, not an object, so only JSON can show it.` }
  const locked: Record<string, string> = {}
  const extra: { path: string[]; kind: string }[] = []
  const walk = (object: Record<string, unknown>, layout: readonly ExampleField[], at: string[]): AuthoredObject => {
    const authored: AuthoredObject = {}
    for (const f of layout) {
      if (!Object.hasOwn(object, f.name)) continue
      const v = object[f.name]
      if (f.kind === 'value') {
        const a = scalarAuthored(f, v)
        if (a === null) locked[pathKey(f.path)] = lockedWords(f, v)
        else define(authored, f.name, a)
      } else if (isObject(v) && !f.unresolved) define(authored, f.name, walk(v, f.children, [...at, f.name]))
      else locked[pathKey(f.path)] = lockedWords(f, v)
    }
    for (const name of Object.keys(object)) {
      if (!layout.some((f) => f.name === name)) extra.push({ path: [...at, name], kind: kindWords(object[name]) })
    }
    return authored
  }
  return { ok: true, authored: walk(value, fields, []), locked, extra }
}

/**
 * The Value with what Fields now hold: each property Fields can edit, as edited (a number's text read as
 * a number exactly as when running, text otherwise); everything only JSON shows, and every property the
 * Definition doesn't have, exactly as it was.
 */
export function withFields(old: Record<string, unknown>, fields: readonly ExampleField[], authored: AuthoredObject, locked: Readonly<Record<string, string>>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const name of Object.keys(old)) if (!fields.some((f) => f.name === name)) define(out, name, old[name])
  for (const f of fields) {
    if (locked[pathKey(f.path)] !== undefined) {
      if (Object.hasOwn(old, f.name)) define(out, f.name, old[f.name])
      continue
    }
    if (!Object.hasOwn(authored, f.name)) continue
    const a = authored[f.name]!
    if (f.kind === 'value') define(out, f.name, f.type === 'number' && typeof a === 'string' ? (numberFromText(a) ?? a) : a)
    else define(out, f.name, withFields(isObject(old[f.name]) ? old[f.name] as Record<string, unknown> : {}, f.children, a as AuthoredObject, locked))
  }
  return out
}

/** The Value in its Definition's own order, at every level (presentation only: nothing added or taken away). */
export function inContractOrder(value: unknown, fields: readonly Field[] | null, resolve: Resolve | null): unknown {
  if (Array.isArray(value)) return value.map((v) => inContractOrder(v, null, resolve))
  if (!isObject(value)) return value
  const out: Record<string, unknown> = {}
  for (const p of orderedProperties(value, fields, resolve)) define(out, p.name, inContractOrder(p.value, p.fields ?? null, resolve))
  return out
}

/** The places of a Definition's layout (every property, at every level), for naming an expected reason's place. */
export function placesOf(fields: readonly ExampleField[]): { path: string[]; kind: ExampleField['kind']; type: ExampleField['type'] }[] {
  return fields.flatMap((f) => [{ path: [...f.path], kind: f.kind, type: f.type }, ...placesOf(f.children)])
}

/** How the boundary would meet the Value, or null when that can't be said yet (no Definition, no Value, or the Definitions aren't here). */
export function guidanceFor(definition: DefinitionRef | null, value: { readable: true; value: unknown } | { readable: false }, resolve: Resolve | null): { accepted: true } | { accepted: false; rejection: Rejection } | null {
  if (!definition || !value.readable || !resolve) return null
  const met = acceptValue(definition, value.value, resolve)
  return met.ok ? { accepted: true } : { accepted: false, rejection: met.rejection }
}

/** What a save sends. */
export interface TestCaseRequest {
  name: string
  input: { definition: DefinitionRef; value: unknown }
  expectation: Expectation
}

export function createTestCaseEditor(options: {
  saved: TestCaseDetail | null
  /**
   * A new Test case starts with: what the Workflow's Input expects (if it does), and an empty object; or,
   * from a suggestion, everything it suggests (its name and expectation too), exactly as suggested.
   */
  start: { definition: DefinitionRef | null; value: unknown; name?: string; expectation?: Expectation }
  mayEdit: boolean
  /** The Value as JSON text for a person (in its Definition's order). */
  format: (value: unknown, definition: DefinitionRef | null) => string
  create: (request: TestCaseRequest) => Promise<TestCaseDetail>
  save: (request: TestCaseRequest & { basedOn: number }) => Promise<{ changed: boolean; testCase: TestCaseDetail }>
}) {
  // Taken in as plain data (a page's fetched Test case is reactive; the boundary's own copy needs plain JSON).
  const saved = shallowRef<TestCaseDetail | null>(options.saved ? plain(options.saved) : null)
  const startOf = (): TestCaseContent | { name: string; input: { definition: DefinitionRef | null; value: unknown }; expectation: Expectation } =>
    saved.value
      ? saved.value.current
      : { name: options.start.name ?? '', input: { definition: options.start.definition, value: options.start.value }, expectation: options.start.expectation ?? { kind: 'succeeds' } }
  const name = ref(startOf().name)
  const definition = shallowRef<DefinitionRef | null>(startOf().input.definition)
  /** The Value, as last read exactly (in JSON mode, the text below is what's being edited). */
  // Shallow: a Value is replaced whole on every edit, never changed in place, and stays the plain JSON it
  // is (never a reactive proxy, which the boundary's own copy, structuredClone, can't take).
  const value = shallowRef<unknown>(startOf().input.value)
  const expectation = shallowRef<Expectation>(startOf().expectation)
  const mode = ref<'fields' | 'json'>('fields')
  const jsonText = ref('')
  const jsonRead = ref<ExactJson | null>(null)
  const saving = ref(false)
  const refused = ref<string[]>([])
  const stale = ref<number | null>(null)

  /** The Value being edited, when it is one (in JSON mode: when its text reads exactly). */
  const current = computed<{ readable: true; value: unknown } | { readable: false }>(() =>
    mode.value === 'json' && jsonRead.value && !jsonRead.value.ok ? { readable: false } : { readable: true, value: value.value })
  const content = computed(() => ({ name: name.value, input: { definition: definition.value, value: current.value.readable ? current.value.value : undefined }, expectation: expectation.value }))
  const same = (a: ReturnType<typeof startOf>, b: typeof content.value) =>
    a.name.trim() === b.name.trim()
    && (a.input.definition?.id ?? null) === (b.input.definition?.id ?? null) && (a.input.definition?.version ?? null) === (b.input.definition?.version ?? null)
    && canonicalJson(a.input.value) === canonicalJson(b.input.value)
    && canonicalJson(a.expectation) === canonicalJson(b.expectation)
  /** Something to lose: anything different from the Test case as saved (or as a new one starts), unreadable JSON text included. */
  const dirty = computed(() => !current.value.readable || !same(startOf(), content.value))

  const valueProblems = computed<string[]>(() => {
    if (!current.value.readable) {
      const read = jsonRead.value as Exclude<ExactJson, { ok: true }>
      return read.problems.map((p) => (p.path ? `${jsonPathWords(p.path)}: ${p.message}` : p.message))
    }
    const inexact = exactnessProblems(current.value.value, TEST_VALUE_BOUNDS)
    return inexact ? inexact.problems.map((p) => (p.path ? `${jsonPathWords(p.path)}: ${p.message}` : p.message)) : []
  })
  const problems = computed(() => {
    const out: string[] = []
    const nameWhy = testCaseNameProblem(name.value)
    if (nameWhy) out.push(nameWhy)
    if (!definition.value) out.push('Choose what it’s given: one of this workspace’s Definitions, exactly.')
    out.push(...valueProblems.value)
    const expected = parseExpectation(expectation.value)
    if (!expected.ok) out.push(...expected.problems)
    return out
  })
  const shown = computed(() => [...new Set([...(dirty.value ? problems.value : []), ...refused.value])])
  const ready = computed(() => options.mayEdit && (!saved.value || dirty.value) && !problems.value.length && !saving.value && stale.value === null)

  function touch() { if (stale.value === null) refused.value = [] }
  function setName(next: string) { name.value = next; touch() }
  function setDefinition(next: DefinitionRef) { definition.value = { id: next.id, version: next.version }; touch() }
  function setValue(next: unknown) {
    value.value = next
    if (mode.value === 'json') { jsonText.value = options.format(next, definition.value); jsonRead.value = { ok: true, value: next } }
    touch()
  }
  function setExpectation(next: Expectation) { expectation.value = next; touch() }

  /** JSON, as typed: read exactly; once it's a Value, it's the Value. */
  function editJson(text: string) {
    jsonText.value = text
    jsonRead.value = readJsonExactly(text, TEST_VALUE_BOUNDS)
    if (jsonRead.value.ok) value.value = jsonRead.value.value
    touch()
  }
  function showJson() {
    if (mode.value === 'json') return
    jsonText.value = options.format(value.value, definition.value)
    jsonRead.value = { ok: true, value: value.value }
    mode.value = 'json'
  }
  /** Fields, once the JSON is a Value: false (and nothing changes) while it isn't. */
  function showFields(): boolean {
    if (mode.value === 'fields') return true
    if (!current.value.readable) return false
    mode.value = 'fields'
    return true
  }

  /** The Test case as the server has it now, replacing what's here (after a save, or to load the latest). */
  function reset(fetched: TestCaseDetail) {
    const answer = plain(fetched)
    saved.value = answer
    name.value = answer.current.name
    definition.value = answer.current.input.definition
    value.value = answer.current.input.value
    expectation.value = answer.current.expectation
    if (mode.value === 'json') { jsonText.value = options.format(value.value, definition.value); jsonRead.value = { ok: true, value: value.value } }
    refused.value = []
    stale.value = null
  }

  const request = (): TestCaseRequest => ({ name: name.value.trim(), input: { definition: definition.value!, value: (current.value as { value: unknown }).value }, expectation: expectation.value })

  /** Saves (or makes) the Test case: what the server answered, or null (with why, in `shown`; every edit kept). */
  async function submit(): Promise<TestCaseDetail | null> {
    if (!ready.value) return null
    saving.value = true
    refused.value = []
    try {
      const answer = saved.value
        ? (await options.save({ ...request(), basedOn: saved.value.current.revision })).testCase
        : await options.create(request())
      reset(answer)
      return answer
    } catch (error) {
      const data = (error as { data?: { data?: { reason?: unknown; latest?: unknown; problems?: unknown }; statusMessage?: string } } | null)?.data
      if (statusOf(error) === 409 && data?.data?.reason === 'stale' && typeof data.data.latest === 'number') stale.value = data.data.latest
      const listed = data?.data?.problems
      refused.value = Array.isArray(listed) && listed.every((p) => typeof p === 'string') && listed.length
        ? listed as string[]
        : [statusOf(error) === 403 ? 'You can’t change this Workflow’s Test cases, and nothing was saved.' : statusOf(error) === 401 ? 'You’ve been signed out, and nothing was saved. Sign in again, then try once more.' : 'That didn’t work, and nothing was saved. Please try again.']
      return null
    } finally {
      saving.value = false
    }
  }

  return {
    saved, name, definition, value, expectation, mode, jsonText, jsonRead, saving, refused, stale,
    current, dirty, problems, valueProblems, shown, ready,
    setName, setDefinition, setValue, setExpectation, editJson, showJson, showFields, reset, request, submit,
  }
}
export type TestCaseEditor = ReturnType<typeof createTestCaseEditor>

/** JSON text for a Value, in its Definition's order when that's known. */
export function formatValue(value: unknown, fields: readonly Field[] | null, resolve: Resolve | null): string {
  return prettyJson(inContractOrder(value, fields, resolve))
}

/** A Value, briefly: its first properties (the Definition's own first, then the rest by name), or what it is when it isn't an object. */
export type ValueSummary =
  | { kind: 'object'; total: number; shown: { name: string; words: string }[] }
  | { kind: 'other'; words: string }

const SUMMARY_TEXT_MAX = 48
function briefly(v: unknown): string {
  if (typeof v === 'string') {
    const chars = [...v]
    return chars.length > SUMMARY_TEXT_MAX ? `${JSON.stringify(chars.slice(0, SUMMARY_TEXT_MAX).join(''))}…` : JSON.stringify(v)
  }
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return String(v)
  if (Array.isArray(v)) return v.length === 1 ? 'a list of 1' : `a list of ${v.length}`
  const n = Object.keys(v as object).length
  return n === 1 ? '1 property' : `${n} properties`
}

/** What the main editor shows of a Value, however large it is: at most `max` of its properties. */
export function valueSummary(value: unknown, fields: readonly ExampleField[], max = 4): ValueSummary {
  if (!isObject(value)) return { kind: 'other', words: `${kindWords(value).replace(/^./, (c) => c.toUpperCase())}, not an object` }
  const known = fields.map((f) => f.name).filter((name) => Object.hasOwn(value, name))
  const rest = Object.keys(value).filter((name) => !known.includes(name)).sort()
  const names = [...known, ...rest]
  return { kind: 'object', total: names.length, shown: names.slice(0, max).map((name) => ({ name, words: briefly(value[name]) })) }
}
