// A Definition being written, before it becomes a version: the Definitions Library's only model of
// what someone is editing. Ported from the approved Orbit Studio experiment (d166c65,
// app/dev/definitions/model.ts), keeping its operations and checks exactly; what this slice doesn't
// offer yet (next versions, what changed, example data, appearance) stays in the experiment for the
// slices that bring it.
//
// What is Orbit's (shared/features/definitions.ts): a Definition version is an exact identity
// (id + version), immutable once made, with text, number or yes/no properties, local objects and
// references to other versions, and nothing else (checkFields, validate). Its `name` is for people
// and never identity. Identities are the server's to issue; a draft never has one.
//
//   - The order of properties is for people: Orbit's validation ignores it.
//   - A draft is only what someone is editing. Orbit has no drafts: only versions.
//   - Local objects and references are part of the model (and of every check here), though the
//     Library doesn't offer to create them yet.
import {
  type DefinitionRef, type Field, type PropertyPath, type PropertyType, type Resolve,
  checkFields, refOf,
} from '#shared/features/definitions'
import { describeDefinitionIssue } from '#shared/features/definitionWords'

/**
 * A property being edited: one row of the model, at any level. `key` follows it through renames and
 * moves (unique in the whole draft), so changes can be told apart. A local object holds its own rows
 * (`fields`); a reference names exactly one version (`definition`).
 */
export interface DraftField {
  readonly key: number
  readonly name: string
  readonly type: PropertyType
  /** May be absent. New properties are required. */
  readonly optional: boolean
  /** A local object's own properties (type 'object' only). */
  readonly fields?: readonly DraftField[]
  /** Exactly the version referenced (type 'reference' only). Never "the latest": a version is chosen. */
  readonly definition?: DefinitionRef
}

/** What someone is editing: the properties of a first version. */
export interface Draft {
  readonly fields: readonly DraftField[]
  readonly nextKey: number
}

export const blankDraft = (): Draft => ({ fields: [{ key: 0, name: '', type: 'string', optional: false }], nextKey: 1 })

/** A draft property and where it is: the object holding it (null: the top level), its index there, and its path of names. */
export interface Located {
  readonly field: DraftField
  readonly parent: number | null
  readonly index: number
  readonly path: PropertyPath
}

/** Every property of a draft, depth-first, each with where it is. */
export function locate(fields: readonly DraftField[], parent: number | null = null, at: PropertyPath = []): Located[] {
  return fields.flatMap((field, index) => {
    const here: Located = { field, parent, index, path: [...at, field.name] }
    return field.type === 'object' ? [here, ...locate(field.fields ?? [], field.key, here.path)] : [here]
  })
}
export const findField = (draft: Draft, key: number): Located | null => locate(draft.fields).find((l) => l.field.key === key) ?? null
/** The properties directly inside `parent` (null: the top level). */
export const childrenOf = (draft: Draft, parent: number | null): readonly DraftField[] =>
  parent === null ? draft.fields : findField(draft, parent)?.field.fields ?? []

/** The same draft with `parent`'s properties (null: the top level) replaced by `change(them)`. */
function withChildren(draft: Draft, parent: number | null, change: (fields: readonly DraftField[]) => readonly DraftField[]): Draft {
  if (parent === null) return { ...draft, fields: change(draft.fields) }
  const visit = (fields: readonly DraftField[]): DraftField[] => fields.map((f) =>
    f.key === parent ? { ...f, fields: change(f.fields ?? []) } : f.type === 'object' ? { ...f, fields: visit(f.fields ?? []) } : f)
  return { ...draft, fields: visit(draft.fields) }
}
const insert = <T>(list: readonly T[], item: T, index: number) => {
  const next = [...list]
  next.splice(Math.max(0, Math.min(index, next.length)), 0, item)
  return next
}

/**
 * Adds a property inside `parent` (the top level by default) at `index` (the end by default). New
 * properties are required. An object starts empty; a reference names exactly one version.
 */
export function addField(draft: Draft, type: PropertyType = 'string', options: { parent?: number | null; index?: number; definition?: DefinitionRef; name?: string } = {}): Draft {
  const base = { key: draft.nextKey, name: options.name ?? '', optional: false }
  const field: DraftField = type === 'object'
    ? { ...base, type, fields: [] }
    : type === 'reference'
      ? { ...base, type, definition: refOf(options.definition!) }
      : { ...base, type }
  const parent = options.parent ?? null
  const added = withChildren(draft, parent, (fields) => insert(fields, field, options.index ?? fields.length))
  return { ...added, nextKey: draft.nextKey + 1 }
}

/** Changes one property, wherever it is. Its key, kind of contents and children stay its own. */
export function updateField(draft: Draft, key: number, change: Partial<Pick<DraftField, 'name' | 'type' | 'optional' | 'definition'>>): Draft {
  const visit = (fields: readonly DraftField[]): DraftField[] => fields.map((f) =>
    f.key === key ? { ...f, ...change } : f.type === 'object' ? { ...f, fields: visit(f.fields ?? []) } : f)
  return { ...draft, fields: visit(draft.fields) }
}

