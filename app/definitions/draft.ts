// A Definition being written, before it becomes a version: the Definitions Library's only model of
// what someone is editing. Ported from the approved Orbit Studio experiment (d166c65,
// app/dev/definitions/model.ts), keeping its operations and checks exactly: a first version's draft,
// and a next version's (draftFrom) with what changes from the version it started from (changesFrom).
// What isn't offered yet (example data, appearance) stays in the experiment for the slices that bring it.
//
// What is Orbit's (shared/features/definitions.ts): a Definition version is an exact identity
// (id + version), immutable once made, with text, number or yes/no properties, local objects and
// references to other versions, and nothing else (checkFields, validate). Its `name` is for people
// and never identity. Identities are the server's to issue; a draft never has one.
//
//   - The order of properties is for people: Orbit's validation ignores it.
//   - A draft is only what someone is editing. Orbit has no drafts: only versions.
//   - Local objects (properties of their own, at any level) and references to exact versions of the
//     workspace's Definitions are made here, and judged by the same checks, with the workspace's
//     catalogue resolving references (catalogue.ts).
import {
  type DefinitionRef, type Field, type PropertyPath, type PropertyType, type Resolve,
  checkFields, propertyPathWords, refOf, sameDefinition,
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

/** What someone is editing: the properties of a first version, or of a next one (draftFrom). */
export interface Draft {
  readonly fields: readonly DraftField[]
  readonly nextKey: number
}

export const blankDraft = (): Draft => ({ fields: [{ key: 0, name: '', type: 'string', optional: false }], nextKey: 1 })

/**
 * A draft that starts as an exact copy of a version: every property, at every level, with its own
 * key (numbered depth-first, so the same version always gives the same keys: changesFrom relies on
 * it). A local object's properties stay inside it; a reference stays a reference to exactly the
 * version it names. Nothing is flattened, copied in or dropped.
 */
export function draftFrom(version: { readonly fields: readonly Field[] }): Draft {
  let next = 0
  const from = (fields: readonly Field[]): DraftField[] => fields.map((f): DraftField => {
    const base = { key: next++, name: f.name, optional: f.optional === true }
    if (f.type === 'object') return { ...base, type: 'object', fields: from(f.fields) }
    if (f.type === 'reference') return { ...base, type: 'reference', definition: refOf(f.definition) }
    return { ...base, type: f.type }
  })
  const fields = from(version.fields)
  return { fields, nextKey: next }
}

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

/** Every object a property could live in (the top level first), by path: never the property itself or its contents. */
export function placesFor(draft: Draft, key: number | null): { key: number | null; path: PropertyPath }[] {
  const objects = locate(draft.fields).filter((l) => l.field.type === 'object' && (key === null || !isWithin(draft, l.field.key, key)))
  return [{ key: null, path: [] }, ...objects.map((l) => ({ key: l.field.key, path: l.path }))]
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

// --- What changed ---

/**
 * One change from the version a draft started from, located by path (names, outermost first).
 * `path` is where the property is now; `from` is where it was, when that's what changed.
 */
export type Change =
  | { readonly kind: 'added'; readonly path: PropertyPath; readonly type: PropertyType }
  | { readonly kind: 'removed'; readonly path: PropertyPath }
  | { readonly kind: 'renamed'; readonly from: PropertyPath; readonly path: PropertyPath }
  | { readonly kind: 'moved'; readonly from: PropertyPath; readonly path: PropertyPath }
  | { readonly kind: 'retyped'; readonly path: PropertyPath; readonly from: PropertyType; readonly to: PropertyType }
  | { readonly kind: 'requirement'; readonly path: PropertyPath; readonly optional: boolean }
  | { readonly kind: 'repointed'; readonly path: PropertyPath; readonly from: DefinitionRef; readonly to: DefinitionRef }

/**
 * How a draft differs from the version it started from, property by property, at every level. Rows
 * are followed by key (draftFrom numbers the version's properties the same way every time), so a
 * renamed or moved property is told apart from one removed and another added. Inside something
 * added or removed, nothing more is listed: "Adds contact" says it all. Order within a level isn't
 * a change: it's for people.
 */
export function changesFrom(base: { readonly fields: readonly Field[] }, draft: Draft): Change[] {
  const before = new Map(locate(draftFrom(base).fields).map((l) => [l.field.key, l]))
  const now = new Map(locate(draft.fields).map((l) => [l.field.key, l]))
  const changes: Change[] = []
  for (const [key, was] of before) {
    const is = now.get(key)
    if (!is) {
      if (was.parent === null || now.has(was.parent)) changes.push({ kind: 'removed', path: was.path })
      continue
    }
    const named = is.field.name.trim() ? is.path : [...is.path.slice(0, -1), was.field.name]
    if (is.field.name.trim() && is.field.name !== was.field.name) changes.push({ kind: 'renamed', from: was.path, path: named })
    if (is.parent !== was.parent) changes.push({ kind: 'moved', from: was.path, path: named })
    if (is.field.type !== was.field.type) changes.push({ kind: 'retyped', path: named, from: was.field.type, to: is.field.type })
    if (is.field.optional !== was.field.optional) changes.push({ kind: 'requirement', path: named, optional: is.field.optional })
    if (is.field.type === 'reference' && was.field.type === 'reference' && !sameDefinition(is.field.definition!, was.field.definition!)) {
      changes.push({ kind: 'repointed', path: named, from: was.field.definition!, to: is.field.definition! })
    }
  }
  for (const [key, is] of now) {
    if (before.has(key)) continue
    if (is.parent === null || before.has(is.parent)) changes.push({ kind: 'added', path: is.path, type: is.field.type })
  }
  return changes
}

/** Whether the draft has the same top-level properties as the version, only in another order. */
export function onlyReordered(base: { readonly fields: readonly Field[] }, draft: Draft): boolean {
  // The order of names at every level, inside local objects too.
  const order = (list: readonly Field[]): unknown => list.map((f) => (f.type === 'object' ? [f.name, order(f.fields)] : f.name))
  return !changesFrom(base, draft).length && JSON.stringify(order(base.fields)) !== JSON.stringify(order(fieldsOf(draft)))
}

export function changeWords(change: Change, label: (ref: DefinitionRef) => string = (r) => `${r.id} · v${r.version}`): string {
  const at = (path: PropertyPath) => (path.at(-1) ? propertyPathWords(path) : [...path.slice(0, -1), 'an unnamed property'].join(' › '))
  switch (change.kind) {
    case 'added': return `Adds ${at(change.path)} (${typeWords[change.type].toLowerCase()})`
    case 'removed': return `Removes ${at(change.path)}`
    case 'renamed': return `Renames ${at(change.from)} to ${change.path.at(-1)}`
    case 'moved': return `Moves ${at(change.from)} ${change.path.length > 1 ? `into ${propertyPathWords(change.path.slice(0, -1))}` : 'to the top level'}`
    case 'retyped': return `Changes ${at(change.path)} from ${typeWords[change.from].toLowerCase()} to ${typeWords[change.to].toLowerCase()}`
    case 'requirement': return `Makes ${at(change.path)} ${change.optional ? 'optional' : 'required'}`
    case 'repointed': return `Changes ${at(change.path)} from ${label(change.from)} to ${label(change.to)}`
  }
}

/**
 * Whether a row is shown while searching the model by property name (ignoring case): its own name
 * matches, or something inside it does (so the objects that lead to a match stay in view).
 * Presentation only: a search never changes a draft. An empty query shows everything.
 */
export function matchesQuery(field: DraftField, query: string): boolean {
  const q = query.trim().toLowerCase()
  return !q || field.name.toLowerCase().includes(q) || (field.fields ?? []).some((f) => matchesQuery(f, q))
}
