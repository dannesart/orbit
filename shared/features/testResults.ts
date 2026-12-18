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
// expected reason occurred is decided on all of them, and recorded as one flag per expected reason, in
// the expectation's order (the reasons themselves stay in the Test case's immutable revision). The
// evidence then keeps only the first of the boundary's reasons, in its order: at most
// OBSERVED_ISSUES_KEPT of them, and at most OBSERVED_ISSUES_BYTES of them as compact JSON (a place can
// be long: an unexpected property's name is a key of the Value, whatever its length), and how many there
// were. Never a Value: reasons are problems, places and kinds.
import type { Rejection } from './acceptance'
import type { DefinitionRef, Issue } from './definitions'
import { refOf } from './definitions'
import { utf8Bytes } from './exactJson'
import type { Expectation } from './testCases'

/** How many of the boundary's reasons a result keeps as evidence at most (all of them are judged first). */
export const OBSERVED_ISSUES_KEPT = 200
/** How much of the boundary's reasons a result keeps as evidence at most, as compact JSON (all of them are judged first). */
export const OBSERVED_ISSUES_BYTES = 8 * 1024

export type Verdict = 'passed' | 'failed' | 'not_run'

/** What the boundary did with a Test case's Input, as a result records it: references, kinds and reasons, never a Value. */
export type Observation =
  /** Written for another Definition version than the challenged Input expects: never judged. */
  | { readonly kind: 'input_mismatch'; readonly expected: DefinitionRef; readonly actual: DefinitionRef }
  /** Refused for what it is: the boundary's first reasons (within OBSERVED_ISSUES_KEPT and OBSERVED_ISSUES_BYTES; possibly none), and how many it gave. */
  | { readonly kind: 'refused'; readonly reason: 'invalid_value'; readonly issues: readonly Issue[]; readonly total: number }
  | { readonly kind: 'refused'; readonly reason: 'too_large'; readonly limit: 'text' | 'properties' }
  /** Refused before the Value was judged: its Definition version isn't usable here. */
  | { readonly kind: 'refused'; readonly reason: 'not_found' }
  | { readonly kind: 'refused'; readonly reason: 'invalid_contract'; readonly definition: DefinitionRef }
  /** Accepted: a genuine Execution ran it, with this outcome. */
  | { readonly kind: 'executed'; readonly outcome: 'succeeded' | 'failed' }

/** What the boundary did, in full, before anything is left out. */
export type Seen =
  | { readonly kind: 'input_mismatch'; readonly expected: DefinitionRef; readonly actual: DefinitionRef }
  | { readonly kind: 'refused'; readonly rejection: Rejection }
  | { readonly kind: 'executed'; readonly outcome: 'succeeded' | 'failed' }

export interface Judgement {
  readonly verdict: Verdict
  readonly observed: Observation
  /**
   * For an expected refusal for invalid_value that was judged: whether each expected reason occurred
   * (judged on all of the boundary's reasons), one flag per reason, in the expectation's order.
   */
  readonly met: readonly boolean[] | null
}

/**
 * The same reason: the same problem at exactly the same place, name by name. Nothing is copied: a
 * place's names are compared where they are, from the deepest, so reasons that share a long parent
 * place are told apart by their own names before the parent is compared.
 */
function sameIssue(a: { readonly problem: string; readonly path: readonly string[] }, b: { readonly problem: string; readonly path: readonly string[] }): boolean {
  if (a.problem !== b.problem || a.path.length !== b.path.length) return false
  for (let i = a.path.length - 1; i >= 0; i--) if (a.path[i] !== b.path[i]) return false
  return true
}

/** Only the issue's own kinds and place: what Orbit's Issue says, in a fixed shape. */
function issueOf(i: Issue): Issue {
  switch (i.problem) {
    case 'unexpected': return { problem: 'unexpected', path: [...i.path] }
    case 'not_an_object': return { problem: 'not_an_object', path: [...i.path], actual: i.actual }
    case 'missing': return { problem: 'missing', path: [...i.path], expected: i.expected }
    case 'wrong_type': return { problem: 'wrong_type', path: [...i.path], expected: i.expected, actual: i.actual }
  }
}

/**
 * The boundary's first reasons, in its order, that fit as evidence: at most OBSERVED_ISSUES_KEPT of
 * them and at most OBSERVED_ISSUES_BYTES of them as a compact JSON list. A reason that doesn't fit ends
 * the list (never skipped over: what's kept is always the first ones), so it may be empty.
 */
export function keptIssues(issues: readonly Issue[]): Issue[] {
  const kept: Issue[] = []
  let bytes = 2 // the list's brackets
  for (const issue of issues) {
    if (kept.length >= OBSERVED_ISSUES_KEPT) break
    const own = issueOf(issue)
    const more = utf8Bytes(JSON.stringify(own)) + (kept.length ? 1 : 0)
    if (bytes + more > OBSERVED_ISSUES_BYTES) break
    kept.push(own)
    bytes += more
  }
  return kept
}

function observationOf(seen: Seen): Observation {
  if (seen.kind === 'input_mismatch') return { kind: 'input_mismatch', expected: refOf(seen.expected), actual: refOf(seen.actual) }
  if (seen.kind === 'executed') return { kind: 'executed', outcome: seen.outcome }
  const r = seen.rejection
  switch (r.reason) {
    case 'not_found': return { kind: 'refused', reason: 'not_found' }
    case 'invalid_contract': return { kind: 'refused', reason: 'invalid_contract', definition: refOf(r.definition) }
    case 'too_large': return { kind: 'refused', reason: 'too_large', limit: r.limit }
    case 'invalid_value': return { kind: 'refused', reason: 'invalid_value', issues: keptIssues(r.issues), total: r.issues.length }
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
  if (couldNotRun(seen)) return { verdict: 'not_run', observed, met: null }
  if (expectation.kind === 'succeeds') {
    return { verdict: seen.kind === 'executed' && seen.outcome === 'succeeded' ? 'passed' : 'failed', observed, met: null }
  }
  if (expectation.reason === 'too_large') {
    const met = seen.kind === 'refused' && seen.rejection.reason === 'too_large' && seen.rejection.limit === expectation.limit
    return { verdict: met ? 'passed' : 'failed', observed, met: null }
  }
  // Every one of the boundary's reasons, before any is left out of the evidence, compared where they
  // are: deciding makes no copy of any reason or place, however many there are and however long.
  const actual = seen.kind === 'refused' && seen.rejection.reason === 'invalid_value' ? seen.rejection.issues : null
  const met = expectation.issues.map((e) => !!actual && actual.some((a) => sameIssue(a, e)))
  return { verdict: actual && met.every(Boolean) ? 'passed' : 'failed', observed, met }
}

/** A run's outcome, from its results: passed only when it set out to run at least one Test case and every one passed. */
export type RunOutcome = 'passed' | 'failed' | 'incomplete'
export function runOutcome(verdicts: readonly Verdict[]): RunOutcome {
  if (verdicts.some((v) => v === 'failed')) return 'failed'
  if (!verdicts.length || verdicts.some((v) => v !== 'passed')) return 'incomplete'
  return 'passed'
}
