import { type DefinitionVersion, type Field, checkFields, defineVersion } from '#shared/features/definitions'
import { staleWords, unchangedFrom, unchangedWords } from '#shared/features/definitionVersions'
import { describeDefinitionIssue } from '#shared/features/definitionWords'
import { SQL_MAY, mayCreateDefinitions } from './authority'
import type { Db, Queryable } from './db'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Definitions made in a workspace (migration 009): what some information is, as Orbit's model has
 * it (shared/features/definitions.ts). A Definition is a server-issued identity with immutable
 * versions: it's made together with version 1, each next version follows the latest (and only when
 * its contract differs from the latest's), and they're listed and shown.
 *
 * The contract is Orbit's own check (checkFields, defineVersion), with the approved naming rule and
 * the approved words for its problems. The database holds the integrity (one workspace per
 * Definition and its versions, numbering, immutability, version 1 at commit); authority is checked
 * here, before and inside the statement that writes (authority.ts), as for invitations.
 */

export const DEFINITION_NAME_MAX = 64
/** A property's name, at most (the Studio's own field limit). */
export const PROPERTY_NAME_MAX = 64
/** Properties in one version, at most: a bound on what one request may store. */
export const PROPERTIES_MAX = 200

/** One Definition in a workspace's Library: what it's called, its latest version and how many properties that has. */
export interface DefinitionSummary {
  id: string
  name: string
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

export interface DefinitionDetail {
  id: string
  name: string
  createdAt: string
  /** Every version, oldest first. */
  versions: DefinitionVersionView[]
  /** Whether the asking person may make its next version (mayCreateDefinitions: the owner and stewards). */
  mayCreateVersions: boolean
}

export type NewDefinition = { name: string; fields: Field[] }

/** Why a request can't become a Definition: in words, the approved ones wherever they exist. */
export type DefinitionProblem = { reason: 'invalid_name' | 'invalid_fields'; problems: string[] }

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

const SCALAR_TYPES = new Set(['string', 'number', 'boolean'])
const typeWords: Record<string, string> = { object: 'an object', reference: 'another Definition' }

/**
 * A version's properties, from a request: exactly Orbit's model, nothing more. Each property
 * is `{ name, type, optional? }` with a text, number or yes/no type; `optional` is true or false, and
 * written only when true (Orbit's canonical form). Anything else is refused, never tidied: names
 * are checked by Orbit's one naming rule. Local objects and references are part of Orbit's model,
 * but this Library doesn't make them yet, so they're refused here.
 */
export function parseVersionFields(input: unknown): { fields: Field[] } | { problems: string[] } {
  if (!Array.isArray(input)) return { problems: ['Send its properties as a list.'] }
  if (input.length === 0) return { problems: ['Add at least one property.'] }
  if (input.length > PROPERTIES_MAX) return { problems: [`A Definition has at most ${PROPERTIES_MAX} properties.`] }
  const fields: Field[] = []
  const problems: string[] = []
  input.forEach((raw, i) => {
    const at = `Property ${i + 1}`
    if (!isPlainObject(raw)) return problems.push(`${at} isn’t a property Orbit understands.`)
    // Said first: an object or a reference sent here has keys of its own (fields, ref).
    if (typeof raw.type === 'string' && typeWords[raw.type]) return problems.push(`${at} would be ${typeWords[raw.type]}: only text, number and yes or no properties can be made here.`)
    const unknown = Object.keys(raw).find((key) => !['name', 'type', 'optional'].includes(key))
    if (unknown !== undefined) return problems.push(`${at} has something properties don’t have: ${unknown.slice(0, 64)}.`)
    if (typeof raw.name !== 'string') return problems.push(`${at} needs a name.`)
    if (length(raw.name) > PROPERTY_NAME_MAX) return problems.push(`${at}’s name is longer than ${PROPERTY_NAME_MAX} characters.`)
    if (typeof raw.type !== 'string' || !SCALAR_TYPES.has(raw.type)) return problems.push(`${at} needs a type: text, number or yes or no.`)
    if (raw.optional !== undefined && typeof raw.optional !== 'boolean') return problems.push(`${at} is either required or optional.`)
    fields.push({ name: raw.name, type: raw.type as 'string' | 'number' | 'boolean', ...(raw.optional === true ? { optional: true as const } : {}) })
  })
  if (problems.length) return { problems }
  // Orbit's own check of the whole contract: the naming rule, in its own words.
  const issues = checkFields(fields, { owner: null })
  if (issues.length) return { problems: [...new Set(issues.map((issue) => describeDefinitionIssue(issue)))] }
  return { fields }
}

/** A new Definition from a request's name and properties, or why not (all problems at once). */
export function parseNewDefinition(nameInput: unknown, fieldsInput: unknown): { ok: true; value: NewDefinition } | ({ ok: false } & DefinitionProblem) {
  const name = parseDefinitionName(nameInput)
  if ('error' in name) return { ok: false, reason: 'invalid_name', problems: [name.error] }
  const parsed = parseVersionFields(fieldsInput)
  if ('problems' in parsed) return { ok: false, reason: 'invalid_fields', problems: parsed.problems }
  return { ok: true, value: { name: name.name, fields: parsed.fields } }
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
export async function createDefinition(db: Db, actorId: string, workspaceId: string, nameInput: unknown, fieldsInput: unknown): Promise<CreateDefinitionResult> {
  const parsed = parseNewDefinition(nameInput, fieldsInput)
  if (!parsed.ok) return parsed
  const { name, fields } = parsed.value
  return db.begin(async (tx): Promise<CreateDefinitionResult> => {
    const actor = await lockStanding(tx, actorId, workspaceId)
    if (!actor) return { ok: false, reason: 'not_found' }
    if (!mayCreateDefinitions(actor)) return { ok: false, reason: 'forbidden' }

    const [made] = await tx<{ id: string }[]>`
      INSERT INTO orbit.definitions (workspace_id, name, created_by)
      SELECT w.id, ${name}, m.user_id
      FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
      WHERE w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.createDefinition)}
      RETURNING id
    `
    if (!made) return { ok: false, reason: 'forbidden' }
    // Orbit makes the version (defineVersion checks it once more and freezes it): exactly what's stored.
    const version: DefinitionVersion = defineVersion({ id: made.id, version: 1, name, workspaceId, fields })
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
      if (unchangedFrom(versions.at(-1)!, fields)) return { ok: false, reason: 'unchanged', version: latest, problems: [unchangedWords(latest)] }

      // Orbit makes the version (defineVersion checks it once more and freezes it): exactly what's stored.
      const next: DefinitionVersion = defineVersion({ id: definitionId, version: latest + 1, name: definition.name, workspaceId, fields })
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
  const rows = await db<{ id: string; name: string; version: number; properties: number; createdAt: Date }[]>`
    SELECT d.id, d.name, v.version, jsonb_array_length(v.fields) AS properties, d.created_at AS "createdAt"
    FROM orbit.definitions d
    JOIN LATERAL (
      SELECT version, fields FROM orbit.definition_versions WHERE definition_id = d.id ORDER BY version DESC LIMIT 1
    ) v ON true
    WHERE d.workspace_id = ${workspaceId}
    ORDER BY lower(d.name), d.created_at, d.id
  `
  return {
    definitions: rows.map((r) => ({ id: r.id, name: r.name, version: r.version, properties: r.properties, createdAt: r.createdAt.toISOString() })),
    mayCreate: mayCreateDefinitions(actor),
  }
}

/** One Definition with all its versions, for a member of its workspace; null for anyone else, or a Definition that isn't here. */
export async function getDefinition(db: Db, userId: string, workspaceId: string, definitionId: string): Promise<DefinitionDetail | null> {
  if (!isOrbitId(definitionId)) return null
  const actor = await standing(db, userId, workspaceId)
  if (!actor) return null
  return readDefinition(db, workspaceId, definitionId, mayCreateDefinitions(actor))
}

async function readDefinition(db: Queryable, workspaceId: string, definitionId: string, mayCreateVersions: boolean): Promise<DefinitionDetail | null> {
  const [definition] = await db<{ id: string; name: string; createdAt: Date }[]>`
    SELECT id, name, created_at AS "createdAt" FROM orbit.definitions WHERE id = ${definitionId} AND workspace_id = ${workspaceId}
  `
  if (!definition) return null
  const versions = await db<{ version: number; name: string; fields: Field[]; createdAt: Date }[]>`
    SELECT version, name, fields, created_at AS "createdAt" FROM orbit.definition_versions
    WHERE definition_id = ${definitionId} AND workspace_id = ${workspaceId} ORDER BY version
  `
  return {
    id: definition.id,
    name: definition.name,
    createdAt: definition.createdAt.toISOString(),
    versions: versions.map((v) => ({ version: v.version, name: v.name, fields: v.fields, createdAt: v.createdAt.toISOString() })),
    mayCreateVersions,
  }
}
