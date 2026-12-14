// Running a Workflow's frozen composition, start to end: Orbit's execution boundary around every step
// (the approved experiment's invoke, d166c65 shared/features/features.ts, on production's model).
// Pure and in memory: nothing here reads or writes storage, and nothing leaves Orbit. What it's given
// was read in one snapshot by the caller (server/utils/executions.ts), which records what it returns.
//
// Around every Feature step, the boundary does what the Feature never does:
//   1. resolves what it's handed, exactly, in this workspace (the one resolver it's given), and checks
//      the whole contract resolves (checkContract);
//   2. validates the data against that exact Definition version, whoever made it;
//   3. for a Feature configured by a Mapping: the step's applied Mapping version (never a draft) must
//      read exactly that Definition version, and the version running it must accept the Mapping;
//   4. runs it on a private frozen copy; then checks what came back: a pass-through hands on exactly
//      what it received, a Mapping's output satisfies exactly the Definition version it builds.
// Each step ends exactly one way, and only as the boundary saw it:
//   succeeded       it ran, and what it handed on satisfies its contract
//   not_attempted   it never ran (nothing it could do happened): refused before running, or never
//                   reached because the step before it handed nothing on
//   failed          it ran, and threw or broke its contract; its result went nowhere
// Evidence is references, kinds and locations only, never the data itself: what a Console showed is
// returned beside the evidence for the person who ran it, never inside it.
import type { Data, DefinitionIssue, DefinitionRef, Issue, PropertyPath, Resolve } from '#shared/features/definitions'
import { checkContract, frozenCopy, kindOf, refOf, sameData, sameDefinition, validate } from '#shared/features/definitions'
import { EXAMPLE_PROPERTIES_MAX, EXAMPLE_TEXT_MAX } from '#shared/features/exampleData'
import type { FeatureRef } from '#shared/features/featureCatalogue'
import { type MappingIssue, type MappingProperty, checkMapping } from '#shared/features/mappings'
import { executionFor } from './features'

/**
 * One step of the frozen composition, in the order the run takes them. A run starts at its Workflow's
 * Input ('input'). Runs recorded before M9.2 started at Example data ('example'): never run again, but
 * read as they were, for good.
 */
export interface FrozenStep {
  readonly id: string
  readonly kind: 'input' | 'feature' | 'example'
  /** What it was called when it ran. */
  readonly title: string
  readonly feature?: FeatureRef
  /** The Input: the exact Definition version the Workflow expected (what it was meant to hand on). */
  readonly expects?: DefinitionRef
  /** The Input: how its Value was supplied. Evidence of how the run started, never the Value. */
  readonly source?: InputSource
  /** Example data (runs before M9.2): the exact Definition version it said its information was. */
  readonly example?: DefinitionRef | null
  /** A step configured by a Mapping: the version it had applied when it ran (null: none). Drafts never run. */
  readonly mapping?: AppliedMapping | null
}

export interface AppliedMapping {
  readonly mappingId: string
  readonly version: number
  readonly input: DefinitionRef
  readonly output: DefinitionRef
}

export type StepOutcome =
  | { readonly kind: 'succeeded' }
  | { readonly kind: 'not_attempted'; readonly reason: 'not_reached' }
  | { readonly kind: 'not_attempted'; readonly reason: 'not_configured' | 'not_executable' | 'not_found' }
  | { readonly kind: 'not_attempted'; readonly reason: 'invalid_input'; readonly issues: readonly Issue[] }
  | { readonly kind: 'not_attempted'; readonly reason: 'contract_mismatch'; readonly expected: DefinitionRef; readonly actual: DefinitionRef }
  | { readonly kind: 'not_attempted'; readonly reason: 'invalid_mapping'; readonly issues: readonly MappingIssue[] }
  | { readonly kind: 'not_attempted'; readonly reason: 'invalid_contract'; readonly definition: DefinitionRef; readonly issues: readonly DefinitionIssue[] }
  /** Only the error's kind: a message can quote the data that caused it. */
  | { readonly kind: 'failed'; readonly reason: 'threw'; readonly error: string }
  | { readonly kind: 'failed'; readonly reason: 'invalid_output'; readonly issues: readonly Issue[] }
  | { readonly kind: 'failed'; readonly reason: 'pass_through_broken' }

