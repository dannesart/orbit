// How Orbit runs exact, published Feature versions: server-only implementations, each registered
// under the identity of the version it fulfils (docs/domain/features.md, "Server-only execution").
// A Feature stays small: it receives plain, already-validated, frozen data and returns data. It never
// sees Records, workspaces, Definition references or storage; the execution boundary (boundary.ts)
// does everything around it. From the approved experiment (d166c65, shared/features/features.ts).
//
// Completeness is checked, not assumed (executionProblems, and a test): every version whose
// implementation says it can run has exactly one implementation here; none is here for a version the
// catalogue doesn't have; each one's kind of contract is its version's.
import type { Data } from '#shared/features/definitions'
import { FEATURES, type FeatureRef, featureKey, resolveFeature } from '#shared/features/featureCatalogue'
import { mappingImplementationFor } from '#shared/features/featureImplementations'
import type { MappingProperty, OperationTable } from '#shared/features/mappings'
import { build } from './evaluate'
import { type OperationBehaviour, TRANSFORM_V1_BEHAVIOUR } from './operations'

/** A pass-through Feature: shows (inspects) what it receives, and hands it on. */
export interface PassThroughExecution {
  readonly kind: 'pass-through'
  readonly feature: FeatureRef
  readonly run: (data: Data, context: { readonly inspect: (seen: Data) => void }) => unknown
}

/** A Feature configured by a Mapping: builds its output from its input, as the Mapping says. */
export interface MappingExecution {
  readonly kind: 'mapping'
  readonly feature: FeatureRef
  /** The signatures its Mappings are checked against (shared: featureImplementations.ts). */
  readonly operations: OperationTable
  readonly run: (data: Data, properties: readonly MappingProperty[]) => unknown
}

export type FeatureExecution = PassThroughExecution | MappingExecution

/** Orbit.Console v1: shows exactly what it receives, to whoever is running the flow, and hands it on. */
const CONSOLE_V1: PassThroughExecution = Object.freeze({
  kind: 'pass-through',
  feature: Object.freeze({ id: 'orbit.console', version: 1 }),
  run: (data: Data, { inspect }: { inspect: (seen: Data) => void }) => {
    inspect(data)
    return data
  },
})

/** Orbit.Transform v1: each property built from its source, with exactly its own five operations. */
const TRANSFORM_V1: MappingExecution = Object.freeze({
  kind: 'mapping',
  feature: Object.freeze({ id: 'orbit.transform', version: 1 }),
  operations: mappingImplementationFor({ id: 'orbit.transform', version: 1 })!.operations,
  run: (data: Data, properties: readonly MappingProperty[]) => build(properties, data, TRANSFORM_V1_BEHAVIOUR as Readonly<Record<string, OperationBehaviour>>),
})

/** Every server implementation, by the exact Feature version it runs. */
export const FEATURE_EXECUTIONS: readonly FeatureExecution[] = Object.freeze([CONSOLE_V1, TRANSFORM_V1])

/** The implementation that runs exactly this version, or null: never another version's. */
export function executionFor(ref: FeatureRef): FeatureExecution | null {
  const resolved = resolveFeature(ref)
  if (!resolved || resolved.version.implementation.execution !== 'available') return null
  return FEATURE_EXECUTIONS.find((e) => featureKey(e.feature) === featureKey(resolved.version)) ?? null
}

/** What's wrong with the registrations, in words (none: every runnable version runs, and nothing else). */
export function executionProblems(): string[] {
  const problems: string[] = []
  const runnable = FEATURES.flatMap((f) => f.versions).filter((v) => v.implementation.execution === 'available')
  for (const v of runnable) {
    const found = FEATURE_EXECUTIONS.filter((e) => featureKey(e.feature) === featureKey(v))
    if (found.length !== 1) problems.push(`${featureKey(v)} says it runs, and has ${found.length} implementations`)
    const kind = v.contract.kind === 'pass-through' ? 'pass-through' : 'mapping'
    if (found[0] && found[0].kind !== kind) problems.push(`${featureKey(v)} is ${v.contract.kind}, and its implementation is ${found[0].kind}`)
  }
  for (const e of FEATURE_EXECUTIONS) {
    const v = resolveFeature(e.feature)?.version
    if (!v) problems.push(`${featureKey(e.feature)} is implemented, and isn’t in the catalogue`)
    else if (v.implementation.execution !== 'available') problems.push(`${featureKey(e.feature)} is implemented, and its catalogue entry says it doesn’t run`)
  }
  return problems
}
