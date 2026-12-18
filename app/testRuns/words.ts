// How Test runs and results are said, for people (Mission 9.3.3; docs/domain/test-runs.md), apart from
// the pages so they can be tested without a browser. Words only: every verdict is the server's
// (shared/features/testResults.ts, judge), as recorded.
//
// What a Test case expected and what actually happened are always said apart, never blended: the
// expectation is its revision's (an intention), what happened is the boundary's (evidence), and the
// verdict compares them. At a glance a result is its verdict and one line of why; the evidence itself is
// there to open. A result that's no longer the Test case's current answer always says so.
import type { DefinitionRef } from '#shared/features/definitions'
import { issueWords } from '#shared/features/testCases'
import type { Observation, RunOutcome, Verdict } from '#shared/features/testResults'
import type { Currentness, ExpectationView, SuiteCoverage, TestResultView, TestStatus } from '~~/server/utils/testRuns'
import { statusOf } from '../definitions/library'

/** A Test run's own address: its record, at any time. */
export const testRunPath = (workspaceId: string, workflowId: string, runId: string) => `/w/${workspaceId}/workflows/${workflowId}/tests/runs/${runId}`
/** The keys how a Workflow's Test cases stand, and one Test case's results, are fetched (and cleared) under. */
export const testStatusKey = (workspaceId: string, workflowId: string) => `test-status:${workspaceId}:${workflowId}`
export const testResultsKey = (workspaceId: string, workflowId: string, testCaseId: string) => `test-results:${workspaceId}:${workflowId}:${testCaseId}`