/** What happened at one step: references, kinds and locations, never data. */
export interface StepEvidence {
  readonly stepId: string
  readonly outcome: StepOutcome
  /** The exact Definition version it was actually handed (absent: nothing reached it). */
  readonly input?: DefinitionRef
  /**
   * The exact Definition version it actually handed on: only when it succeeded. Never what it was
   * expected or declared to hand on (that's the frozen composition's: `example`, `mapping.output`).
   */
  readonly output?: DefinitionRef
  /** Which properties what it handed on has, by path (names only: its Definition's, never values). */
  readonly present?: readonly PropertyPath[]
}

/** How a run's Value was supplied. Today only by hand ('manual'); Test cases and other sources come later. */
export type InputSource = 'manual'

/** What a run needs besides its composition, read with it in one snapshot. */
export interface RunInputs {
  /** Exactly this workspace's Definition versions (the one resolver). */
  readonly resolve: Resolve
  /** The Value it starts with, already accepted (acceptValue). Used to run, never recorded. */
  readonly start: Accepted
  /** An applied Mapping version's properties (immutable), by its identity. */
  readonly properties: (mapping: AppliedMapping) => readonly MappingProperty[] | null
}

export interface RunResult {
  readonly outcome: 'succeeded' | 'failed'
  readonly steps: readonly StepEvidence[]
  /** What each Console showed, for the person who ran it: never recorded. */
  readonly shown: readonly { readonly stepId: string; readonly data: Data }[]
  /**
   * What entered the Workflow and what came out of it, for the person who ran it: never recorded.
   * `input`: the accepted Value it started with. `output`: what its last step handed on, only when the
   * run succeeded; a run that stopped has no output (an earlier step's Value is never the Workflow's).
   */
  readonly values: { readonly input: RunValue; readonly output: RunValue | null }
}

/** A Value, with the exact Definition version it is. */
export interface RunValue { readonly definition: DefinitionRef; readonly data: Data }

interface Handed { readonly definition: DefinitionRef; readonly data: Data }
/** A supplied Value the boundary has accepted: exactly what its Definition version describes, frozen. */
export type Accepted = Handed & { readonly accepted: true }

/**
 * Why the boundary refused a supplied Value, as a structured reason (paths and kinds, never the data):
 *   not_found         its Definition version isn't this workspace's (or doesn't exist: never told apart)
 *   invalid_contract  that version can't be used as a whole here (a reference inside doesn't resolve)
 *   invalid_value     it isn't what the version describes (Orbit's own validation: issues by path)
 *   too_large         it's larger than Orbit takes in one Value (the same bounds as authored information)
 * A refused Value never starts a run. Whether a refusal is recorded is the caller's to decide: a Value
 * given by hand is refused and nothing is recorded; a Test case (M9.3) may supply an invalid Value
 * deliberately and verify that it's refused, and why.
 */
export type Rejection =
  | { readonly reason: 'not_found' }
  | { readonly reason: 'invalid_contract'; readonly definition: DefinitionRef; readonly issues: readonly DefinitionIssue[] }
  | { readonly reason: 'invalid_value'; readonly issues: readonly Issue[] }
  | { readonly reason: 'too_large'; readonly limit: 'text' | 'properties' }

/** Within Orbit's bounds for one Value: no text longer, and no more values in all, than authored information may have. */
function withinBounds(data: Data): Rejection | null {
  let count = 0
  const walk = (object: Data): Rejection | null => {
    for (const value of Object.values(object)) {
      if (++count > EXAMPLE_PROPERTIES_MAX) return { reason: 'too_large', limit: 'properties' }
      if (typeof value === 'string' && [...value].length > EXAMPLE_TEXT_MAX) return { reason: 'too_large', limit: 'text' }
      if (kindOf(value) === 'object') {
        const inner = walk(value as Data)
        if (inner) return inner
      }
    }
    return null
  }
  return walk(data)
}

