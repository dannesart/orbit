import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
  FEATURES, type Feature, type FeatureVersion, featureById, featureKey, latestVersion, offeredVersions, resolvableWords, resolveFeature,
} from '../shared/features/featureCatalogue'
import { parseGraph } from '../shared/features/workflowGraph'
import { executionFor, executionProblems } from '../server/execution/features'
import { STEP_CHOICES, featureSpecPath } from '../app/workflows/steps'
import { availabilityOf, contractKindWords, featurePath, featuresViewOf, searchFeatures, versionRange } from '../app/features/library'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const versions = () => FEATURES.flatMap((f) => f.versions.map((v) => ({ feature: f, version: v })))
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16)

describe('Orbit’s Feature catalogue', () => {
  it('has exactly the Features steps already use, by their exact, unchanged identities', () => {
    expect(versions().map(({ version }) => featureKey(version))).toEqual(['orbit.console@1', 'orbit.transform@1'])
    expect(FEATURES.map((f) => [f.id, f.name, f.origin])).toEqual([
      ['orbit.console', 'Console', { kind: 'orbit' }],
      ['orbit.transform', 'Transform', { kind: 'orbit' }],
    ])
  })

  it('pins every published version’s specification: changing one means a new version', () => {
    // A failure here means a published version's specification changed. Don't update the pin:
    // publish the change as a new version instead, and leave this one exactly as it is.
    // The pin covers the specification only, every field of it: implementation availability is a
    // separate fact that changes as Orbit builds things (pinned on its own, below). These pins were
    // taken from the specifications exactly as published: the same versions whose whole records were
    // pinned before as 8fdde5ecce7765f7 and 792ac366004d43c6.
    const specificationOf = ({ implementation: _implementation, ...specification }: FeatureVersion) => specification
    expect(Object.fromEntries(versions().map(({ version }) => [featureKey(version), sha(specificationOf(version))]))).toEqual({
      'orbit.console@1': '3b04219e9898e704',
      'orbit.transform@1': '05017fca161a3a93',
    })
  })

  it('states what Orbit can do with each version today, apart from its specification', () => {
    // Implementation availability changes only when the implementation exists and is tested (features.md):
    // Transform's configuration becomes available only when the whole Mapping configuration journey works.
    expect(Object.fromEntries(versions().map(({ version }) => [featureKey(version), version.implementation]))).toEqual({
      'orbit.console@1': { configuration: 'none-needed', execution: 'available' }, // runs (M9.1)
      'orbit.transform@1': { configuration: 'available', execution: 'available' }, // configured in Mapping Studio (M8.2); runs (M9.1)
    })
  })

  it('is frozen all the way down, so nothing holding it can change it', () => {
    const frozen = (value: unknown): boolean =>
      !value || typeof value !== 'object' || (Object.isFrozen(value) && Object.values(value).every(frozen))
    expect(frozen(FEATURES)).toBe(true)
  })

  it('specifies each version fully: purpose, contract, configuration, behaviour, failures, effects and examples', () => {
    for (const { version } of versions()) {
      const key = featureKey(version)
      expect(version.purpose, key).not.toBe('')
      expect(version.behaviour.length, key).toBeGreaterThan(0)
      expect(version.effects.length, key).toBeGreaterThan(0)
      expect(version.examples.length, key).toBeGreaterThan(0)
      expect(version.failures.some((f) => f.when === 'before'), key).toBe(true)
      expect(version.failures.some((f) => f.when === 'during'), key).toBe(true)
      expect(new Set(version.failures.map((f) => f.code)).size, key).toBe(version.failures.length)
    }
  })

  it('has pass-through and configured contracts, and nothing forces a fixed one', () => {
    const console1 = resolveFeature({ id: 'orbit.console', version: 1 })!.version
    const transform1 = resolveFeature({ id: 'orbit.transform', version: 1 })!.version
    expect(console1.contract.kind).toBe('pass-through')
    expect(console1.configuration).toBeNull()
    expect(transform1.contract).toMatchObject({ kind: 'configured', by: 'mapping' })
    expect(transform1.configuration?.name).toBe('A Mapping')
    expect(transform1.operations.map((o) => o.name)).toEqual(['trim', 'join', 'firstCharacter', 'uppercase', 'lowercase'])
    // A pass-through version hands on exactly what it received, in every one of its examples.
    for (const x of console1.examples) expect(x.output).toEqual(x.input)
    expect(contractKindWords(console1.contract).label).toBe('Pass-through')
    expect(contractKindWords(transform1.contract).label).toBe('Configured')
  })

  it('works its Transform example the way the specification says, operation by operation', () => {
    const first = (text: string) => { const c = text.normalize('NFC').codePointAt(0); return c === undefined ? '' : String.fromCodePoint(c) }
    const x = resolveFeature({ id: 'orbit.transform', version: 1 })!.version.examples[0]!
    const { firstName, lastName } = x.input.data as { firstName: string; lastName: string }
    expect(x.output.data).toEqual({
      initials: [first(firstName.trim()), first(lastName)].join(''),
      displayName: [firstName.trim(), lastName.toUpperCase()].join(' '),
    })
  })
})

