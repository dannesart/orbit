// The Feature Library's words and addresses, apart from its pages so they can be tested without a
// browser. Everything said about a Feature comes from Orbit's Feature catalogue
// (shared/features/featureCatalogue.ts); this only says it for people.
import type { Feature, FeatureContract, FeatureImplementation, FeatureVersion } from '#shared/features/featureCatalogue'

/** The Library. */
export const featuresPath = (workspaceId: string) => `/w/${workspaceId}/features`

/** A Feature's page: its latest version, or exactly `version`. */
export const featurePath = (workspaceId: string, id: string, version?: number) =>
  `${featuresPath(workspaceId)}/${encodeURIComponent(id)}${version === undefined ? '' : `?version=${version}`}`

/** "v1", or "v1 – v3" across several. */
export const versionRange = (feature: Feature) => {
  const first = feature.versions[0]!.version
  const last = feature.versions.at(-1)!.version
  return first === last ? `v${last}` : `v${first} – v${last}`
}

/** What kind of contract it has, in words. */
export function contractKindWords(contract: FeatureContract): { label: string; text: string } {
  if (contract.kind === 'pass-through') {
    return { label: 'Pass-through', text: 'What it hands on is exactly what it received.' }
  }
  return { label: 'Configured', text: 'Its Mapping gives its contracts: what it reads, and what it builds.' }
}

export interface AvailabilityLine {
  key: 'specified' | 'offered' | 'configuration' | 'execution'
  /** What it is asked: specified, selectable (offered for new steps), configurable, executable. */
  label: string
  /** The answer, in a word or two. */
  short: string
  /** The answer, in a sentence. */
  text: string
  /** 'yes' reassures, 'no' says plainly it isn't so, 'none' needs nothing. */
  state: 'yes' | 'no' | 'none'
}

/**
 * What a version is, and separately what Orbit can do with it today: specified, selectable for new
 * steps, configurable, executable. Each from its own fact in the catalogue, never one from another,
 * and never claiming more than is so: a specification is not evidence that anything has run.
 */
export function availabilityOf(version: Pick<FeatureVersion, 'offered' | 'implementation'>): AvailabilityLine[] {
  const impl: FeatureImplementation = version.implementation
  return [
    { key: 'specified', label: 'Specified', short: 'Yes', state: 'yes', text: 'What this version does is decided, and never changes.' },
    version.offered
      ? { key: 'offered', label: 'Selectable', short: 'Yes', state: 'yes', text: 'Can be added to a Workflow as a step.' }
      : { key: 'offered', label: 'Selectable', short: 'No longer', state: 'no', text: 'Not offered for new steps. Steps that already use it stay valid.' },
    impl.configuration === 'none-needed'
      ? { key: 'configuration', label: 'Configurable', short: 'Not needed', state: 'none', text: 'Nothing to configure.' }
      : impl.configuration === 'available'
        ? { key: 'configuration', label: 'Configurable', short: 'Yes', state: 'yes', text: 'Can be configured in Orbit.' }
        : { key: 'configuration', label: 'Configurable', short: 'Not yet', state: 'no', text: 'Can’t be configured in Orbit yet.' },
    impl.execution === 'available'
      ? { key: 'execution', label: 'Executable', short: 'Yes', state: 'yes', text: 'Runs in Orbit.' }
      : { key: 'execution', label: 'Executable', short: 'Not yet', state: 'no', text: 'Doesn’t run in Orbit yet. Nothing here is the result of a run.' },
  ]
}

/** The Features whose name or purpose contains the search, ignoring case and surrounding spaces; all for an empty one. */
export function searchFeatures(features: readonly Feature[], query: string): Feature[] {
  const q = query.trim().toLocaleLowerCase()
  if (!q) return [...features]
  return features.filter((f) => f.name.toLocaleLowerCase().includes(q) || f.versions.at(-1)!.purpose.toLocaleLowerCase().includes(q))
}

/** Cards in a grid, or compact rows: remembered per browser, apart from the other Libraries' choices. */
export type FeaturesView = 'grid' | 'list'
export const FEATURES_VIEW_KEY = 'orbit:features-view'
export const featuresViewOf = (stored: unknown): FeaturesView => (stored === 'list' ? 'list' : 'grid')

/** The parts of a Feature's specification, as its tabs. */
export const SPEC_PARTS = [
  { key: 'overview', label: 'Overview' },
  { key: 'contracts', label: 'Contracts' },
  { key: 'behaviour', label: 'Behaviour' },
  { key: 'examples', label: 'Examples' },
] as const
export type SpecPart = (typeof SPEC_PARTS)[number]['key']

/** Data, as it's shown in an example: JSON, two spaces. */
export const dataText = (data: unknown) => JSON.stringify(data, null, 2)