/** Removes one property, wherever it is (an object with everything inside it). */
export function removeField(draft: Draft, key: number): Draft {
  const visit = (fields: readonly DraftField[]): DraftField[] =>
    fields.filter((f) => f.key !== key).map((f) => (f.type === 'object' ? { ...f, fields: visit(f.fields ?? []) } : f))
  return { ...draft, fields: visit(draft.fields) }
}

/** Whether `key` is `ancestor` or inside it. */
export function isWithin(draft: Draft, key: number, ancestor: number): boolean {
  for (let at: number | null = key; at !== null; at = findField(draft, at)?.parent ?? null) if (at === ancestor) return true
  return false
}

/**
 * Moves a property to `to` among `parent`'s properties (its own level by default). Within a level
 * it's the same properties in another order: for people only. Into another object it changes the
 * contract. A property never moves into itself or its own contents.
 */
export function moveField(draft: Draft, key: number, to: number, parent?: number | null): Draft {
  const where = findField(draft, key)
  if (!where) return draft
  const target = parent === undefined ? where.parent : parent
  if (target !== null && isWithin(draft, target, key)) return draft
  const without = withChildren(draft, where.parent, (fields) => fields.filter((f) => f.key !== key))
  return withChildren(without, target, (fields) => insert(fields, where.field, to))
}

/**
 * The properties a draft describes, as Orbit's model has them: names exactly as typed, local objects
 * with their own properties, references to exactly the version chosen. A name with spaces around it
 * isn't tidied but refused (draftProblems), by Orbit's one naming rule.
 */
export const fieldsOf = (draft: Pick<Draft, 'fields'>): Field[] => draft.fields.map(toField)
function toField(f: DraftField): Field {
  const base = { name: f.name, ...(f.optional ? { optional: true as const } : {}) }
  if (f.type === 'object') return { ...base, type: 'object', fields: (f.fields ?? []).map(toField) }
  if (f.type === 'reference') return { ...base, type: 'reference', definition: refOf(f.definition!) }
  return { ...base, type: f.type }
}

/** What a draft is checked against: the workspace making it, and how its references resolve there. */
export interface DraftContext {
  readonly owner: string
  readonly resolve: Resolve
  /** How a referenced version is named for people. */
  readonly label?: (ref: DefinitionRef) => string
}

/**
 * Why a draft can't become a version yet, in plain words. None means it can. Judged by Orbit's own
 * check of the whole resolved contract (checkFields: the naming rule in every object, references
 * resolved and allowed, no cycles, the depth limit): there is no second check here. A name of only
 * spaces counts as no name.
 */
export function draftProblems(draft: Pick<Draft, 'fields'>, context?: DraftContext): string[] {
  const problems: string[] = []
  if (!draft.fields.length) problems.push('Add at least one property.')
  const blank = (f: Field): Field => ({ ...f, name: f.name.trim() ? f.name : '', ...(f.type === 'object' ? { fields: f.fields.map(blank) } : {}) } as Field)
  const issues = checkFields(fieldsOf(draft).map(blank), { owner: context?.owner ?? null, resolve: context?.resolve })
  problems.push(...issues.map((i) => describeDefinitionIssue(i, context?.label)))
  return [...new Set(problems)]
}

export const nameProblem = (name: string) => (name.trim() ? null : 'Give it a name, such as Person or Invoice.')

/**
 * Gentle notes about a name: never blocking, since names aren't identity, but two Definitions with
 * one name, or a "Person" next to the workspace's People, are easy to mistake for each other.
 */
export function nameNotes(name: string, others: readonly string[], workspaceName: string): string[] {
  const notes: string[] = []
  const tidy = name.trim().toLowerCase()
  if (!tidy) return notes
  if (others.some((o) => o.trim().toLowerCase() === tidy)) {
    notes.push(`Another Definition here is called ${name.trim()}. They would be two different Definitions with the same name.`)
  }
  if (/^(person|people|persons|member|members)$/.test(tidy)) {
    notes.push(`This describes information about people. It doesn’t change who belongs to ${workspaceName}: that’s People.`)
  }
  return notes
}

export const typeWords: Record<PropertyType, string> = { string: 'Text', number: 'Number', boolean: 'Yes or no', object: 'Object', reference: 'Definition' }

/**
 * Whether a row is shown while searching the model by property name (ignoring case): its own name
 * matches, or something inside it does (so the objects that lead to a match stay in view).
 * Presentation only: a search never changes a draft. An empty query shows everything.
 */
export function matchesQuery(field: DraftField, query: string): boolean {
  const q = query.trim().toLowerCase()
  return !q || field.name.toLowerCase().includes(q) || (field.fields ?? []).some((f) => matchesQuery(f, q))
}
