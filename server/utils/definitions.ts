import {
  type DefinitionRef, type DefinitionVersion, type Field, MAX_OBJECT_LEVELS, type Resolve, checkFields, defineVersion, refOf,
} from '#shared/features/definitions'
import {
  type Appearance, DEFAULT_APPEARANCE, DEFINITION_COLORS, DEFINITION_ICONS, DESCRIPTION_MAX, appearanceOf, isDefinitionColor, isDefinitionIcon,
} from '#shared/features/definitionAppearance'
import { staleWords, unchangedFrom, unchangedWords } from '#shared/features/definitionVersions'
import { describeDefinitionIssue, refWords } from '#shared/features/definitionWords'
import { SQL_MAY, mayCreateDefinitions } from './authority'
import type { Db, Queryable } from './db'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Definitions made in a workspace (migration 009): what some information is, as Orbit's model has
 * it (shared/features/definitions.ts). A Definition is a server-issued identity with immutable
 * versions: it's made together with version 1, each next version follows the latest (and only when
 * its contract differs from the latest's), and they're listed and shown.
 *
 * A version's contract is composed as Orbit's model allows: text, number and yes/no properties,
 * local objects with their own properties, and references to exact versions of the workspace's
 * Definitions (an earlier version of the same one included). The contract is Orbit's own check
 * (checkFields, defineVersion), resolved against this workspace's versions only, with the approved
 * naming rule and the approved words for its problems. The database holds the integrity (one
 * workspace per Definition and its versions, numbering, immutability, version 1 at commit, and since
 * migration 010 every reference: it exists, in the same workspace, recorded from the contract
 * itself); authority is checked here, before and inside the statement that writes (authority.ts).
 */

export const DEFINITION_NAME_MAX = 64
/** A property's name, at most (the Studio's own field limit). */
export const PROPERTY_NAME_MAX = 64
/** Properties in one version, at most: a bound on what one request may store. */
export const PROPERTIES_MAX = 200

/**
 * What a Definition is called and looks like now (migration 011): its identity's metadata, for people.
 * Never part of a version: changing it makes none, and every version keeps the name it was published with.
 */
export interface DefinitionMetadata {
  name: string
  /** Optional: '' when there's none. */
  description: string
  icon: Appearance['icon']
  color: Appearance['color']
}

/** One Definition in a workspace's Library: what it's called and looks like, its latest version and how many properties that has. */
export interface DefinitionSummary extends DefinitionMetadata {
  id: string
  version: number
  /** Top-level properties of the latest version. */
  properties: number
  createdAt: string
}

export interface DefinitionLibrary {
  definitions: DefinitionSummary[]
  /** Whether the asking person may make Definitions here (mayCreateDefinitions). */
  mayCreate: boolean
}

/** One immutable version, exactly as it was made: the name it was published with, and its properties. */
export interface DefinitionVersionView {
  version: number
  name: string
  fields: Field[]
  createdAt: string
}

export interface DefinitionDetail extends DefinitionMetadata {
  id: string
  createdAt: string
  /** Every version, oldest first. */
  versions: DefinitionVersionView[]
  /** Whether the asking person may make its next version (mayCreateDefinitions: the owner and stewards). */
  mayCreateVersions: boolean
}

export type NewDefinition = DefinitionMetadata & { fields: Field[] }

/** Why a request can't become a Definition, or its metadata: in words, the approved ones wherever they exist. */
export type DefinitionProblem = { reason: 'invalid_name' | 'invalid_fields' | 'invalid_metadata'; problems: string[] }

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const length = (text: string) => [...text].length

/**
 * A Definition's name: trimmed (as the Studio trims it), 1 to 64 characters, no control characters.
 * Never identity: two Definitions may share one.
 */
