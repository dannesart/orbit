// Test cases (Mission 9.3.2; docs/domain/test-cases.md): Orbit's model of what a Test case holds, shared
// by the server (which decides what may be kept) and the editor (which says how it stands). Pure and
// storage-free.
//
// A Test case challenges one Workflow. Each revision of it holds:
//   - a name: what we're testing;
//   - an Input: an exact Definition version and a Value (any JSON, deliberately invalid included): what
//     we're giving it. Pinned exactly; never upgraded when the Workflow's Input changes;
//   - an expectation: what should happen. Only what Orbit's authoritative boundary can actually say
//     (acceptance.ts): the journey succeeds, or the Value is refused because of specific problems at
//     specific places (invalid_value), or because it's too large. Never anything the boundary doesn't
//     check (a format, a range), and never a refusal a Test case can't meet (its Definition version
//     not found, or unusable: Orbit's database guarantees it exists).
// The Input and the expectation are independent: neither is ever changed to match the other.
import type { Rejection } from './acceptance'
import type { DefinitionRef } from './definitions'
import { MAX_OBJECT_LEVELS, checkPropertyNames } from './definitions'
import { type JsonBounds, canonicalJson, exactnessProblems, jsonPathWords, textProblem, utf8Bytes } from './exactJson'

export const TEST_CASE_NAME_MAX = 64
/** A Test case's Value: at most this much JSON, and this deep. Above the boundary's own bounds, so "too large" can be expected. */
export const TEST_VALUE_BOUNDS: JsonBounds = { maxBytes: 256 * 1024, maxDepth: 64 }
/** How many problems an expected refusal names at most. */
export const EXPECTED_ISSUES_MAX = 50
/**
 * An expectation, as compact JSON, at most: room for every place a Value a Test case can hold could
 * have (an unexpected property's name is the Value's own key, as long as the Value allows).
 */
export const EXPECTATION_MAX_BYTES = 512 * 1024

/** The problems Orbit's validation reports (definitions.ts, Issue), and only those. */
export const EXPECTED_PROBLEMS = ['missing', 'unexpected', 'wrong_type', 'not_an_object'] as const
export type ExpectedProblem = (typeof EXPECTED_PROBLEMS)[number]
export interface ExpectedIssue { readonly problem: ExpectedProblem; readonly path: readonly string[] }

export type Expectation =
  | { readonly kind: 'succeeds' }
  | { readonly kind: 'refused'; readonly reason: 'invalid_value'; readonly issues: readonly ExpectedIssue[] }
  | { readonly kind: 'refused'; readonly reason: 'too_large'; readonly limit: 'text' | 'properties' }

export interface TestCaseInput { readonly definition: DefinitionRef; readonly value: unknown }
export interface TestCaseContent { readonly name: string; readonly input: TestCaseInput; readonly expectation: Expectation }

/** What it says about the data, said once wherever Test data appears. */
export const TEST_DATA_NOTE = 'Test data is illustrative and visible to everyone in this workspace, and every revision keeps it. Never use real or personal information.'

