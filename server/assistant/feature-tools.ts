// Feature discovery for assistants (F3): two read-only MCP tools over Orbit's one Feature catalogue
// (shared/features/featureCatalogue.ts), under the Read Features capability. They keep no description,
// behaviour or availability of their own: every word about a Feature comes from its registration
// (docs/domain/features.md, "One Feature, one authoritative home"), mapped to the response contract
// below and nothing more.
//
// Every call checks the assistant's current authority for Read Features in the workspace it names, in
// one read-only snapshot, with content-free access evidence (tools.ts). A workspace it may not read
// Features in answers exactly as one that doesn't exist. A Feature version is resolved by its exact
// identity only: an unknown id or version is refused, never answered with another version.
//
// The catalogue is Orbit's own today, the same for every workspace; the workspace is still explicit, as
// authority is decided per workspace and other origins (installed Providers, published reusable
// Workflows) will be per workspace.
import { type McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { FEATURES, type Feature, type FeatureVersion, resolveFeature } from '#shared/features/featureCatalogue'
import type { Db } from '../utils/db'
import { isOrbitId } from '../utils/workspaces'
import { type AssistantPrincipal, READ_ONLY, authorizedRead, evidence, notAvailable, ok, refused } from './tools'

const CAPABILITY = 'read_features' as const

/** What every assistant connected to Orbit is told about Orbit's Features, once, up front. */
export const FEATURE_INSTRUCTIONS = `Orbit describes what can be done with information through Features. A Feature is an identity (featureId) with numbered versions; each version is a fixed specification of one behaviour. Use list_features and get_feature_version to read them in a workspace where list_workspaces gives you read_features.

- A Feature version's identity is its featureId and version together, never a name. Always name the exact version you mean. A published version's specification never changes: a different behaviour is a different version, and nothing moves a step to a newer version by itself.
- selectable: whether a version is offered for new steps. A version that isn't selectable is historical: it still resolves by its exact identity for whatever already names it, but isn't offered for new steps.
- A specification says what a version does. implementation says what Orbit can do with it today, as separate facts: configuration (available, not-built, or none-needed when there is nothing to configure) and execution (available or not-built). A version whose execution is not-built can't run in Orbit today, however complete its specification. Report availability exactly as Orbit states it.
- Contracts: pass-through hands on exactly what it received, with the same Definition version. configured takes the exact Definition versions it reads and makes from its configuration (get_feature_version says what it's configured with and what that must say). Neither kind fixes a Definition by itself.
- Choosing a Feature version for a step doesn't make the step ready to run: it may still need configuring, and the version may not be executable at all.
- A recommendation you make is not evidence that Definitions are compatible or that anything will run. Check the exact Definition versions involved against the contract, and say what is unknown.
- A version's examples are illustrations worked from its specification, never evidence of a run.
- Example data is not a Feature: it is a source step that starts a flow with data. It isn't listed here.`

// ---- The response contracts (what assistants receive) ----

const Origin = z.object({ kind: z.literal('orbit') }).describe('where the Feature comes from: today Orbit itself')

const Implementation = z.object({
  configuration: z.enum(['available', 'not-built', 'none-needed']).describe('whether Orbit can configure this version today; none-needed when there is nothing to configure'),
  execution: z.enum(['available', 'not-built']).describe('whether Orbit can run this version today'),
}).describe('what Orbit can do with this version today: separate from what it specifies')

const Selectable = z.boolean().describe('offered for new steps; false: historical, still resolvable by its exact identity')

const FeaturesOut = z.object({
  workspaceId: z.string(),
  features: z.array(z.object({
    featureId: z.string(),
    name: z.string().describe('what it is called now: for people, not identity'),
    summary: z.string(),
    origin: Origin,
    versions: z.array(z.object({
      version: z.number().int(),
      name: z.string().describe('the name this version was published with'),
      purpose: z.string(),
      selectable: Selectable,
      implementation: Implementation,
    })).describe('every published version, oldest first'),
  })),
})

const Data = z.record(z.string(), z.unknown())

const VersionOut = z.object({
  workspaceId: z.string(),
  featureId: z.string(),
  version: z.number().int(),
  name: z.string().describe('the name this version was published with'),
  featureName: z.string().describe('the Feature’s current name'),
  origin: Origin,
  purpose: z.string(),
  selectable: Selectable,
  contract: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('pass-through'), input: z.string(), output: z.string() }),
    z.object({ kind: z.literal('configured'), by: z.string().describe('what gives its contracts'), input: z.string(), output: z.string() }),
  ]),
  accepts: z.array(z.string()).describe('what it accepts as contracts'),
  configuration: z.object({
    name: z.string().describe('what it is configured with'),
    requirements: z.array(z.string()).describe('what that configuration must say'),
  }).nullable().describe('null: nothing to configure'),
  behaviour: z.array(z.string()),
  operations: z.array(z.object({ name: z.string(), signature: z.string(), text: z.string() })).describe('the operations this version owns; no other version’s'),
  failures: z.array(z.object({
    code: z.string(),
    when: z.enum(['before', 'during']).describe('before: refused before it runs; during: it ran, and its result went nowhere'),
    text: z.string(),
  })),
  effects: z.array(z.string()),
  examples: z.array(z.object({
    title: z.string(),
    input: z.object({ definition: z.string(), data: Data }),
    configuration: z.array(z.string()).optional(),
    output: z.object({ definition: z.string(), data: Data }),
    note: z.string().optional(),
  })).describe('illustrations worked from the specification by hand: never evidence of a run'),
  implementation: Implementation,
})

