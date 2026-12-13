/**
 * A Transform step's Mapping draft, and the one assessment of whether it may be applied (the domain:
 * docs/domain/mappings.md). Pure and shared: the server assesses with it, authoritatively, on every
 * read and inside Apply; Mapping Studio (later) shows exactly the same assessment.
 *
 * A draft is work in progress, saved as it is: what it reads and what it builds (each an exact
 * Definition version, or not chosen yet), its output properties, and properties set aside (kept
 * exactly, never assessed or applied). Its sources may be unfinished or wrong: only their shape is
 * bounded here. What they mean is judged by the assessment, against exactly the draft's own contracts.
 *
 * The assessment, adapted from the approved experiment's assessApply (d166c65,
 * app/dev/designer/config.ts) to production's one Transform version and persisted Mappings:
 *   unresolved  a contract (or a Definition it reaches) can't be established in this workspace
 *   invalid     something is wrong whatever happens next (sources, types, places)
 *   incomplete  sound so far, but something isn't chosen or made yet
 *   unchanged   sound and complete, and exactly what's applied: nothing to apply
 *   applicable  sound, complete, and different from what's applied: Apply would make or point at a version
 */
import {
  type DefinitionRef, type DefinitionVersion, type Resolve, checkContract, kindOf, refOf, sameDefinition,
} from './definitions'
import { describeDefinitionIssue, refWords } from './definitionWords'
import { type FeatureRef, featureKey } from './featureCatalogue'
import type { MappingImplementation } from './featureImplementations'
import { type MappingIssue, type MappingProblemLocation, type MappingProperty, checkMapping, sameMappingProperties } from './mappings'
import { describeMappingIssue } from './mappingWords'

/** The most output properties a draft (and its properties set aside) may hold, each. */
export const MAPPING_PROPERTIES_MAX = 200
/** The largest draft, as JSON. */
export const MAPPING_DRAFT_SIZE_MAX = 200_000
/** The deepest a source may nest. */
export const MAPPING_SOURCE_DEPTH_MAX = 40
/** The longest output property name a draft may hold. */
export const MAPPING_NAME_MAX = 200

export interface MappingDraft {
  /** The exact Definition version it reads, or null while none is chosen. */
  readonly input: DefinitionRef | null
  /** The exact Definition version it builds, or null while none is chosen. */
  readonly output: DefinitionRef | null
  readonly properties: readonly MappingProperty[]
  /** Properties set aside: kept exactly, never assessed or applied. */
  readonly aside: readonly MappingProperty[]
}

export const emptyMappingDraft = (): MappingDraft => ({ input: null, output: null, properties: [], aside: [] })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isPlainObject = (v: unknown): v is Record<string, unknown> => kindOf(v) === 'object'
const exactKeys = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k))

/** An exact Definition version identity, or null for none chosen; anything else is refused. */
function parseRef(value: unknown): { ref: DefinitionRef | null } | null {
  if (value === null) return { ref: null }
  if (!isPlainObject(value) || !exactKeys(value, ['id', 'version'])) return null
  const { id, version } = value
  if (typeof id !== 'string' || !UUID.test(id) || typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) return null
  return { ref: { id: id.toLowerCase(), version } }
}

/** How deeply a JSON value nests (a scalar is 0). */
function depthOf(value: unknown, limit: number): number {
  if (Array.isArray(value)) return 1 + Math.max(0, ...value.map((v) => (limit <= 0 ? 0 : depthOf(v, limit - 1))))
  if (isPlainObject(value)) return 1 + Math.max(0, ...Object.values(value).map((v) => (limit <= 0 ? 0 : depthOf(v, limit - 1))))
  return 0
}

function parseList(value: unknown, what: string): { list: MappingProperty[] } | { problem: string } {
  if (!Array.isArray(value)) return { problem: `Send ${what} as a list.` }
  if (value.length > MAPPING_PROPERTIES_MAX) return { problem: `A draft holds at most ${MAPPING_PROPERTIES_MAX} ${what}.` }
  for (const [i, item] of value.entries()) {
    if (!isPlainObject(item) || !exactKeys(item, ['name', 'source'])) return { problem: `Each of the ${what} is a name and a source (${what} ${i + 1} isn’t).` }
    if (typeof item.name !== 'string' || [...item.name].length > MAPPING_NAME_MAX) return { problem: `Each of the ${what} has a name of at most ${MAPPING_NAME_MAX} characters (${what} ${i + 1} doesn’t).` }
    if (depthOf(item.source, MAPPING_SOURCE_DEPTH_MAX + 1) > MAPPING_SOURCE_DEPTH_MAX) return { problem: `A source nests at most ${MAPPING_SOURCE_DEPTH_MAX} levels deep (${what} ${i + 1} goes deeper).` }
  }
  return { list: value as MappingProperty[] }
}