describe('specification and implementation are told apart', () => {
  it('never claims that anything runs or can be configured when it can’t', () => {
    // Runs exactly when its server implementation exists, under its exact identity (server/execution/features.ts).
    expect(executionProblems()).toEqual([])
    for (const { version } of versions()) {
      expect(version.implementation.execution === 'available', featureKey(version)).toBe(!!executionFor(version))
      // Nothing to configure exactly when the specification has no configuration.
      expect(version.implementation.configuration === 'none-needed', featureKey(version)).toBe(version.configuration === null)
    }
    // Transform v1 is configured in Mapping Studio, with the whole journey built (M8.2).
    expect(resolveFeature({ id: 'orbit.transform', version: 1 })!.version.implementation.configuration).toBe('available')
  })

  it('says each fact on its own: specified, offered, configurable, runnable', () => {
    const transform = availabilityOf(resolveFeature({ id: 'orbit.transform', version: 1 })!.version)
    expect(transform.map((a) => [a.label, a.short, a.state])).toEqual([['Specified', 'Yes', 'yes'], ['Selectable', 'Yes', 'yes'], ['Configurable', 'Yes', 'yes'], ['Executable', 'Yes', 'yes']])
    expect(transform.find((a) => a.key === 'execution')!.text).toBe('Runs in Orbit.')
    const console1 = availabilityOf(resolveFeature({ id: 'orbit.console', version: 1 })!.version)
    expect(console1.find((a) => a.key === 'configuration')).toMatchObject({ state: 'none', text: 'Nothing to configure.' })
    const withdrawn = availabilityOf({ offered: false, implementation: { configuration: 'available', execution: 'available' } })
    expect(withdrawn.map((a) => [a.key, a.state])).toEqual([['specified', 'yes'], ['offered', 'no'], ['configuration', 'yes'], ['execution', 'yes']])
  })
})

describe('resolvable and offered are separate', () => {
  // A catalogue where Console v1 is withdrawn from new steps and v2 is offered: an illustration for
  // the rule only, never Orbit's catalogue.
  const base = FEATURES[0]!
  const catalogue: Feature[] = [{ ...base, versions: [{ ...base.versions[0]!, offered: false }, { ...base.versions[0]!, version: 2, offered: true }] }]

  it('still resolves a version that’s no longer offered, exactly; never one that doesn’t exist', () => {
    expect(resolveFeature({ id: 'orbit.console', version: 1 }, catalogue)?.version.version).toBe(1)
    expect(resolveFeature({ id: 'orbit.console', version: 3 }, catalogue)).toBeNull()
    expect(resolveFeature({ id: 'orbit.console', version: '1' }, catalogue)).toBeNull()
    expect(resolveFeature({ id: 'example', version: 1 })).toBeNull() // Example data isn't a Feature
    expect(featureById('toString')).toBeNull()
    expect(offeredVersions(catalogue).map(({ version }) => featureKey(version))).toEqual(['orbit.console@2'])
    expect(latestVersion(catalogue[0]!).version).toBe(2)
    expect(versionRange(catalogue[0]!)).toBe('v1 – v2')
  })

  it('offers the Designer exactly the offered versions, after Example data, from the catalogue', () => {
    expect(STEP_CHOICES.map((c) => [c.key, c.icon, c.title, c.text])).toEqual([
      ['example', 'example', 'Example data', 'Where the flow starts'],
      ['orbit.console@1', 'console', 'Console', 'Shows what reaches it'],
      ['orbit.transform@1', 'transform', 'Transform', 'Makes new information from what reaches it'],
    ])
  })

  it('lets a draft keep any version the catalogue resolves, and says which those are', () => {
    const step = (feature: unknown) => ({ id: ID(1), kind: 'feature', feature, position: { x: 0, y: 0 } })
    for (const { version } of versions()) {
      expect(parseGraph({ steps: [step({ id: version.id, version: version.version })], connections: [] })).toMatchObject({ graph: { steps: [{ feature: { id: version.id, version: version.version } }] } })
    }
    expect(resolvableWords()).toBe('Console v1 or Transform v1')
  })
})

describe('the Feature Library', () => {
  it('finds Features by name or purpose, ignoring case, and remembers grid or list apart', () => {
    expect(searchFeatures(FEATURES, '  CONSOLE ').map((f) => f.id)).toEqual(['orbit.console'])
    expect(searchFeatures(FEATURES, 'new information').map((f) => f.id)).toEqual(['orbit.transform'])
    expect(searchFeatures(FEATURES, 'orbit.console')).toEqual([]) // identities aren’t on its cards
    expect(searchFeatures(FEATURES, '')).toHaveLength(FEATURES.length)
    expect([featuresViewOf('list'), featuresViewOf('grid'), featuresViewOf('x'), featuresViewOf(null)]).toEqual(['list', 'grid', 'grid', 'grid'])
  })

  it('leads to a Feature, or exactly one of its versions, in the workspace', () => {
    expect(featurePath('w1', 'orbit.console')).toBe('/w/w1/features/orbit.console')
    expect(featurePath('w1', 'orbit.console', 1)).toBe('/w/w1/features/orbit.console?version=1')
    expect(featureSpecPath('w1', { id: 'orbit.transform', version: 1 })).toBe('/w/w1/features/orbit.transform?version=1')
  })
})