// ---- Mapping the catalogue to the contracts: its own words, renamed keys only ----

const versionSummary = (v: FeatureVersion) => ({ version: v.version, name: v.name, purpose: v.purpose, selectable: v.offered, implementation: v.implementation })

const featureSummary = (f: Feature) => ({ featureId: f.id, name: f.name, summary: f.summary, origin: f.origin, versions: f.versions.map(versionSummary) })

function versionOut(workspaceId: string, f: Feature, v: FeatureVersion) {
  return {
    workspaceId,
    featureId: f.id,
    version: v.version,
    name: v.name,
    featureName: f.name,
    origin: f.origin,
    purpose: v.purpose,
    selectable: v.offered,
    contract: v.contract,
    accepts: v.accepts,
    configuration: v.configuration,
    behaviour: v.behaviour,
    operations: v.operations,
    failures: v.failures,
    effects: v.effects,
    examples: v.examples,
    implementation: v.implementation,
  }
}

const NOT_AVAILABLE = notAvailable(CAPABILITY)
const UNKNOWN_VERSION = 'There is no Feature version with exactly that featureId and version. Use list_features to see every Feature and its versions.'

/** Registers the Feature tools on `server`, for the assistant `who` (one MCP request). */
export function registerFeatureTools(server: McpServer, db: Db, who: AssistantPrincipal) {
  server.registerTool('list_features', {
    title: 'List Features',
    description: 'The Features available in one workspace, each with its identity (featureId), current name, summary, origin and every published version (oldest first): its name, purpose, whether it is selectable for new steps or historical, and what Orbit can do with it today (configuration and execution). Read one version in full with get_feature_version.',
    inputSchema: z.object({ workspaceId: z.string().describe('a workspaceId from list_workspaces with read_features') }),
    outputSchema: FeaturesOut,
    annotations: READ_ONLY,
  }, async ({ workspaceId }) => {
    if (!isOrbitId(workspaceId)) {
      evidence('list_features', CAPABILITY, who, null, 'invalid')
      return refused(NOT_AVAILABLE)
    }
    const features = await authorizedRead(db, who, workspaceId, CAPABILITY, async () => FEATURES)
    if (!features) {
      evidence('list_features', CAPABILITY, who, workspaceId, 'not_available')
      return refused(NOT_AVAILABLE)
    }
    evidence('list_features', CAPABILITY, who, workspaceId, 'allowed')
    return ok({ workspaceId, features: features.map(featureSummary) })
  })

  server.registerTool('get_feature_version', {
    title: 'Get a Feature version',
    description: 'Exactly one version of one Feature, by its exact identity: its full specification (purpose, contract, what it accepts, configuration requirements, behaviour, operations, failures, effects and examples), whether it is selectable, and what Orbit can do with it today. Never another version than the one asked for: an unknown featureId or version is refused.',
    inputSchema: z.object({
      workspaceId: z.string().describe('a workspaceId from list_workspaces with read_features'),
      featureId: z.string().max(200).describe('the Feature’s identity, as list_features gives it'),
      version: z.number().int().positive().describe('the exact version'),
    }),
    outputSchema: VersionOut,
    annotations: READ_ONLY,
  }, async ({ workspaceId, featureId, version }) => {
    if (!isOrbitId(workspaceId)) {
      evidence('get_feature_version', CAPABILITY, who, null, 'invalid')
      return refused(NOT_AVAILABLE)
    }
    const found = await authorizedRead(db, who, workspaceId, CAPABILITY, async () => ({ resolved: resolveFeature({ id: featureId, version }) }))
    if (!found) {
      evidence('get_feature_version', CAPABILITY, who, workspaceId, 'not_available')
      return refused(NOT_AVAILABLE)
    }
    if (!found.resolved) {
      evidence('get_feature_version', CAPABILITY, who, workspaceId, 'not_available')
      return refused(UNKNOWN_VERSION)
    }
    evidence('get_feature_version', CAPABILITY, who, workspaceId, 'allowed')
    return ok(versionOut(workspaceId, found.resolved.feature, found.resolved.version))
  })
}