/**
 * The boundary's one way in for a supplied Value, whatever supplies it: it must be exactly what its
 * exact Definition version describes, in this workspace. Nothing is converted, filled in or trimmed.
 */
export function acceptValue(definition: DefinitionRef, value: unknown, resolve: Resolve): { ok: true; value: Accepted } | { ok: false; rejection: Rejection } {
  const version = resolve(definition)
  if (!version || !sameDefinition(version, definition)) return { ok: false, rejection: { reason: 'not_found' } }
  const contract = checkContract(version, resolve)
  if (contract.length) return { ok: false, rejection: { reason: 'invalid_contract', definition: refOf(version), issues: contract } }
  const issues = validate(version, value, resolve)
  if (issues.length) return { ok: false, rejection: { reason: 'invalid_value', issues } }
  // Validated, so it's an object of the version's own properties: only its size is left to judge.
  const large = withinBounds(value as Data)
  if (large) return { ok: false, rejection: large }
  return { ok: true, value: { definition: refOf(version), data: frozenCopy(value as Data), accepted: true } }
}

/** Every property path the data has, objects and values alike (validated data: names are its Definition's). */
export function presentPaths(data: Data, at: PropertyPath = []): PropertyPath[] {
  return Object.keys(data).sort().flatMap((name) => {
    const path = [...at, name]
    const value = data[name]
    return kindOf(value) === 'object' ? [path, ...presentPaths(value as Data, path)] : [path]
  })
}

const errorKind = (error: unknown) => (error instanceof Error ? error.name : 'Error')

/**
 * The start: the Input hands on the Value it was supplied, already accepted by the boundary
 * (acceptValue), and only if it's exactly the version the Input expects.
 */
function start(step: FrozenStep, inputs: RunInputs): { evidence: StepEvidence; handed?: Handed } {
  const { definition, data } = inputs.start
  if (!step.expects || !sameDefinition(step.expects, definition)) {
    return { evidence: { stepId: step.id, outcome: { kind: 'not_attempted', reason: 'contract_mismatch', expected: refOf(step.expects ?? definition), actual: refOf(definition) } } }
  }
  return { evidence: { stepId: step.id, outcome: { kind: 'succeeded' }, output: refOf(definition), present: presentPaths(data) }, handed: { definition: refOf(definition), data } }
}

