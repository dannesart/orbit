// Implementations of exact, published Feature versions: what Orbit has built to fulfil a version's
// specification, registered under that version's exact identity (docs/domain/features.md). Only the
// parts that are safe to run anywhere live here, in shared code; anything that reaches outside Orbit,
// and running a version, are server-only.
//
// A specification (featureCatalogue.ts) is the one authority on what a version is and does, for people
// and for Orbit, and it never changes. An implementation fulfils it, and says nothing it doesn't: a test
// holds each implementation to its version's specification (the same operations, in the same order,
// the same arity, the same result). Implementing a version never edits its specification.
//
// Today: Orbit.Transform v1's operation signatures, the types of the five operations its specification
// lists. They're shared by everything that needs them: the Mapping checker now (mappings.ts), and the
// evaluator that runs Mappings later (Mission 9; the approved experiment's evaluator, d166c65
// shared/features/mappings.ts evaluate/evaluatePresent, takes exactly these signatures plus each
// operation's behaviour). What each operation does when it runs isn't here yet.
import { type FeatureRef, featureKey, resolveFeature } from './featureCatalogue'
import { type OperationTable, operationTable } from './mappings'

/** The implementation of a Feature version configured by a Mapping: the signatures of the operations its Mappings may call. */
export interface MappingImplementation {
  readonly kind: 'mapping'
  readonly feature: FeatureRef
  readonly operations: OperationTable
}

/** Orbit.Transform v1: its specification's five text operations, in order, by type. */
const TRANSFORM_V1: MappingImplementation = Object.freeze({
  kind: 'mapping',
  feature: Object.freeze({ id: 'orbit.transform', version: 1 }),
  operations: operationTable({
    trim: { params: ['string'], returns: 'string' },
    join: { params: ['string[]', 'string'], returns: 'string' },
    firstCharacter: { params: ['string'], returns: 'string' },
    uppercase: { params: ['string'], returns: 'string' },
    lowercase: { params: ['string'], returns: 'string' },
  }),
})

/** Every implementation, by the exact Feature version it fulfils. */
export const FEATURE_IMPLEMENTATIONS: readonly MappingImplementation[] = Object.freeze([TRANSFORM_V1])

/**
 * The Mapping implementation of exactly this Feature version, or null: a version that isn't configured
 * by a Mapping, one without an implementation, or one that doesn't exist. Never another version's.
 */
export function mappingImplementationFor(ref: { id: unknown; version: unknown }): MappingImplementation | null {
  const resolved = resolveFeature(ref)
  if (!resolved || resolved.version.contract.kind !== 'configured' || resolved.version.contract.by !== 'mapping') return null
  return FEATURE_IMPLEMENTATIONS.find((c) => featureKey(c.feature) === featureKey(resolved.version)) ?? null
}
