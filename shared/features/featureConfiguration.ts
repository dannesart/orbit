// What a Feature version is configured with, and the rules that configuration must meet, registered
// under the version's exact identity (docs/domain/features.md: configuration requirements and their
// validation live in shared code, beside the specification, so the Designer and the server use one
// validation). Only versions configured by a Mapping exist today: Orbit.Transform v1.
//
// Why this sits beside featureCatalogue.ts rather than inside it: each version's specification is
// pinned (test/feature-catalogue.test.ts), and its operations are specified there for people (name,
// signature in words, what each does). The checker needs those signatures as types. Writing them into
// the published specification would change it, which means a new version. So the typed signatures live
// here, under the same exact identity, and a test holds them to the specification: the same operations,
// in the same order, with the same number of parameters and the same result. One Feature, one
// authoritative home: the specification says what each operation is; this says only its types.
//
// What each operation does when it runs is execution, server-only and later: nothing here runs anything.
import { type FeatureRef, featureKey, resolveFeature } from './featureCatalogue'
import { type OperationTable, operationTable } from './mappings'

/** A Feature version configured by a Mapping: the operations its Mappings may call. */
export interface MappingConfiguration {
  readonly kind: 'mapping'
  readonly feature: FeatureRef
  readonly operations: OperationTable
}

/** Orbit.Transform v1: its five text operations (its specification's operations, in order). */
const TRANSFORM_V1: MappingConfiguration = Object.freeze({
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

/** Every configuration registration, by the exact Feature version it belongs to. */
export const FEATURE_CONFIGURATIONS: readonly MappingConfiguration[] = Object.freeze([TRANSFORM_V1])

/**
 * The Mapping configuration of exactly this Feature version, or null: a version that isn't configured
 * by a Mapping, or that doesn't exist. Never another version's.
 */
export function mappingConfigurationFor(ref: { id: unknown; version: unknown }): MappingConfiguration | null {
  const resolved = resolveFeature(ref)
  if (!resolved || resolved.version.contract.kind !== 'configured' || resolved.version.contract.by !== 'mapping') return null
  return FEATURE_CONFIGURATIONS.find((c) => featureKey(c.feature) === featureKey(resolved.version)) ?? null
}