export function testCaseNameProblem(input: string): string | null {
  const name = input.trim()
  if (!name) return 'Say what you’re testing, such as A newcomer without a first name.'
  if ([...name].length > TEST_CASE_NAME_MAX) return `Keep its name under ${TEST_CASE_NAME_MAX} characters.`
  if (/\p{Cc}/u.test(name)) return 'That name has characters we can’t use.'
  return null
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const onlyKeys = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k))
const ORBIT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * An expected problem's place, as sent: property names; the data itself ([]) only for not_an_object.
 * Two kinds of name, as the boundary reports them:
 *   - a property of the Definition: every name of a missing or wrong_type place, and the names leading
 *     to an unexpected property. Definitions' own naming rule applies (checkPropertyNames, for one
 *     name): never empty, never whitespace around it. The boundary can only name a property its
 *     Definition has there.
 *   - the unexpected property itself (an unexpected place's last name): a key of the Value, whatever it
 *     is. Empty, only spaces, a line break: any key a Value can hold is one the boundary reports, so it
 *     can be expected, exactly. Only what can't be stored at all (a NUL, half of a character) is
 *     refused, as it is in a Value.
 */
function parseIssue(input: unknown): ExpectedIssue | string {
  if (!isRecord(input) || !onlyKeys(input, ['problem', 'path'])) return 'Each expected reason is a problem and its place.'
  const { problem, path } = input
  if (typeof problem !== 'string' || !(EXPECTED_PROBLEMS as readonly string[]).includes(problem)) return 'That isn’t a reason Orbit gives for refusing a Value.'
  if (!Array.isArray(path) || !path.every((n) => typeof n === 'string')) return 'Say where, as property names.'
  if (problem === 'not_an_object') return path.length ? 'Only the whole Value can be something other than an object.' : { problem, path: [] }
  if (!path.length) return 'Say which property it’s about.'
  if (path.length > MAX_OBJECT_LEVELS) return `A place is at most ${MAX_OBJECT_LEVELS} properties deep.`
  const ofDefinition = problem === 'unexpected' ? path.slice(0, -1) : path
  if (ofDefinition.some((n) => checkPropertyNames([n]).length)) return 'A place names its Definition’s properties, and theirs are never empty or with spaces around them.'
  const unstorable = path.map(textProblem).find(Boolean)
  if (unstorable) return `A property name in a place: ${unstorable}`
  return { problem: problem as ExpectedProblem, path: [...path] }
}

/** What should happen, as sent: exactly one of the expectations Orbit can hold, nothing else in it. */
export function parseExpectation(input: unknown): { ok: true; value: Expectation } | { ok: false; problems: string[] } {
  const no = (problem: string) => ({ ok: false as const, problems: [problem] })
  if (!isRecord(input)) return no('Say what should happen.')
  if (input.kind === 'succeeds') return onlyKeys(input, ['kind']) ? { ok: true, value: { kind: 'succeeds' } } : no('An expected success says nothing more.')
  if (input.kind !== 'refused') return no('Say what should happen: it succeeds, or it’s refused.')
  if (input.reason === 'too_large') {
    if (!onlyKeys(input, ['kind', 'reason', 'limit'])) return no('An expected refusal for size says only which limit.')
    return input.limit === 'text' || input.limit === 'properties' ? { ok: true, value: { kind: 'refused', reason: 'too_large', limit: input.limit } } : no('Say which limit: its text, or how many values it has.')
  }
  if (input.reason !== 'invalid_value') return no('Orbit can expect a refusal for what the Value is, or for its size.')
  if (!onlyKeys(input, ['kind', 'reason', 'issues'])) return no('An expected refusal says only its reasons.')
  if (!Array.isArray(input.issues) || !input.issues.length) return no('Name at least one reason it should be refused for.')
  if (input.issues.length > EXPECTED_ISSUES_MAX) return no(`Name at most ${EXPECTED_ISSUES_MAX} reasons.`)
  if (utf8Bytes(JSON.stringify(input)) > EXPECTATION_MAX_BYTES) return no(`These reasons are larger than Orbit keeps for one expectation (${EXPECTATION_MAX_BYTES / 1024} KiB).`)
  const issues: ExpectedIssue[] = []
  for (const raw of input.issues) {
    const issue = parseIssue(raw)
    if (typeof issue === 'string') return no(issue)
    if (issues.some((i) => sameIssue(i, issue))) return no(`${issueWords(issue)} is expected twice.`)
    issues.push(issue)
  }
  return { ok: true, value: { kind: 'refused', reason: 'invalid_value', issues } }
}

const sameIssue = (a: ExpectedIssue, b: ExpectedIssue) => a.problem === b.problem && a.path.length === b.path.length && a.path.every((n, i) => n === b.path[i])

/** The Input, as sent: an exact Definition version, and a Value Orbit can keep exactly (any JSON otherwise). */
export function parseTestCaseInput(input: unknown): { ok: true; value: TestCaseInput } | { ok: false; problems: string[] } {
  if (!isRecord(input) || !onlyKeys(input, ['definition', 'value']) || !('value' in input)) return { ok: false, problems: ['Say what it’s given: a Definition version and a Value.'] }
  const d = input.definition
  if (!isRecord(d) || !onlyKeys(d, ['id', 'version']) || typeof d.id !== 'string' || !ORBIT_ID.test(d.id) || typeof d.version !== 'number' || !Number.isSafeInteger(d.version) || d.version < 1) {
    return { ok: false, problems: ['Say which Definition version it’s given, exactly.'] }
  }
  const inexact = exactnessProblems(input.value, TEST_VALUE_BOUNDS)
  if (inexact) return { ok: false, problems: inexact.problems.map((p) => (p.path ? `${jsonPathWords(p.path)}: ${p.message}` : p.message)) }
  return { ok: true, value: { definition: { id: d.id, version: d.version }, value: input.value } }
}

/** A whole revision's content, as sent; its name trimmed. */
export function parseTestCaseContent(input: { name?: unknown; input?: unknown; expectation?: unknown }): { ok: true; value: TestCaseContent } | { ok: false; problems: string[] } {
  const problems: string[] = []
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  const nameWhy = typeof input.name === 'string' ? testCaseNameProblem(input.name) : 'Say what you’re testing.'
  if (nameWhy) problems.push(nameWhy)
  const given = parseTestCaseInput(input.input)
  if (!given.ok) problems.push(...given.problems)
  const expected = parseExpectation(input.expectation)
  if (!expected.ok) problems.push(...expected.problems)
  if (problems.length || !given.ok || !expected.ok) return { ok: false, problems }
  return { ok: true, value: { name, input: given.value, expectation: expected.value } }
}

/** Whether two revisions hold the same: the same name (trimmed), Definition version, Value (whatever its keys' order) and expectation. */
export function sameTestCase(a: TestCaseContent, b: TestCaseContent): boolean {
  return a.name.trim() === b.name.trim()
    && a.input.definition.id === b.input.definition.id && a.input.definition.version === b.input.definition.version
    && canonicalJson(a.input.value) === canonicalJson(b.input.value)
    && canonicalJson(a.expectation) === canonicalJson(b.expectation)
}

/**
 * The expectation the boundary's refusal would meet: its problems and places exactly (every one, in
 * the boundary's order), or its size limit. Null for a refusal a Test case can't expect, and for none.
 * It may hold more than one Test case can: offerFor says what can be offered.
 */
export function expectationFrom(rejection: Rejection | null): Expectation | null {
  if (!rejection) return null
  if (rejection.reason === 'too_large') return { kind: 'refused', reason: 'too_large', limit: rejection.limit }
  if (rejection.reason !== 'invalid_value') return null
  const issues: ExpectedIssue[] = []
  for (const i of rejection.issues) {
    const issue: ExpectedIssue = { problem: i.problem, path: [...i.path] }
    if (!issues.some((x) => sameIssue(x, issue))) issues.push(issue)
  }
  return { kind: 'refused', reason: 'invalid_value', issues }
}

/**
 * What "Expect these reasons" offers, said as it is, never quietly less:
 *   all     every reason the boundary gives, as the expectation.
 *   first   more reasons than one Test case expects (EXPECTED_ISSUES_MAX): the first that many, in the
 *           boundary's order (one order for the same Value, whatever its keys' order). The rest stay
 *           allowed, as every reason an expectation doesn't name is; `reasons` says how many there are.
 *   cannot  they can't be kept as an expectation (why, said): nothing is offered.
 * Null when there's nothing to offer: no refusal, or one a Test case can't expect.
 */
export type Offer =
  | { readonly kind: 'all'; readonly expectation: Expectation }
  | { readonly kind: 'first'; readonly expectation: Expectation; readonly reasons: number }
  | { readonly kind: 'cannot'; readonly why: string }
export function offerFor(rejection: Rejection | null): Offer | null {
  const all = expectationFrom(rejection)
  if (!all) return null
  const reasons = all.kind === 'refused' && all.reason === 'invalid_value' ? all.issues.length : 1
  const offered: Expectation = all.kind === 'refused' && all.reason === 'invalid_value' && reasons > EXPECTED_ISSUES_MAX
    ? { ...all, issues: all.issues.slice(0, EXPECTED_ISSUES_MAX) }
    : all
  const kept = parseExpectation(offered)
  if (!kept.ok) return { kind: 'cannot', why: kept.problems[0]! }
  return offered === all ? { kind: 'all', expectation: kept.value } : { kind: 'first', expectation: kept.value, reasons }
}

const PROBLEM_WORDS: Record<ExpectedProblem, string> = {
  missing: 'is missing',
  unexpected: 'isn’t expected',
  wrong_type: 'is the wrong kind of value',
  not_an_object: 'isn’t an object',
}
const BACKSLASH = String.fromCharCode(92)
/** Characters that don't show, or don't show as themselves: controls, formats, separators other than a plain space. */
const UNSEEN = /[\p{C}\p{Z}]/u
const SPELLED: Readonly<Record<string, string>> = { [String.fromCharCode(10)]: 'n', [String.fromCharCode(13)]: 'r', [String.fromCharCode(9)]: 't' }
/**
 * A property name, for people, so that what's read is exactly the name: as it is when it reads as
 * itself; otherwise quoted, with every character that doesn't show spelled out (a line break as a
 * backslash and n, others by their code point, such as a backslash and u00A0). Quoted: an empty name
 * (“”), one with whitespace around it, one with characters that don't show, or one that could be read
 * as two names or as quoted. For display only, never parsed back.
 */
export function nameWords(name: string): string {
  const chars = [...name]
  const unseen = (c: string) => c !== ' ' && UNSEEN.test(c)
  if (name && !/^\s|\s$/u.test(name) && !name.includes('›') && !name.startsWith('“') && !chars.some(unseen)) return name
  const spelled = chars.map((c) => {
    if (c === BACKSLASH) return BACKSLASH + BACKSLASH
    if (!unseen(c)) return c
    if (SPELLED[c]) return BACKSLASH + SPELLED[c]
    const code = c.codePointAt(0)!.toString(16).toUpperCase()
    return code.length <= 4 ? `${BACKSLASH}u${code.padStart(4, '0')}` : `${BACKSLASH}u{${code}}`
  })
  return `“${spelled.join('')}”`
}
/** A place in words: its names joined with " › ", each as nameWords says it (none: "the Value"). */
export const placeWords = (path: readonly string[]): string => (path.length ? path.map(nameWords).join(' › ') : 'the Value')

/** One expected reason, in words: "address › street is missing", "The Value isn’t an object", "“” isn’t expected". */
export const issueWords = (issue: ExpectedIssue): string =>
  issue.problem === 'not_an_object' ? 'The Value isn’t an object' : `${placeWords(issue.path)} ${PROBLEM_WORDS[issue.problem]}`
export const problemChoiceWords: Record<ExpectedProblem, string> = {
  missing: 'Missing',
  unexpected: 'Not expected',
  wrong_type: 'Wrong kind of value',
  not_an_object: 'Not an object',
}

/** What should happen, in a few words: for the suite and the editor's summary. */
export function expectationWords(e: Expectation): string {
  // What the person expects, never what happened: nothing has run (an outcome is said apart, when there is one).
  if (e.kind === 'succeeds') return 'Expects success'
  if (e.reason === 'too_large') return e.limit === 'text' ? 'Expects a refusal: its text is too long' : 'Expects a refusal: it has too many values'
  return e.issues.length === 1 ? `Expects a refusal: ${issueWords(e.issues[0]!)}` : `Expects a refusal for ${e.issues.length} reasons`
}

/** How the boundary would meet a Value, in words, for guidance: the reason, then each problem. */
export function rejectionWords(rejection: Rejection): string[] {
  switch (rejection.reason) {
    case 'not_found': return ['Its Definition version can’t be found in this workspace.']
    case 'invalid_contract': return ['Its Definition version can’t be used here as a whole: something it refers to can’t be found.']
    case 'too_large': return [rejection.limit === 'text' ? 'Some text in it is longer than Orbit takes.' : 'It has more values than Orbit takes in one Value.']
    case 'invalid_value': return rejection.issues.map((i) => `${issueWords({ problem: i.problem, path: i.path })}.`)
  }
}
