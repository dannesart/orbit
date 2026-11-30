// Contextual input (Mission #55A, Related to #55). A Transform receives its input from the step
// connected into it; it never decides what's sent. Its Mapping, though, reads one exact Definition
// version, and that contract is never changed by connecting. So there are three contracts, kept apart:
//
//   incoming  what reaches the Transform along its connection (flow.ts incomingTo): derived, never stored
//   applied   what the applied Mapping reads: the only one that runs
//   draft     what the unapplied draft reads: applied only by Apply
//
// When they differ, the author may reconcile them, explicitly: configureFor makes a draft that reads
// exactly what arrives. Only the draft changes (undoable, like any edit); the applied Mapping, its
// versions and the evidence of every run stay exactly as they are; Apply remains the authority. A
// changed input contract is a different Mapping identity (config.ts mappingIdFor): a new pair starts
// at v1, and a pair configured before continues its own versions.
import { type DefinitionRef, propertyPathWords, refOf, sameDefinition } from '#shared/features/definitions'
import { contractCompatibility } from '#shared/features/features'
import { A1 } from '../features/experiment'
import { type ApplyContext, type Configuration, type TransformDraft, appliedOf, assessApply, inputOf, outputOf, scopeOf } from './config'
import type { Incoming } from './flow'
import { readingOf } from './reading'
import { reconcile } from './switching'

/**
 * How the three contracts stand:
 *   none      nothing is connected into the Transform: nothing is known to arrive (its configuration is kept)
 *   unknown   it's connected, but what arrives isn't known yet
 *   agree     what arrives, what's applied and what the draft reads are the same exact version
 *   differs   at least one of them is another Definition or version
 */
export type InputSituation = 'none' | 'unknown' | 'agree' | 'differs'

export interface InputContracts {
  readonly situation: InputSituation
  readonly incoming: DefinitionRef | null
  /** What the applied Mapping reads; null while nothing is applied (an unconfigured Transform). */
  readonly applied: DefinitionRef | null
  /** What the draft reads; null while it reads nothing yet. */
  readonly draft: DefinitionRef | null
  /** What arrives is exactly what the applied Mapping reads (false when nothing known arrives). */
  readonly incomingFitsApplied: boolean
  /** What arrives is exactly what the draft reads (false when nothing known arrives). */
  readonly incomingFitsDraft: boolean
  /** The draft reads something other than the applied Mapping: an unapplied change of input. */
  readonly draftChanged: boolean
}

/** What reaches the Transform: whether anything is connected into it, and what it hands on, if known (flow.ts incomingTo). */
export interface Arriving {
  readonly connected: boolean
  readonly ref: DefinitionRef | null
}
export const arriving = (incoming: Incoming): Arriving => ({ connected: !!incoming.from, ref: incoming.ref })

/**
 * The three contracts, compared exactly (identity and version, never shape). With nothing applied,
 * they never agree: there's no applied contract to agree with (an unconfigured Transform).
 */
export function inputContracts(incoming: Arriving, config: Configuration, draft: TransformDraft): InputContracts {
  const mapping = appliedOf(config)
  const applied = mapping ? refOf(mapping.from) : null
  const read = inputOf(draft)
  const reads = read ? refOf(read) : null
  const ref = incoming.connected && incoming.ref ? refOf(incoming.ref) : null
  const same = (a: DefinitionRef | null, b: DefinitionRef | null) => !!a && !!b && sameDefinition(a, b)
  const incomingFitsApplied = same(ref, applied)
  const incomingFitsDraft = same(ref, reads)
  const draftChanged = applied ? !same(reads, applied) : !!reads
  const situation: InputSituation = !incoming.connected ? 'none' : !ref ? 'unknown' : incomingFitsApplied && !draftChanged ? 'agree' : 'differs'
  return { situation, incoming: ref, applied, draft: reads, incomingFitsApplied, incomingFitsDraft, draftChanged }
}

/** "Configure for …": available with the draft it makes, or unavailable and why. */
export type ConfigureOffer =
  | {
    readonly ok: true
    /** The incoming version, in words: "Candidate · v2". */
    readonly label: string
    readonly ref: DefinitionRef
    /** The draft reading exactly `ref`, its mappings sorted (carried over or set aside). */
    readonly draft: TransformDraft
    /** How many mappings are carried over, and how many set aside (kept, not applied). */
    readonly carried: number
    readonly setAside: number
  }
  | { readonly ok: false; readonly label: string; readonly ref: DefinitionRef; readonly reason: string }