export function parseDefinitionName(input: unknown): { name: string } | { error: string } {
  if (typeof input !== 'string') return { error: 'Give it a name, such as Person or Invoice.' }
  const name = input.trim()
  if (!name) return { error: 'Give it a name, such as Person or Invoice.' }
  if (length(name) > DEFINITION_NAME_MAX) return { error: `Keep its name under ${DEFINITION_NAME_MAX} characters.` }
  if (/\p{Cc}/u.test(name)) return { error: 'That name has characters we can’t use.' }
  return { name }
}

/** A description: optional, trimmed, at most DESCRIPTION_MAX characters; line breaks allowed, other control characters not. */
export function parseDefinitionDescription(input: unknown): { description: string } | { error: string } {
  if (input === undefined || input === null) return { description: '' }
  if (typeof input !== 'string') return { error: 'A description is text.' }
  const description = input.trim()
  if (length(description) > DESCRIPTION_MAX) return { error: `Keep its description under ${DESCRIPTION_MAX} characters.` }
  if (/[^\P{Cc}\n]/u.test(description)) return { error: 'That description has characters we can’t use.' }
  return { description }
}

/**
 * A Definition's metadata from a request: its name, and optionally a description, an icon and a colour.
 * Left out, the description is none and the appearance the default (the Definition icon, in slate).
 * Only Orbit's own icon and colour identifiers are accepted: never markup or styles from a request.
 */
export function parseMetadata(input: { name: unknown; description?: unknown; icon?: unknown; color?: unknown }): { ok: true; value: DefinitionMetadata } | ({ ok: false } & DefinitionProblem) {
  const name = parseDefinitionName(input.name)
  if ('error' in name) return { ok: false, reason: 'invalid_name', problems: [name.error] }
  const problems: string[] = []
  const description = parseDefinitionDescription(input.description)
  if ('error' in description) problems.push(description.error)
  const icon = input.icon ?? DEFAULT_APPEARANCE.icon
  const color = input.color ?? DEFAULT_APPEARANCE.color
  if (!isDefinitionIcon(icon)) problems.push(`Choose one of Orbit’s ${DEFINITION_ICONS.length} icons.`)
  if (!isDefinitionColor(color)) problems.push(`Choose one of Orbit’s ${DEFINITION_COLORS.length} colours.`)
  if ('error' in description || !isDefinitionIcon(icon) || !isDefinitionColor(color)) return { ok: false, reason: 'invalid_metadata', problems }
  return { ok: true, value: { name: name.name, description: description.description, icon, color } }
}

const SCALAR_TYPES = new Set(['string', 'number', 'boolean'])
const KEYS: Record<string, readonly string[]> = {
  string: ['name', 'type', 'optional'],
  number: ['name', 'type', 'optional'],
  boolean: ['name', 'type', 'optional'],
  object: ['name', 'type', 'optional', 'fields'],
  reference: ['name', 'type', 'optional', 'definition'],
}
/** Problems only the workspace's versions can answer: judged inside the transaction (resolveContract). */
const REFERENCE_PROBLEMS = new Set(['unresolved_reference', 'unavailable_reference', 'cyclic_reference'])

/**
 * A version's properties, from a request: exactly Orbit's model, nothing more, at every level.
 *   - text, number or yes/no: `{ name, type, optional? }`
 *   - a local object: `{ name, type: 'object', optional?, fields }`, its own properties under the same rules
 *   - a reference: `{ name, type: 'reference', optional?, definition: { id, version } }`, exactly one
 *     version of a Definition (its server-issued identity and a whole version number; never "the latest")
 * `optional` is true or false, and written only when true (Orbit's canonical form). Anything else is
 * refused, never tidied. At most PROPERTIES_MAX properties, counting those inside local objects.
 *
 * Orbit's own check (checkFields) then judges what it can without the workspace's versions: the
 * naming rule in every object and the depth of local objects. Whether each reference resolves here,
 * cycles, and depth across references are judged with the workspace's versions, inside the
 * transaction that stores the version (resolveContract).
 */