/** One Feature step, through the boundary. */
function invoke(step: FrozenStep, handed: Handed, inputs: RunInputs, shown: RunResult['shown'][number][]): { evidence: StepEvidence; handed?: Handed } {
  const base = { stepId: step.id, input: refOf(handed.definition) }
  const end = (outcome: StepOutcome) => ({ evidence: { ...base, outcome } })
  const implementation = step.feature ? executionFor(step.feature) : null
  if (!implementation) return end({ kind: 'not_attempted', reason: 'not_executable' })

  // 1. What it's handed resolves here, exactly, as a whole contract.
  const inputDefinition = inputs.resolve(handed.definition)
  if (!inputDefinition) return end({ kind: 'not_attempted', reason: 'not_found' })
  const inputContract = checkContract(inputDefinition, inputs.resolve)
  if (inputContract.length) return end({ kind: 'not_attempted', reason: 'invalid_contract', definition: refOf(inputDefinition), issues: inputContract })
  // 2. It is what it claims to be, whoever made it.
  const inputIssues = validate(inputDefinition, handed.data, inputs.resolve)
  if (inputIssues.length) return end({ kind: 'not_attempted', reason: 'invalid_input', issues: inputIssues })
  const data = frozenCopy(handed.data)

  if (implementation.kind === 'pass-through') {
    const seen: Data[] = []
    let returned: unknown
    try {
      returned = implementation.run(data, { inspect: (d) => seen.push(frozenCopy(d)) })
    } catch (error) {
      return end({ kind: 'failed', reason: 'threw', error: errorKind(error) })
    }
    // 4. Pass-through means exactly that: the same data, with the same Definition version.
    if (!sameData(returned, data)) return end({ kind: 'failed', reason: 'pass_through_broken' })
    for (const d of seen) shown.push({ stepId: step.id, data: d })
    return { evidence: { ...base, outcome: { kind: 'succeeded' }, output: refOf(handed.definition), present: presentPaths(data) }, handed: { definition: refOf(handed.definition), data } }
  }

  // 3. A Mapping step runs only its applied version: with none, there's nothing to run.
  const mapping = step.mapping ?? null
  if (!mapping) return end({ kind: 'not_attempted', reason: 'not_configured' })
  const properties = inputs.properties(mapping)
  const outputDefinition = inputs.resolve(mapping.output)
  if (!properties || !inputs.resolve(mapping.input) || !outputDefinition) return end({ kind: 'not_attempted', reason: 'not_found' })
  // Exact identity: alike isn't enough.
  if (!sameDefinition(mapping.input, handed.definition)) return end({ kind: 'not_attempted', reason: 'contract_mismatch', expected: refOf(mapping.input), actual: refOf(handed.definition) })
  const outputContract = checkContract(outputDefinition, inputs.resolve)
  if (outputContract.length) return end({ kind: 'not_attempted', reason: 'invalid_contract', definition: refOf(outputDefinition), issues: outputContract })
  const mappingIssues = checkMapping(properties, inputDefinition, outputDefinition, { operations: implementation.operations, resolve: inputs.resolve })
  if (mappingIssues.length) return end({ kind: 'not_attempted', reason: 'invalid_mapping', issues: mappingIssues })

  let produced: unknown
  try {
    produced = implementation.run(data, frozenCopy(properties))
  } catch (error) {
    return end({ kind: 'failed', reason: 'threw', error: errorKind(error) })
  }
  // 4. Nothing leaves unless it satisfies the output contract.
  const outputIssues = validate(outputDefinition, produced, inputs.resolve)
  if (outputIssues.length) return end({ kind: 'failed', reason: 'invalid_output', issues: outputIssues })
  const made = frozenCopy(produced as Data)
  return { evidence: { ...base, outcome: { kind: 'succeeded' }, output: refOf(outputDefinition), present: presentPaths(made) }, handed: { definition: refOf(outputDefinition), data: made } }
}

/**
 * Runs the composition's steps in order: the start, then each Feature step on what the one before it
 * handed on. Once a step hands nothing on, every step after it is not reached. Succeeded only when
 * every step did.
 */
export function runComposition(steps: readonly FrozenStep[], inputs: RunInputs): RunResult {
  const evidence: StepEvidence[] = []
  const shown: RunResult['shown'][number][] = []
  let handed: Handed | undefined
  let stopped = false
  for (const step of steps) {
    if (stopped) {
      evidence.push({ stepId: step.id, outcome: { kind: 'not_attempted', reason: 'not_reached' } })
      continue
    }
    const result = step.kind !== 'feature'
      ? start(step, inputs)
      : handed ? invoke(step, handed, inputs, shown) : { evidence: { stepId: step.id, outcome: { kind: 'not_attempted', reason: 'not_reached' } } as StepEvidence }
    evidence.push(result.evidence)
    handed = result.handed
    if (!handed) stopped = true
  }
  const outcome = evidence.every((e) => e.outcome.kind === 'succeeded') ? 'succeeded' : 'failed'
  const input = { definition: refOf(inputs.start.definition), data: inputs.start.data }
  // The output is what the last step handed on, and only when every step succeeded.
  const output = outcome === 'succeeded' && handed ? { definition: refOf(handed.definition), data: handed.data } : null
  return { outcome, steps: evidence, shown, values: { input, output } }
}
