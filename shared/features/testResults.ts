// Test results (Mission 9.3.3; docs/domain/test-runs.md): how a Test case fared when it challenged its
// Workflow through the real execution boundary. Orbit's one judgement of an expectation against what the
// boundary did, shared by the server (which records it) and, later, the experience (which says it).
// Pure and storage-free.
//
// A Test result compares two things and replaces neither: the Test case revision's expectation (an
// intention) and what the boundary actually did with its Input (evidence). The boundary either:
//   - never judged the Value: the Test case was written for another Definition version than the
//     Workflow's Input expects now (input_mismatch), or the boundary refused before judging the Value
//     (not_found, invalid_contract). The Test case couldn't run: "not_run", never "failed";
//   - refused the Value (invalid_value with its reasons, or too_large): no Execution exists;
//   - accepted it, and a genuine Execution ran, succeeded or stopped.
// Then:
//   - an expected success passes only when a genuine Execution succeeded;
//   - an expected refusal for size passes only when the Value was refused for that limit;
//   - an expected refusal for invalid_value passes only when the Value was refused for what it is and
//     every expected reason (problem and place, exactly) is among the boundary's reasons. Other reasons
//     may also be present: they're kept and shown, and never make it fail.
// Anything else fails: a different refusal, an accepted Value where a refusal was expected, a run that
// stopped. A failure unrelated to what was expected never passes.
//
// Every one of the boundary's reasons is judged before any is left out of the evidence: whether each
// expected reason occurred is decided on all of them, and recorded for each expected reason. The
// evidence then keeps the boundary's first OBSERVED_ISSUES_KEPT reasons, in its order, and how many
// there were. Never a Value: reasons are problems, places and kinds.
import type { Rejection } from './acceptance'
import type { DefinitionRef, Issue } from './definitions'
import { refOf } from './definitions'
import type { Expectation, ExpectedIssue } from './testCases'

/** How many of the boundary's reasons a result keeps as evidence (all of them are judged first). */
export const OBSERVED_ISSUES_KEPT = 200

export type Verdict = 'passed' | 'failed' | 'not_run'

/** What the boundary did with a Test case's Input, as a result records it: references, kinds and reasons, never a Value. */
export type Observation =
  /** Written for another Definition version than the challenged Input expects: never judged. */
  | { readonly kind: 'input_mismatch'; readonly expected: DefinitionRef; readonly actual: DefinitionRef }
  /** Refused for what it is: the boundary's first OBSERVED_ISSUES_KEPT reasons, and how many it gave. */
  | { readonly kind: 'refused'; readonly reason: 'invalid_value'; readonly issues: readonly Issue[]; readonly total: number }
  | { readonly kind: 'refused'; readonly reason: 'too_large'; readonly limit: 'text' | 'properties' }
  /** Refused before the Value was judged: its Definition version isn't usable here. */
  | { readonly kind: 'refused'; readonly reason: 'not_found' }
  | { readonly kind: 'refused'; readonly reason: 'invalid_contract'; readonly definition: DefinitionRef }
  /** Accepted: a genuine Execution ran it, with this outcome. */
  | { readonly kind: 'executed'; readonly outcome: 'succeeded' | 'failed' }

/** One expected reason, and whether it was among the boundary's reasons (judged on all of them). */
export interface ReasonCheck extends ExpectedIssue { readonly met: boolean }

/** What the boundary did, in full, before anything is left out. */
export type Seen =
  | { readonly kind: 'input_mismatch'; readonly expected: DefinitionRef; readonly actual: DefinitionRef }
  | { readonly kind: 'refused'; readonly rejection: Rejection }
  | { readonly kind: 'executed'; readonly outcome: 'succeeded' | 'failed' }

export interface Judgement {
  readonly verdict: Verdict
  readonly observed: Observation
  /** For an expected refusal for invalid_value that was judged: each expected reason, in order, and whether it occurred. */
  readonly reasons: readonly ReasonCheck[] | null
}

const sameIssue = (a: { problem: string; path: readonly string[] }, b: { problem: string; path: readonly string[] }) =>
  a.problem === b.problem && a.path.length === b.path.length && a.path.every((n, i) => n === b.path[i])

/** Only the issue's own kinds and place: what Orbit's Issue says, in a fixed shape. */
function issueOf(i: Issue): Issue {
  switch (i.problem) {
    case 'unexpected': return { problem: 'unexpected', path: [...i.path] }
    case 'not_an_object': return { problem: 'not_an_object', path: [...i.path], actual: i.actual }
    case 'missing': return { problem: 'missing', path: [...i.path], expected: i.expected }
    case 'wrong_type': return { problem: 'wrong_type', path: [...i.path], expected: i.expected, actual: i.actual }
  }
}

function observationOf(seen: Seen): Observation {
  if (seen.kind === 'input_mismatch') return { kind: 'input_mismatch', expected: refOf(seen.expected), actual: refOf(seen.actual) }
  if (seen.kind === 'executed') return { kind: 'executed', outcome: seen.outcome }
  const r = seen.rejection
  switch (r.reason) {
    case 'not_found': return { kind: 'refused', reason: 'not_found' }
    case 'invalid_contract': return { kind: 'refused', reason: 'invalid_contract', definition: refOf(r.definition) }
    case 'too_large': return { kind: 'refused', reason: 'too_large', limit: r.limit }
    case 'invalid_value': return { kind: 'refused', reason: 'invalid_value', issues: r.issues.slice(0, OBSERVED_ISSUES_KEPT).map(issueOf), total: r.issues.length }
  }
}

/** Whether the boundary never judged the Value: the Test case couldn't run. */
export function couldNotRun(seen: Seen): boolean {
  return seen.kind === 'input_mismatch' || (seen.kind === 'refused' && (seen.rejection.reason === 'not_found' || seen.rejection.reason === 'invalid_contract'))
}

/**
 * The verdict for an expectation, given what the boundary did (in full), with the evidence a result
 * keeps. Whether each expected reason occurred is decided on every reason the boundary gave, before
 * the evidence keeps only the first OBSERVED_ISSUES_KEPT of them.
 */
export function judge(expectation: Expectation, seen: Seen): Judgement {
  const observed = observationOf(seen)
  if (couldNotRun(seen)) return { verdict: 'not_run', observed, reasons: null }
  if (expectation.kind === 'succeeds') {
    return { verdict: seen.kind === 'executed' && seen.outcome === 'succeeded' ? 'passed' : 'failed', observed, reasons: null }
  }
  if (expectation.reason === 'too_large') {
    const met = seen.kind === 'refused' && seen.rejection.reason === 'too_large' && seen.rejection.limit === expectation.limit
    return { verdict: met ? 'passed' : 'failed', observed, reasons: null }
  }
  const actual = seen.kind === 'refused' && seen.rejection.reason === 'invalid_value' ? seen.rejection.issues : null
  const reasons: ReasonCheck[] = expectation.issues.map((e) => ({ problem: e.problem, path: [...e.path], met: !!actual && actual.some((a) => sameIssue(a, e)) }))
  return { verdict: actual && reasons.every((r) => r.met) ? 'passed' : 'failed', observed, reasons }
}

/** A run's outcome, from its results: passed only when it set out to run at least one Test case and every one passed. */
export type RunOutcome = 'passed' | 'failed' | 'incomplete'
export function runOutcome(verdicts: readonly Verdict[]): RunOutcome {
  if (verdicts.some((v) => v === 'failed')) return 'failed'
  if (!verdicts.length || verdicts.some((v) => v !== 'passed')) return 'incomplete'
  return 'passed'
}