export function parseVersionFields(input: unknown): { fields: Field[] } | { problems: string[] } {
  if (!Array.isArray(input)) return { problems: ['Send its properties as a list.'] }
  if (input.length === 0) return { problems: ['Add at least one property.'] }
  const problems: string[] = []
  let count = 0
  const parse = (list: readonly unknown[], at: readonly string[], level: number): Field[] => {
    const fields: Field[] = []
    list.forEach((raw, i) => {
      if (++count > PROPERTIES_MAX) return
      const where = at.length ? `In ${at.join(' › ')}: property ${i + 1}` : `Property ${i + 1}`
      if (!isPlainObject(raw)) return problems.push(`${where} isn’t a property Orbit understands.`)
      const keys = typeof raw.type === 'string' && Object.hasOwn(KEYS, raw.type) ? KEYS[raw.type] : undefined
      if (!keys) return problems.push(`${where} needs a type: text, number, yes or no, an object, or another Definition.`)
      const unknown = Object.keys(raw).find((key) => !keys.includes(key))
      if (unknown !== undefined) return problems.push(`${where} has something properties don’t have: ${unknown.slice(0, 64)}.`)
      if (typeof raw.name !== 'string') return problems.push(`${where} needs a name.`)
      if (length(raw.name) > PROPERTY_NAME_MAX) return problems.push(`${where}’s name is longer than ${PROPERTY_NAME_MAX} characters.`)
      if (raw.optional !== undefined && typeof raw.optional !== 'boolean') return problems.push(`${where} is either required or optional.`)
      const base = { name: raw.name, ...(raw.optional === true ? { optional: true as const } : {}) }
      if (SCALAR_TYPES.has(raw.type as string)) return fields.push({ ...base, type: raw.type as 'string' | 'number' | 'boolean' })
      if (raw.type === 'object') {
        if (!Array.isArray(raw.fields)) return problems.push(`${where} is an object, so it needs a list of its own properties.`)
        // Deeper than Orbit allows: said (in the approved words), without reading any further down.
        if (level + 1 > MAX_OBJECT_LEVELS) return problems.push(describeDefinitionIssue({ problem: 'too_deep', path: [...at, raw.name], level: level + 1 }))
        return fields.push({ ...base, type: 'object', fields: parse(raw.fields, [...at, raw.name], level + 1) })
      }
      const definition = raw.definition
      if (!isPlainObject(definition) || Object.keys(definition).sort().join() !== 'id,version'
        || typeof definition.id !== 'string' || !isOrbitId(definition.id)
        || typeof definition.version !== 'number' || !Number.isSafeInteger(definition.version) || definition.version < 1) {
        return problems.push(`${where} must refer to exactly one version of a Definition.`)
      }
      fields.push({ ...base, type: 'reference', definition: { id: definition.id, version: definition.version } })
    })
    return fields
  }
  const fields = parse(input, [], 1)
  if (count > PROPERTIES_MAX) return { problems: [`A Definition has at most ${PROPERTIES_MAX} properties, counting those inside objects.`] }
  if (problems.length) return { problems: [...new Set(problems)] }
  // Orbit's own check of what can be judged now: the naming rule and local depth, in its own words.
  const issues = checkFields(fields, { owner: null }).filter((issue) => !REFERENCE_PROBLEMS.has(issue.problem))
  if (issues.length) return { problems: [...new Set(issues.map((issue) => describeDefinitionIssue(issue)))] }
  return { fields }
}

/** Every version referenced in these properties, inside local objects too (not resolved). */
function referencesIn(fields: readonly Field[]): DefinitionRef[] {
  return fields.flatMap((f) => (f.type === 'reference' ? [refOf(f.definition)] : f.type === 'object' ? referencesIn(f.fields) : []))
}
const refKey = (ref: DefinitionRef) => `${ref.id}@${ref.version}`

/**
 * Resolves references the way Orbit does (exactly, never "the latest"), against this workspace's own
 * versions only: everything these properties reach, at any distance. Another workspace's version is
 * never read, so it can't be told apart from one that doesn't exist, and nothing about it (a name,
 * a model) can reach an answer.
 */