/**
 * A draft as sent: exactly its contracts (each an exact identity, or null) and its two lists of
 * properties, each a name and a source. Sources are kept as they are, unfinished or wrong (that's the
 * assessment's to say), within bounds on size and depth.
 */
export function parseMappingDraft(input: { input?: unknown; output?: unknown; properties?: unknown; aside?: unknown }): { ok: true; value: MappingDraft } | { ok: false; problems: string[] } {
  const problems: string[] = []
  const from = parseRef(input.input === undefined ? Symbol('missing') : input.input)
  const to = parseRef(input.output === undefined ? Symbol('missing') : input.output)
  if (!from) problems.push('Say which Definition version it reads (its id and version), or null for none yet.')
  if (!to) problems.push('Say which Definition version it builds (its id and version), or null for none yet.')
  const properties = parseList(input.properties, 'properties')
  const aside = parseList(input.aside ?? [], 'properties set aside')
  if ('problem' in properties) problems.push(properties.problem)
  if ('problem' in aside) problems.push(aside.problem)
  if (problems.length) return { ok: false, problems }
  const value: MappingDraft = { input: from!.ref, output: to!.ref, properties: (properties as { list: MappingProperty[] }).list, aside: (aside as { list: MappingProperty[] }).list }
  if (JSON.stringify(value).length > MAPPING_DRAFT_SIZE_MAX) return { ok: false, problems: ['This draft is too large to keep.'] }
  return { ok: true, value }
}

const sameRef = (a: DefinitionRef | null, b: DefinitionRef | null) => (a === null || b === null ? a === b : sameDefinition(a, b))

/** Whether two drafts say the same thing: the same contracts, and the same properties (order is presentation), active and set aside. */
export function sameMappingDraft(a: MappingDraft, b: MappingDraft): boolean {
  return sameRef(a.input, b.input) && sameRef(a.output, b.output)
    && sameMappingProperties(a.properties, b.properties) && sameMappingProperties(a.aside, b.aside)
}

export type MappingProblemCategory = 'unresolved' | 'invalid' | 'unfinished'

/** One thing in the way of applying, categorized by fact (never by its words), located where it is, in words. */
export interface MappingProblem {
  readonly category: MappingProblemCategory
  /** The checks' own code: 'missing_output_property', 'input_not_chosen', 'unresolved_reference', ... */
  readonly code: string
  /** Where in the Mapping, for problems with its properties; null for problems with its contracts. */
  readonly at: MappingProblemLocation | null
  readonly words: string
}

export type MappingAssessmentState = 'unresolved' | 'invalid' | 'incomplete' | 'unchanged' | 'applicable'

/** What Apply would do, once both contracts are chosen and resolve. */
export interface MappingPlan {
  /** The draft's contracts, exactly: what the Mapping it applies to reads and builds. */
  readonly input: DefinitionRef
  readonly output: DefinitionRef
  /** Whether a Mapping for exactly these contracts exists on this step already. */
  readonly mappingExists: boolean
  /** The version Apply would leave applied: an existing one when nothing changed, otherwise the next. */
  readonly version: number
  /** Whether Apply would make that version (false: it exists already, exactly). */
  readonly createsVersion: boolean
  /** Whether Apply would change which version the step has applied. */
  readonly changesApplied: boolean
}

export interface MappingAssessment {
  readonly state: MappingAssessmentState
  readonly problems: readonly MappingProblem[]
  /** Null while a contract isn't chosen or doesn't resolve: no Mapping identity to name yet. */
  readonly plan: MappingPlan | null
}

/** What already exists for the draft's contracts, and what the step has applied (read by the caller, in the same snapshot). */
export interface ExistingMappings {
  /** The latest version of the step's Mapping for exactly the draft's contracts, if one exists. */
  readonly latest: { readonly version: number; readonly properties: readonly MappingProperty[]; readonly feature: FeatureRef } | null
  /** What the step has applied: its Mapping's contracts and version; null while nothing is. */
  readonly applied: { readonly input: DefinitionRef; readonly output: DefinitionRef; readonly version: number } | null
}

const UNFINISHED: ReadonlySet<string> = new Set(['empty_name', 'missing_output_property', 'condition_not_chosen'])
const UNRESOLVED: ReadonlySet<string> = new Set(['unresolved_path', 'unresolved_output'])
/** A Mapping issue's category, by fact: unfinished work, something that can't be found here, or something wrong. */
export const mappingIssueCategory = (issue: Pick<MappingIssue, 'problem'>): MappingProblemCategory => (UNFINISHED.has(issue.problem) ? 'unfinished' : UNRESOLVED.has(issue.problem) ? 'unresolved' : 'invalid')
const categoryOf = mappingIssueCategory

