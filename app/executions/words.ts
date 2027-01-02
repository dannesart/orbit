// How a run is said, for people: what happened at each step, and the run as a whole, in plain words.
// Words only: every outcome is the execution boundary's (server/execution/run.ts), as recorded.
import type { DefinitionRef } from '#shared/features/definitions'
import { describeDefinitionIssue } from '#shared/features/definitionWords'
import { EXECUTIONS_SHOWN } from '#shared/features/executions'
import { resolveFeature } from '#shared/features/featureCatalogue'
import { describeMappingIssue } from '#shared/features/mappingWords'
import type { ExecutionStep, ExecutionSummary, ExecutionView } from '~~/server/utils/executions'
import type { Rejection } from '~~/server/execution/run'
import { issueWords } from '../definitions/example'

export const executionsKey = (workspaceId: string) => `executions:${workspaceId}`
export const executionsPath = (workspaceId: string) => `/w/${workspaceId}/executions`
export const newExecutionPath = (workspaceId: string, workflowId?: string) => `/w/${workspaceId}/executions/new${workflowId ? `?workflow=${workflowId}` : ''}`
export const executionPath = (workspaceId: string, executionId: string) => `/w/${workspaceId}/executions/${executionId}`

/**
 * How many runs a list holds, from the list itself: "No Executions yet", "1 Execution", "5 Executions", or,
 * at the most a list shows (EXECUTIONS_SHOWN), "Latest 50 Executions": a limited list is never a total.
 */
export const executionCountWords = (n: number) =>
  n === 0 ? 'No Executions yet' : n >= EXECUTIONS_SHOWN ? `Latest ${EXECUTIONS_SHOWN} Executions` : n === 1 ? '1 Execution' : `${n} Executions`

/** How a step ended, in a word or two, and its tone. */
export type StepState = 'succeeded' | 'refused' | 'failed' | 'not_reached'
export function stepState(step: Pick<ExecutionStep, 'outcome'>): StepState {
  if (step.outcome.kind === 'succeeded') return 'succeeded'
  if (step.outcome.kind === 'failed') return 'failed'
  return step.outcome.reason === 'not_reached' ? 'not_reached' : 'refused'
}
export const STEP_STATE_WORDS: Record<StepState, string> = {
  succeeded: 'Done',
  refused: 'Didn’t run',
  failed: 'Failed',
  not_reached: 'Not reached',
}

const refKey = (r: DefinitionRef) => `${r.id}@${r.version}`

/**
 * What happened at a step, said plainly: a sentence for why it didn't run or failed, then any
 * details (each problem, where it is). Nothing about the data itself: none is kept.
 */
export function stepStory(step: ExecutionStep, labels: Readonly<Record<string, string>>): { says: string; details: string[] } {
  const label = (r: DefinitionRef) => labels[refKey(r)] ?? `v${r.version}`
  const o = step.outcome
  if (o.kind === 'succeeded') {
    if (step.kind === 'input') return { says: step.output ? `Started with ${label(step.output)}${step.source === 'manual' ? ', given by hand' : step.source === 'test_case' ? ', given by a Test case' : ''}.` : 'Started.', details: [] }
    if (step.kind === 'example') return { says: step.output ? `Started with ${label(step.output)}, from its Example data.` : 'Started.', details: [] }
    // A pass-through hands on what it received: decided by its contract kind, never by which Feature it is.
    if (step.feature && resolveFeature(step.feature)?.version.contract.kind === 'pass-through') return { says: 'Showed what reached it, and handed it on unchanged.', details: [] }
    return { says: step.output ? `Made ${label(step.output)}${step.mapping ? `, with Mapping v${step.mapping.version}` : ''}.` : 'Done.', details: [] }
  }
  if (o.kind === 'not_attempted') {
    switch (o.reason) {
      case 'not_reached': return { says: 'Nothing reached it: the run stopped before this step.', details: [] }
      case 'not_configured': return step.kind === 'example'
        ? { says: 'Its Example data isn’t set up, so there was nothing to start with.', details: [] }
        : { says: 'It has no Mapping applied, so there was nothing to run. A draft never runs.', details: [] }
      case 'not_executable': return { says: 'This Feature version doesn’t run in Orbit yet.', details: [] }
      case 'not_found': return { says: 'Something it needed can’t be found in this workspace.', details: [] }
      case 'invalid_input': return step.kind === 'example'
        ? { says: 'Its Example data isn’t complete or valid yet, so the run didn’t start.', details: o.issues.map(issueWords) }
        : { says: 'What reached it isn’t what its Definition version describes.', details: o.issues.map(issueWords) }
      case 'contract_mismatch': return step.kind === 'input'
        ? { says: `It was given ${label(o.actual)}, and it expects ${label(o.expected)}. Alike isn’t enough, so the run didn’t start.`, details: [] }
        : { says: `It received ${label(o.actual)}, and its Mapping reads ${label(o.expected)}. Alike isn’t enough, so it didn’t run.`, details: [] }
      case 'invalid_mapping': return { says: 'Its applied Mapping can’t run with this Feature version.', details: o.issues.map(describeMappingIssue) }
      case 'invalid_contract': return { says: `${label(o.definition)} can’t be used as a whole here.`, details: o.issues.map((i) => describeDefinitionIssue(i, label)) }
    }
  }
  switch (o.reason) {
    case 'threw': return { says: `It stopped with an error (${o.error}). Its message isn’t kept: it could quote the data.`, details: [] }
    case 'invalid_output': return { says: 'What it made isn’t what its Definition version describes, so nothing was handed on.', details: o.issues.map(issueWords) }
    case 'pass_through_broken': return { says: 'It changed what it was meant to hand on unchanged, so nothing was handed on.', details: [] }
  }
}