/**
 * A draft that reads exactly `incoming` (identity and version), for the Transform version the step
 * pins. Only the draft: nothing is applied, no Feature version changes, and nothing is discarded.
 *
 * Mappings are sorted by the existing rules (switching.ts reconcile: the same property name, a value
 * of its type) and then by the authority itself: the draft is assessed exactly as Apply would assess
 * it (assessApply, with the step's Transform version and workspace), and any mapping it finds invalid
 * or incompatible is set aside too, until none is. A matching name and type alone never carries a
 * mapping over. Something unfinished (a required property nothing makes yet) isn't wrong: it stays,
 * as the next thing to do.
 *
 * Unavailable, and why, when the incoming version can't be found here or the pinned Transform version
 * can't take it at all. Another version is never chosen for the author.
 */
export function configureFor(config: Configuration, draft: TransformDraft, incoming: DefinitionRef, step: ApplyContext, options: { readonly derived?: boolean } = {}): ConfigureOffer {
  const scope = scopeOf(config, step.workspaceId)
  const ref = refOf(incoming)
  const label = scope.label(ref)
  const input = scope.resolve(ref)
  if (!input) return { ok: false, label, ref, reason: `${label} can’t be found here, so nothing can be configured to read it.` }
  const refused = contractCompatibility(step.feature, input)
  if (refused.length) {
    const places = refused.map(propertyPathWords)
    const where = places.length > 3 ? `${places.slice(0, 3).join(', ')} and ${places.length - 3} more` : places.join(', ')
    return { ok: false, label, ref, reason: `Transform v${step.feature.version} can’t read ${label}: it has objects or other Definitions inside it (${where}). Choosing another Transform version is up to you.` }
  }
  // The draft's own convention: Definition A · v1 is read when no other input is named. Taken from
  // what arrives (derived) or chosen: chosen clears the mark, so it's never followed automatically again.
  const { inputDerived: _, ...rest } = draft
  const reading: TransformDraft = { ...rest, input: sameDefinition(ref, A1) ? undefined : ref, ...(options.derived ? { inputDerived: true as const } : {}) }
  // No output chosen yet: nothing to sort the mappings against, so they stay as they are.
  const target = outputOf(config, reading, scope)
  if (target.kind === 'none') return { ok: true, label, ref, draft: reading, carried: reading.properties.length, setAside: (reading.aside ?? []).length }
  let next = reconcile(reading, input, target.definition, readingOf(step.feature, scope.resolve))
  // Then the authority: whatever it finds wrong in a carried-over mapping is set aside, until nothing is.
  for (let i = 0; i <= next.properties.length; i++) {
    const wrong = new Set(assessApply(config, next, step).problems
      .filter((p) => p.index !== null && (p.category === 'invalid' || p.category === 'incompatible'))
      .map((p) => p.index!))
    if (!wrong.size) break
    next = {
      ...next,
      properties: next.properties.filter((_, at) => !wrong.has(at)),
      aside: [...next.properties.filter((_, at) => wrong.has(at)), ...(next.aside ?? [])],
    }
  }
  return { ok: true, label, ref, draft: next, carried: next.properties.length, setAside: (next.aside ?? []).length }
}

/**
 * An unconfigured Transform's first input, taken from what arrives (Mission #55B): the draft reading
 * exactly the incoming version, or null when it must stay as it is. Only while nothing is applied,
 * only over an input that's unset or was itself taken from what arrives (never one chosen), only while
 * there's no mapping work (mappings in use or set aside), and only for a version that resolves here
 * and the pinned Transform version can read. Otherwise the draft is kept, and reconciling is explicit
 * (configureFor). Nothing arriving (disconnected, or not known yet) never clears an input.
 */
export function firstInput(config: Configuration, draft: TransformDraft, incoming: DefinitionRef | null, step: ApplyContext): TransformDraft | null {
  if (config.mapping || !incoming) return null
  if (draft.input != null && !draft.inputDerived) return null
  if (draft.properties.length || draft.aside?.length) return null
  const reads = inputOf(draft)
  if (reads && sameDefinition(reads, incoming)) return null
  const offer = configureFor(config, draft, incoming, step, { derived: true })
  return offer.ok ? offer.draft : null
}