/** A step's Mappings as they're read: each by its exact contracts, with its versions (oldest first). */
export interface StepMapping {
  readonly id: string
  readonly input: DefinitionRef
  readonly output: DefinitionRef
  readonly versions: readonly { readonly version: number; readonly properties: readonly MappingProperty[]; readonly feature: FeatureRef }[]
}

/**
 * What exists for a draft's contracts, and what the step has applied, from the step's Mappings and its
 * applied pointer as read: the one way the server and Mapping Studio both prepare an assessment.
 */
export function existingMappings(draft: Pick<MappingDraft, 'input' | 'output'>, mappings: readonly StepMapping[], applied: { mappingId: string; version: number } | null): ExistingMappings {
  const pair = mappings.find((m) => sameRef(m.input, draft.input) && sameRef(m.output, draft.output))
  const latest = pair?.versions.at(-1)
  const appliedMapping = applied ? mappings.find((m) => m.id === applied.mappingId) : undefined
  return {
    latest: latest ? { version: latest.version, properties: latest.properties, feature: latest.feature } : null,
    applied: appliedMapping && applied ? { input: appliedMapping.input, output: appliedMapping.output, version: applied.version } : null,
  }
}

/**
 * Whether a draft may be applied by the step's Feature version (`implementation`), and why not: its
 * contracts resolved exactly here (`resolve`: this workspace's own versions only; `label` names them),
 * every reference they reach included (checkContract), then its properties checked against exactly
 * those contracts with that version's operations (checkMapping). Properties set aside are never
 * assessed. With a contract unchosen or unresolved, nothing is checked against it, or against a
 * stand-in: there's nothing yet to check against.
 */
export function assessMappingDraft(
  draft: MappingDraft,
  context: { implementation: MappingImplementation; resolve: Resolve; label?: (ref: DefinitionRef) => string; existing: ExistingMappings },
): MappingAssessment {
  const label = context.label ?? refWords
  const problems: MappingProblem[] = []
  const contract = (ref: DefinitionRef | null, what: 'reads' | 'builds'): DefinitionVersion | null => {
    if (!ref) {
      problems.push({ category: 'unfinished', code: what === 'reads' ? 'input_not_chosen' : 'output_not_chosen', at: null, words: what === 'reads' ? 'Choose the Definition version it reads.' : 'Choose the Definition version it builds.' })
      return null
    }
    const found = context.resolve(ref)
    if (!found || !sameDefinition(found, ref)) {
      problems.push({ category: 'unresolved', code: what === 'reads' ? 'input_unresolved' : 'output_unresolved', at: null, words: `The Definition version it ${what} (${label(ref)}) can’t be found here.` })
      return null
    }
    const issues = checkContract(found, context.resolve)
    for (const issue of issues) problems.push({ category: 'unresolved', code: issue.problem, at: null, words: `What it ${what}: ${describeDefinitionIssue(issue, label)}` })
    return issues.length ? null : found
  }
  const input = contract(draft.input, 'reads')
  const output = contract(draft.output, 'builds')
  if (input && output) {
    for (const issue of checkMapping(draft.properties, input, output, { operations: context.implementation.operations, resolve: context.resolve })) {
      problems.push({ category: categoryOf(issue), code: issue.problem, at: issue.at, words: describeMappingIssue(issue) })
    }
  }
  const plan = input && output ? planFor(refOf(input), refOf(output), draft.properties, context.implementation.feature, context.existing) : null
  const has = (c: MappingProblemCategory) => problems.some((p) => p.category === c)
  const state: MappingAssessmentState = has('unresolved') ? 'unresolved' : has('invalid') ? 'invalid' : has('unfinished') ? 'incomplete'
    : plan && (plan.createsVersion || plan.changesApplied) ? 'applicable' : 'unchanged'
  return { state, problems, plan }
}

function planFor(input: DefinitionRef, output: DefinitionRef, properties: readonly MappingProperty[], feature: FeatureRef, existing: ExistingMappings): MappingPlan {
  const latest = existing.latest
  // The same version only when it says exactly the same (order is presentation) for the same Feature version.
  const reuse = !!latest && featureKey(latest.feature) === featureKey(feature) && sameMappingProperties(latest.properties, properties)
  const version = reuse ? latest!.version : (latest?.version ?? 0) + 1
  const applied = existing.applied
  const changesApplied = !applied || !sameDefinition(applied.input, input) || !sameDefinition(applied.output, output) || applied.version !== version
  return { input, output, mappingExists: !!latest, version, createsVersion: !reuse, changesApplied }
}

/** Whether Apply is allowed: the one rule every Apply surface shows, and the one the server enforces. */
export const mayApply = (assessment: Pick<MappingAssessment, 'state'>) => assessment.state === 'applicable'