/**
 * What a step was actually handed and actually handed on (evidence), kept apart from what it was
 * meant to hand on (the frozen composition: the version its Input expects, or its Example data declared,
 * or its Mapping builds). `meant` is said only when nothing was handed on, and always as not handed on.
 */
export function handoff(step: ExecutionStep): { received: DefinitionRef | null; handedOn: DefinitionRef | null; meant: DefinitionRef | null } {
  const handedOn = step.outcome.kind === 'succeeded' ? step.output ?? null : null
  const declared = step.kind === 'input' ? step.expects ?? null : step.kind === 'example' ? step.example ?? null : step.mapping?.output ?? null
  return { received: step.input ?? null, handedOn, meant: handedOn ? null : declared }
}

/**
 * What entered the Workflow and what came out of it, from the record (exact Definition versions,
 * never Values), and why a Value can't be shown when it isn't here. The output is the last step's
 * handed-on version, only when the run succeeded: a run that stopped has no output.
 */
export function runEnds(e: Pick<ExecutionView, 'outcome' | 'run' | 'stoppedAt'>, label: (r: DefinitionRef) => string) {
  const first = e.run[0]
  const last = e.run.at(-1)
  const legacy = first?.kind === 'example'
  const input = first ? (first.kind === 'input' ? first.expects ?? null : first.kind === 'example' ? first.example ?? null : null) : null
  const output = e.outcome === 'succeeded' && last?.outcome.kind === 'succeeded' ? last.output ?? null : null
  return {
    input,
    output,
    /** Why the Value it started with isn't shown here. */
    inputAbsent: legacy
      ? 'It started from its Example data. That isn’t kept with the run, so it can’t be shown.'
      : 'What it was given is shown only to whoever ran it, in the browser tab they ran it from, until that tab reloads or closes, or they sign out. Orbit doesn’t keep it.',
    /** Why there's no output to show. */
    outputAbsent: e.outcome !== 'succeeded'
      ? `It stopped${e.stoppedAt ? ` at ${e.stoppedAt}` : ''}, so the Workflow handed nothing on.`
      : 'What it handed on is shown only to whoever ran it, in the browser tab they ran it from, until that tab reloads or closes, or they sign out. Orbit doesn’t keep it.',
  }
}

/**
 * Why the boundary refused a Value, said plainly (its structured reason: paths and kinds, never the
 * Value). Nothing ran, and nothing was recorded.
 */
export function rejectionWords(rejection: Rejection, label: (r: DefinitionRef) => string): { says: string; details: string[] } {
  switch (rejection.reason) {
    case 'invalid_value': return { says: 'It isn’t quite what its Input expects, so nothing ran.', details: rejection.issues.map(issueWords) }
    case 'too_large': return { says: rejection.limit === 'text' ? 'Some of its text is longer than Orbit takes, so nothing ran.' : 'It holds more values than Orbit takes at once, so nothing ran.', details: [] }
    case 'not_found': return { says: 'What its Input expects can’t be found in this workspace, so nothing ran.', details: [] }
    case 'invalid_contract': return { says: `${label(rejection.definition)} can’t be used as a whole here, so nothing ran.`, details: rejection.issues.map((i) => describeDefinitionIssue(i, label)) }
  }
}

/**
 * When running couldn't be confirmed (no answer, or an error from the server): it may have run and
 * been recorded anyway, so never say it didn't. Executions shows what really happened.
 */
export const UNCONFIRMED_RUN = 'We couldn’t confirm whether it ran. Check Executions before running it again.'

/** The run in a sentence: "Done: 3 of 3 steps", "Stopped at Transform". */
export function outcomeWords(e: Pick<ExecutionSummary, 'outcome' | 'stoppedAt' | 'steps'>): string {
  return e.outcome === 'succeeded' ? `Succeeded: all ${e.steps.total} steps` : `Stopped at ${e.stoppedAt ?? 'a step'}`
}

/** How long it took, said simply ("Under a second", "2 seconds"). */
export function durationWords(startedAt: string, finishedAt: string): string {
  const ms = new Date(finishedAt).getTime() - new Date(startedAt).getTime()
  if (ms < 1000) return 'Under a second'
  const s = Math.round(ms / 1000)
  return s === 1 ? '1 second' : `${s} seconds`
}

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
/** "11 Dec 2026, 21:30 UTC". */
export const momentOf = (iso: string) => `${DAY.format(new Date(iso))}, ${TIME.format(new Date(iso))} UTC`

/** Which save a run ran: the Workflow as it was saved then. A run from before Save history isn't tied to one. */
export const ranWords = (e: Pick<ExecutionSummary, 'save'>) => (e.save ? `As saved ${momentOf(e.save.savedAt)}` : 'From before Save history')

export const personWords = (p: { you: boolean; name: string | null }) => (p.you ? 'you' : p.name ?? 'someone no longer here')