/** A Test case's verdict, or that it has never run. */
export type Mark = Verdict | 'never'
export const MARK_WORDS: Record<Mark, string> = { passed: 'Passed', failed: 'Failed', not_run: 'Couldn’t run', never: 'Not run yet' }
export const OUTCOME_WORDS: Record<RunOutcome, string> = { passed: 'Passed', failed: 'Failed', incomplete: 'Incomplete' }
/** A run's outcome as a mark: an incomplete run (something couldn't run, nothing failed) looks like a Test case that couldn't run. */
export const outcomeMark = (outcome: RunOutcome): Verdict => (outcome === 'incomplete' ? 'not_run' : outcome)

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const listWords = (parts: readonly string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`)

/** How a run's results came out: "All 4 passed", "2 passed · 1 failed · 1 couldn’t run". */
export function countsWords(c: { passed: number; failed: number; notRun: number }): string {
  const total = c.passed + c.failed + c.notRun
  if (total && c.passed === total) return total === 1 ? 'It passed' : `All ${total} passed`
  return [c.passed ? `${c.passed} passed` : '', c.failed ? `${c.failed} failed` : '', c.notRun ? `${c.notRun} couldn’t run` : ''].filter(Boolean).join(' · ')
}

/** What a run set out to run, as its title: the whole suite, or one Test case. */
export const runTitle = (run: { scope: 'suite' | 'case'; intended: number }, caseName?: string) =>
  run.scope === 'suite' ? `Run of the whole suite (${plural(run.intended, 'Test case')})` : caseName ? `Run of “${caseName}”` : 'Run of one Test case'

/**
 * Why an earlier result isn't the Test case's current answer, or null when it is: the Test case has a
 * newer revision, or the Workflow would run differently now (its executable composition; cosmetic
 * changes, such as moving a step, don't count).
 */
export function changedSinceWords(current: Currentness): string | null {
  if (current.testCase && current.composition) return null
  if (!current.testCase && !current.composition) return 'The Test case has changed since, and the Workflow runs differently now'
  return current.testCase ? 'The Workflow runs differently now' : 'The Test case has changed since'
}

/** Whether a suite run covers the suite as it is now, in a sentence: never "passed" for a suite it didn't run. */
export function coverageWords(covers: SuiteCoverage): string {
  if (covers.whole) return 'It covers the suite as it is now.'
  const parts = [
    covers.missing.length ? `${plural(covers.missing.length, 'Test case')} written` : '',
    covers.changed.length ? `${plural(covers.changed.length, 'Test case')} changed` : '',
    covers.composition ? '' : 'the Workflow runs differently',
  ].filter(Boolean)
  return `Since it ran: ${listWords(parts)}.`
}

/**
 * The whole suite at a glance, beside its count (SuiteStatus), from its last run: how it came out, but
 * only while that run covers the suite as it is now. Otherwise it changed since the last run (what changed
 * is `detail`, and each Test case says it), and no outcome is claimed for a suite that didn't run.
 */
export type SuiteMark = 'passed' | 'failed' | 'incomplete' | 'changed' | 'never'
export function suiteStatus(suite: TestStatus['suite']): { mark: SuiteMark; words: string; detail: string | null } {
  if (!suite) return { mark: 'never', words: 'Not run yet', detail: null }
  if (!suite.covers.whole) return { mark: 'changed', words: 'Changed since last run', detail: coverageWords(suite.covers) }
  if (suite.outcome === 'passed') return { mark: 'passed', words: 'All tests passed', detail: null }
  if (suite.outcome === 'failed') return { mark: 'failed', words: `${suite.counts.failed} of ${suite.intended} failed`, detail: null }
  return { mark: 'incomplete', words: `${suite.counts.notRun} of ${suite.intended} couldn’t run`, detail: null }
}
/** While the whole suite runs, in its status's place. */
export const suiteRunningWords = (testCases: number) => `Running ${plural(testCases, 'Test case')}…`

/** One reason, and (for an expected one) whether it occurred: null when that isn't known. */
export interface ReasonLine { words: string; met: boolean | null }

/** What the Test case expected, as its revision says it. */
export interface ExpectedView {
  says: string
  /** Expected reasons shown, each with whether it occurred (judged on every reason the boundary gave). */
  reasons: ReasonLine[]
  /** Expected reasons beyond those shown (a view shows the first 8 KiB of them), and how many of those occurred. */
  more: { count: number; met: number | null } | null
}
export function expectedView(e: ExpectationView, met: readonly boolean[] | null): ExpectedView {
  if (e.kind === 'succeeds') return { says: 'Success: accepted, and the run succeeds', reasons: [], more: null }
  if (e.reason === 'too_large') return { says: e.limit === 'text' ? 'A refusal: its text is too long' : 'A refusal: it has too many values', reasons: [], more: null }
  const reasons = e.issues.map((issue, i) => ({ words: issueWords(issue), met: met ? met[i] ?? null : null }))
  const hidden = e.total - e.issues.length
  return {
    says: e.total === 1 ? 'A refusal, for this reason' : `A refusal, for these ${e.total} reasons`,
    reasons,
    more: hidden > 0 ? { count: hidden, met: met ? met.slice(e.issues.length).filter(Boolean).length : null } : null,
  }
}

/** What actually happened: the boundary's answer, as recorded. */
export interface ActualView {
  says: string
  /** The boundary's first reasons, as kept (the evidence keeps the first ones only). */
  reasons: string[]
  /** How many more reasons it gave than were kept. */
  more: number
}
export function actualView(o: Observation, label: (ref: DefinitionRef) => string): ActualView {
  const said = (says: string): ActualView => ({ says, reasons: [], more: 0 })
  switch (o.kind) {
    case 'input_mismatch': return said(`Not judged: it’s written for ${label(o.actual)}, and the Workflow starts with ${label(o.expected)}`)
    case 'executed': return said(o.outcome === 'succeeded' ? 'Accepted, and the run succeeded' : 'Accepted, but the run stopped')
  }
  switch (o.reason) {
    case 'not_found': return said('Not judged: its Definition version can’t be found in this workspace')
    case 'invalid_contract': return said(`Not judged: ${label(o.definition)} can’t be used here as a whole`)
    case 'too_large': return said(o.limit === 'text' ? 'Refused: its text is too long' : 'Refused: it has too many values')
    case 'invalid_value': return {
      says: o.total === 1 ? 'Refused, for 1 reason' : `Refused, for ${o.total} reasons`,
      reasons: o.issues.map((i) => issueWords({ problem: i.problem, path: i.path })),
      more: o.total - o.issues.length,
    }
  }
}

/** Why a result is what it is, in one line: what's seen at a glance, before any evidence is opened. */
export function verdictWhy(r: Pick<TestResultView, 'verdict' | 'observed' | 'met'> & { testCase: { expectation: ExpectationView } }, label: (ref: DefinitionRef) => string): string {
  const e = r.testCase.expectation
  const o = r.observed
  if (o.kind === 'input_mismatch') return `Written for ${label(o.actual)}, while the Workflow starts with ${label(o.expected)}`
  if (o.kind === 'refused' && o.reason === 'not_found') return 'Its Definition version can’t be found in this workspace'
  if (o.kind === 'refused' && o.reason === 'invalid_contract') return `${label(o.definition)} can’t be used here as a whole`
  if (e.kind === 'succeeds') {
    if (o.kind === 'executed') return o.outcome === 'succeeded' ? 'Accepted, and the run succeeded' : 'Accepted, but the run stopped'
    return 'Expected success, but it was refused'
  }
  if (o.kind === 'executed') return 'Expected a refusal, but it was accepted'
  if (e.reason === 'too_large') {
    if (o.reason === 'too_large') return o.limit === e.limit ? 'Refused for its size, as expected' : o.limit === 'text' ? 'Refused because its text is too long, not for how many values it has' : 'Refused for how many values it has, not because its text is too long'
    return 'Expected a refusal for its size, but it was refused for other reasons'
  }
  if (o.reason === 'too_large') return 'Expected a refusal for named reasons, but it was refused for its size'
  const met = r.met ?? []
  const unmet = met.filter((m) => !m).length
  if (!unmet) return met.length === 1 ? 'Refused for the expected reason' : `Refused for all ${met.length} expected reasons`
  return unmet === met.length && met.length > 1 ? `None of the ${met.length} expected reasons occurred` : `${plural(unmet, 'expected reason')} didn’t occur`
}

/** Where a result came from: a run of the whole suite, or of this Test case alone. */
export const scopeWords = (scope: 'suite' | 'case') => (scope === 'suite' ? 'with the whole suite' : 'on its own')

/**
 * What a run's request came to, when it didn't answer with the run. Only the server's own refusals
 * (422 with its reason), a Workflow or Test case not found (404) or not being signed in (401) say
 * nothing ran. Anything else (no answer, a server error) may have run, and been recorded whole: it's
 * said as unconfirmed, and what was recorded is read again.
 */
export type RunFailure =
  | { kind: 'refused'; words: string; problems: string[] }
  | { kind: 'not_found' }
  | { kind: 'signed_out' }
  | { kind: 'unconfirmed' }
export function runFailureOf(error: unknown): RunFailure {
  const status = statusOf(error)
  const answered = (error as { data?: { statusMessage?: string; data?: { reason?: string; problems?: string[] } } } | null)?.data
  const reason = answered?.data?.reason
  if (status === 401) return { kind: 'signed_out' }
  if (status === 404) return { kind: 'not_found' }
  if (status === 422 && reason) {
    return { kind: 'refused', words: answered?.statusMessage ?? 'Nothing ran.', problems: reason === 'not_runnable' ? answered?.data?.problems ?? [] : [] }
  }
  return { kind: 'unconfirmed' }
}
export const UNCONFIRMED_TEST_RUN = 'We couldn’t confirm whether it ran. What Orbit has recorded is shown below: check it before running again.'