async function workspaceResolver(db: Queryable, workspaceId: string, fields: readonly Field[]): Promise<{ resolve: Resolve; label: (ref: DefinitionRef) => string }> {
  return workspaceVersions(db, workspaceId, referencesIn(fields))
}

/**
 * These exact versions, and everything they reference at any distance, from this workspace's own
 * versions only (as workspaceResolver): another workspace's can't be told apart from one that doesn't
 * exist. For whatever else names Definition versions: a Workflow's Example data, for one.
 */
export async function workspaceVersions(db: Queryable, workspaceId: string, refs: readonly DefinitionRef[]): Promise<{ resolve: Resolve; label: (ref: DefinitionRef) => string }> {
  const known = new Map<string, DefinitionVersion>()
  let pending = [...refs]
  // References only ever point at earlier, stored versions, so this ends; bounded all the same.
  for (let step = 0; pending.length && step <= MAX_OBJECT_LEVELS + 1; step++) {
    const asked = [...new Map(pending.filter((r) => isOrbitId(r.id) && !known.has(refKey(r))).map((r) => [refKey(r), r])).values()]
    if (!asked.length) break
    const rows = await db<{ id: string; version: number; name: string; fields: Field[] }[]>`
      SELECT v.definition_id AS id, v.version, v.name, v.fields
      FROM orbit.definition_versions v
      JOIN unnest(${asked.map((r) => r.id)}::uuid[], ${asked.map((r) => r.version)}::int[]) AS a(id, version)
        ON v.definition_id = a.id AND v.version = a.version
      WHERE v.workspace_id = ${workspaceId}
    `
    pending = []
    for (const row of rows) {
      known.set(refKey(row), { id: row.id, version: row.version, name: row.name, workspaceId, fields: row.fields })
      pending.push(...referencesIn(row.fields))
    }
  }
  const resolve: Resolve = (ref) => known.get(refKey(ref)) ?? null
  // A referenced version is named by its own published name, once resolved here; otherwise only by what was sent.
  return { resolve, label: (ref) => (known.has(refKey(ref)) ? `${known.get(refKey(ref))!.name} · v${ref.version}` : refWords(ref)) }
}

/**
 * Orbit's own check of the whole resolved contract (checkFields) for a version of `self` (when it
 * has an identity yet) in this workspace: every reference resolved exactly here, no cycles, the
 * depth limit across references, the naming rule. Problems in the approved words; the resolver for
 * making the version when there are none.
 */
async function resolveContract(db: Queryable, workspaceId: string, fields: readonly Field[], self?: DefinitionRef) {
  const { resolve, label } = await workspaceResolver(db, workspaceId, fields)
  const issues = checkFields(fields, { owner: workspaceId, resolve, self })
  return { resolve, problems: [...new Set(issues.map((issue) => describeDefinitionIssue(issue, label)))] }
}

/** Metadata a new Definition may be made with, besides its name. */
export type NewDefinitionAbout = { description?: unknown; icon?: unknown; color?: unknown }

/** A new Definition from a request's metadata and properties, or why not. */
export function parseNewDefinition(nameInput: unknown, fieldsInput: unknown, about: NewDefinitionAbout = {}): { ok: true; value: NewDefinition } | ({ ok: false } & DefinitionProblem) {
  const metadata = parseMetadata({ name: nameInput, ...about })
  if (!metadata.ok) return metadata
  const parsed = parseVersionFields(fieldsInput)
  if ('problems' in parsed) return { ok: false, reason: 'invalid_fields', problems: parsed.problems }
  return { ok: true, value: { ...metadata.value, fields: parsed.fields } }
}

export type CreateDefinitionResult =
  | { ok: true; definition: DefinitionDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & DefinitionProblem)

/**
 * Makes a Definition and its version 1, together, in the workspace, for an owner or steward. The
 * database issues the identity and the times; version 1 is published under the Definition's name.
 * Outsiders learn nothing ('not_found', as if the workspace didn't exist); members may not
 * ('forbidden'). Checked before writing (with the actor's standing locked until commit, so a
 * demotion can't slip in between) and again inside the statement that writes.
 */
export async function createDefinition(
  db: Db, actorId: string, workspaceId: string, nameInput: unknown, fieldsInput: unknown, about: NewDefinitionAbout = {},
): Promise<CreateDefinitionResult> {
  const parsed = parseNewDefinition(nameInput, fieldsInput, about)
  if (!parsed.ok) return parsed
  const { name, description, icon, color, fields } = parsed.value
  return db.begin(async (tx): Promise<CreateDefinitionResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    if (!mayCreateDefinitions(actor)) return { ok: false, reason: 'forbidden' }
    // The whole resolved contract, against this workspace's versions, before anything is written.
    const contract = await resolveContract(tx, workspaceId, fields)
    if (contract.problems.length) return { ok: false, reason: 'invalid_fields', problems: contract.problems }

    const [made] = await tx<{ id: string }[]>`
      INSERT INTO orbit.definitions (workspace_id, name, description, icon, color, created_by)
      SELECT w.id, ${name}, ${description}, ${icon}, ${color}, m.user_id
      FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
      WHERE w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.createDefinition)}
      RETURNING id
    `
    if (!made) return { ok: false, reason: 'forbidden' }
    // Orbit makes the version (defineVersion checks it once more and freezes it): exactly what's stored.
    // The database then records its references and refuses any that aren't this workspace's (010).
    const version: DefinitionVersion = defineVersion({ id: made.id, version: 1, name, workspaceId, fields }, contract.resolve)
    await tx`
      INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by)
      VALUES (${made.id}, ${workspaceId}, 1, ${version.name}, ${tx.json(JSON.parse(JSON.stringify(version.fields)))}, ${actorId})
    `
    const definition = await readDefinition(tx, workspaceId, made.id, true)
    return { ok: true, definition: definition! }
  })
}

/** The version a next version's draft started from: a whole version number. */
export function parseBasedOn(input: unknown): { basedOn: number } | { error: string } {
  if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 1) return { error: 'Say which version this draft started from.' }
  return { basedOn: input }
}

export type CreateVersionResult =
  | { ok: true; definition: DefinitionDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & DefinitionProblem)
  | { ok: false; reason: 'invalid_base'; problems: string[] }
  /** Exactly like the latest version (`version`): nothing to make. */
  | { ok: false; reason: 'unchanged'; version: number; problems: string[] }
  /** Started from an older version than the latest (`latest`): refused, never moved onto it. */
  | { ok: false; reason: 'stale'; latest: number; problems: string[] }

/** Whether a write collided with a version made meanwhile: its number taken (primary key), or no longer next (the sequence). */
const collided = (error: unknown) => ['23505', '23000'].includes((error as { code?: string } | null)?.code ?? '')

async function latestVersion(db: Queryable, workspaceId: string, definitionId: string): Promise<number | null> {
  const [row] = await db<{ latest: number | null }[]>`
    SELECT max(version) AS latest FROM orbit.definition_versions WHERE definition_id = ${definitionId} AND workspace_id = ${workspaceId}
  `
  return row?.latest ?? null
}

/**
 * Makes the next version of a Definition from a draft started from version `basedOn`, for an owner
 * or steward. Earlier versions are never touched; the identity stays the same. Within one
 * transaction (the actor's standing locked, as for creating), the server reads the latest version
 * and decides:
 *   - started from an older version than the latest: 'stale', with the latest. It's never
 *     published, merged or moved onto the newer version: the person decides what to do.
 *   - exactly like the latest version (in any order): 'unchanged'. Being exactly like an earlier
 *     version is fine: it's a new version all the same, never that one again.
 *   - otherwise: version latest + 1, published under the Definition's name.
 * Two drafts from the same version at once can't both win: the second's insert collides with the
 * first's (the primary key, or the sequence trigger once the first has committed), and is answered
 * as 'stale'. Outsiders, other workspaces' Definitions and unknown ids are 'not_found'; members
 * 'forbidden'.
 */
export async function createDefinitionVersion(
  db: Db, actorId: string, workspaceId: string, definitionId: string, basedOnInput: unknown, fieldsInput: unknown,
): Promise<CreateVersionResult> {
  const base = parseBasedOn(basedOnInput)
  if ('error' in base) return { ok: false, reason: 'invalid_base', problems: [base.error] }
  const parsed = parseVersionFields(fieldsInput)
  if ('problems' in parsed) return { ok: false, reason: 'invalid_fields', problems: parsed.problems }
  const { basedOn } = base
  const { fields } = parsed
  if (!isOrbitId(definitionId)) return { ok: false, reason: 'not_found' }

  try {
    return await db.begin(async (tx): Promise<CreateVersionResult> => {
      const actor = await lockStanding(tx, actorId, workspaceId)
      if (!actor) return { ok: false, reason: 'not_found' }
      const [definition] = await tx<{ id: string; name: string }[]>`
        SELECT id, name FROM orbit.definitions WHERE id = ${definitionId} AND workspace_id = ${workspaceId}
      `
      if (!definition) return { ok: false, reason: 'not_found' }
      if (!mayCreateDefinitions(actor)) return { ok: false, reason: 'forbidden' }

      const versions = await tx<{ version: number; fields: Field[] }[]>`
        SELECT version, fields FROM orbit.definition_versions
        WHERE definition_id = ${definitionId} AND workspace_id = ${workspaceId} ORDER BY version
      `
      const latest = versions.at(-1)!.version
      if (basedOn > latest) return { ok: false, reason: 'invalid_base', problems: [`There’s no version ${basedOn} of this Definition to start from.`] }
      if (basedOn < latest) return { ok: false, reason: 'stale', latest, problems: [staleWords(basedOn, latest)] }
      // The whole resolved contract, as version latest + 1: its references (an earlier version of
      // this very Definition included) resolved exactly in this workspace, no cycles, the depth limit.
      const self = { id: definitionId, version: latest + 1 }
      const contract = await resolveContract(tx, workspaceId, fields, self)
      if (contract.problems.length) return { ok: false, reason: 'invalid_fields', problems: contract.problems }
      // Reference identity counts: Address v1 and v2 are different contracts, however alike they look.
      if (unchangedFrom(versions.at(-1)!, fields)) return { ok: false, reason: 'unchanged', version: latest, problems: [unchangedWords(latest)] }

      // Orbit makes the version (defineVersion checks it once more and freezes it): exactly what's stored.
      // The database then records its references and refuses any that aren't this workspace's (010).
      const next: DefinitionVersion = defineVersion({ ...self, name: definition.name, workspaceId, fields }, contract.resolve)
      const [made] = await tx<{ version: number }[]>`
        INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by)
        SELECT d.id, d.workspace_id, ${next.version}, ${next.name}, ${tx.json(JSON.parse(JSON.stringify(next.fields)))}, m.user_id
        FROM orbit.definitions d
        JOIN orbit.workspaces w ON w.id = d.workspace_id
        JOIN orbit.memberships m ON m.workspace_id = w.id
        WHERE d.id = ${definitionId} AND w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.createDefinition)}
        RETURNING version
      `
      if (!made) return { ok: false, reason: 'forbidden' }
      const definitionNow = await readDefinition(tx, workspaceId, definitionId, true)
      return { ok: true, definition: definitionNow! }
    })
  } catch (error) {
    if (!collided(error)) throw error
    // Another version was made from the same one meanwhile: this draft is now stale, never published.
    const latest = await latestVersion(db, workspaceId, definitionId)
    if (latest === null || latest <= basedOn) throw error
    return { ok: false, reason: 'stale', latest, problems: [staleWords(basedOn, latest)] }
  }
}

/** A stored Definition's metadata, safe to show: an appearance Orbit doesn't know shows as the default. */
const metadataOf = (row: { name: string; description: string; icon: string; color: string }): DefinitionMetadata => ({
  name: row.name, description: row.description, ...appearanceOf(row),
})

/** The asking person's standing here (not locked), or null when they don't belong. */
async function standing(db: Queryable, userId: string, workspaceId: string) {
  if (!isOrbitId(workspaceId)) return null
  const [row] = await db<{ role: Role; owner: boolean }[]>`
    SELECT m.role, (w.owner_id = m.user_id) AS owner
    FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ${userId} AND w.id = ${workspaceId}
  `
  return row ? { userId, ...row } : null
}

/**
 * The workspace's Definitions, for one of its members: alphabetical by name (then oldest first, so
 * two with one name keep their order), each with its latest version. Null for anyone else.
 */
export async function listDefinitions(db: Db, userId: string, workspaceId: string): Promise<DefinitionLibrary | null> {
  const actor = await standing(db, userId, workspaceId)
  if (!actor) return null
  const rows = await db<{ id: string; name: string; description: string; icon: string; color: string; version: number; properties: number; createdAt: Date }[]>`
    SELECT d.id, d.name, d.description, d.icon, d.color, v.version, jsonb_array_length(v.fields) AS properties, d.created_at AS "createdAt"
    FROM orbit.definitions d
    JOIN LATERAL (
      SELECT version, fields FROM orbit.definition_versions WHERE definition_id = d.id ORDER BY version DESC LIMIT 1
    ) v ON true
    WHERE d.workspace_id = ${workspaceId}
    ORDER BY lower(d.name), d.created_at, d.id
  `
  return {
    definitions: rows.map((r) => ({ id: r.id, ...metadataOf(r), version: r.version, properties: r.properties, createdAt: r.createdAt.toISOString() })),
    mayCreate: mayCreateDefinitions(actor),
  }
}

/** One Definition with all its versions, for a member of its workspace; null for anyone else, or a Definition that isn't here. */
export async function getDefinition(db: Queryable, userId: string, workspaceId: string, definitionId: string): Promise<DefinitionDetail | null> {
  if (!isOrbitId(definitionId)) return null
  const actor = await standing(db, userId, workspaceId)
  if (!actor) return null
  return readDefinition(db, workspaceId, definitionId, mayCreateDefinitions(actor))
}

async function readDefinition(db: Queryable, workspaceId: string, definitionId: string, mayCreateVersions: boolean): Promise<DefinitionDetail | null> {
  const [definition] = await db<{ id: string; name: string; description: string; icon: string; color: string; createdAt: Date }[]>`
    SELECT id, name, description, icon, color, created_at AS "createdAt" FROM orbit.definitions WHERE id = ${definitionId} AND workspace_id = ${workspaceId}
  `
  if (!definition) return null
  const versions = await db<{ version: number; name: string; fields: Field[]; createdAt: Date }[]>`
    SELECT version, name, fields, created_at AS "createdAt" FROM orbit.definition_versions
    WHERE definition_id = ${definitionId} AND workspace_id = ${workspaceId} ORDER BY version
  `
  return {
    id: definition.id,
    ...metadataOf(definition),
    createdAt: definition.createdAt.toISOString(),
    versions: versions.map((v) => ({ version: v.version, name: v.name, fields: v.fields, createdAt: v.createdAt.toISOString() })),
    mayCreateVersions,
  }
}

/** One Definition as a building block: what it's called now, and every version's contract (oldest first). */
export interface CatalogueEntry extends DefinitionMetadata {
  id: string
  versions: { version: number; name: string; fields: Field[] }[]
}

export interface DefinitionCatalogue {
  definitions: CatalogueEntry[]
  /** Whether the asking person may make Definitions and versions here (mayCreateDefinitions). */
  mayCreate: boolean
}

/**
 * Everything a workspace's Definitions are, for one of its members: each Definition (alphabetical, as
 * the Library has them) with every version's contract. What the model builder offers to reference,
 * and what references are resolved against on the page: exactly this workspace's versions, never
 * another's. Null for anyone else.
 */
export async function listCatalogue(db: Queryable, userId: string, workspaceId: string): Promise<DefinitionCatalogue | null> {
  const actor = await standing(db, userId, workspaceId)
  if (!actor) return null
  const rows = await db<{ id: string; name: string; description: string; icon: string; color: string; version: number; versionName: string; fields: Field[] }[]>`
    SELECT d.id, d.name, d.description, d.icon, d.color, v.version, v.name AS "versionName", v.fields
    FROM orbit.definitions d
    JOIN orbit.definition_versions v ON v.definition_id = d.id AND v.workspace_id = d.workspace_id
    WHERE d.workspace_id = ${workspaceId}
    ORDER BY lower(d.name), d.created_at, d.id, v.version
  `
  const definitions: CatalogueEntry[] = []
  for (const r of rows) {
    let entry = definitions.at(-1)
    if (entry?.id !== r.id) definitions.push((entry = { id: r.id, ...metadataOf(r), versions: [] }))
    entry.versions.push({ version: r.version, name: r.versionName, fields: r.fields })
  }
  return { definitions, mayCreate: mayCreateDefinitions(actor) }
}

export type UpdateMetadataResult =
  | { ok: true; definition: DefinitionDetail }
  | { ok: false; reason: 'not_found' | 'forbidden' }
  | ({ ok: false } & DefinitionProblem)

/**
 * Changes a Definition's metadata: its current name, description, icon and colour, all four at once
 * (exactly what the request gives), for an owner or steward. Metadata only: no version is made or
 * touched, so the identity, every version (and the name each was published with), every reference
 * and every dependency stay exactly as they were. Checked with the actor's standing locked, and again
 * inside the statement that writes. Outsiders, other workspaces' Definitions and unknown ids are
 * 'not_found'; members 'forbidden'. Two people changing it at once: the later change is what remains.
 */
export async function updateDefinitionMetadata(
  db: Db, actorId: string, workspaceId: string, definitionId: string, input: { name: unknown; description: unknown; icon: unknown; color: unknown },
): Promise<UpdateMetadataResult> {
  // All four, always: a missing description must never quietly become none.
  if ([input.name, input.description, input.icon, input.color].some((v) => v === undefined)) {
    return { ok: false, reason: 'invalid_metadata', problems: ['Send its name, description, icon and colour together.'] }
  }
  const parsed = parseMetadata(input)
  if (!parsed.ok) return parsed
  if (!isOrbitId(definitionId)) return { ok: false, reason: 'not_found' }
  const { name, description, icon, color } = parsed.value
  return db.begin(async (tx): Promise<UpdateMetadataResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    const [definition] = await tx`SELECT 1 FROM orbit.definitions WHERE id = ${definitionId} AND workspace_id = ${workspaceId}`
    if (!definition) return { ok: false, reason: 'not_found' }
    if (!mayCreateDefinitions(actor)) return { ok: false, reason: 'forbidden' }
    const [updated] = await tx`
      UPDATE orbit.definitions d SET name = ${name}, description = ${description}, icon = ${icon}, color = ${color}
      FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
      WHERE d.id = ${definitionId} AND d.workspace_id = w.id AND w.id = ${workspaceId} AND m.user_id = ${actorId}
        AND ${tx.unsafe(SQL_MAY.createDefinition)}
      RETURNING d.id
    `
    if (!updated) return { ok: false, reason: 'forbidden' }
    return { ok: true, definition: (await readDefinition(tx, workspaceId, definitionId, true))! }
  })
}
