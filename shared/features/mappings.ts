import {
  type DefinitionRef, type DefinitionVersion, type Field, type FieldType, type PropertyPath, type Resolve, type Scalar,
  MAX_OBJECT_LEVELS, isScalarField, kindOf, refOf, resolveReference, sameData, sameDefinition,
} from './definitions'

/**
 * Mappings: how one exact Definition version becomes another, as a configured Feature (Orbit.Transform)
 * builds it. Shared Mapping infrastructure: the expression model, and the checks of a Mapping against
 * its exact contracts. What a Feature version adds (the operations it owns) is that version's own and
 * is always passed in (featureImplementations.ts); nothing here names a Feature. The domain:
 * docs/domain/mappings.md.
 *
 * Ported from the approved Orbit Studio experiment (d166c65, shared/features/mappings.ts): its nested
 * checker (checkNestedMapping, as that experiment's Transform v4 used it), which is what Orbit's
 * Transform v1 specifies. Not ported: the experiment's flat checker for its earlier provisional
 * versions, and evaluation (running a Mapping is execution, a later, server-only step).
 *
 * A Mapping is a list of output properties, each with a name and a source. A source is a small, closed
 * expression tree: data, never code. Nothing is parsed from text and nothing is evaluated as JavaScript.
 * The order of output properties is presentation (sameMappingProperties); order inside a source is
 * meaning: a function's arguments and a list's items stay in order.
 *
 * Sources:
 *   literal    a fixed text, number or yes/no
 *   property   a top-level value of the input, by its exact name
 *   path       a value inside a local object or a referenced Definition: exact names, at least two.
 *              Names are matched exactly, case included, never split, trimmed or corrected: a property
 *              literally named "a.b" is ['a.b'], never ['a', 'b']. It must end at a value.
 *   call       one of the operations the Feature version owns, with typed arguments (a list where the
 *              operation takes a list of text)
 *   construct  an output object (a local object, or a referenced Definition version) built property
 *              by property, always or only while a chosen source object is present: a property's whole
 *              source, never a value inside one
 *   copy       a whole value of exactly the output property's Definition version (identity and
 *              version), from the input (a reference's exact path, or [] for the whole input): a
 *              property's whole source. Never between different Definitions or versions, however alike
 *              they look; a local object has no identity, so it is never copied whole, nor copied into.
 *
 * Absence. An optional input property may be absent, and nothing invents a value for it: a source that
 * reads an absent property has no value, so its output property is left out. That's allowed only where
 * the output property is optional too: a required output fed by a source that may be absent is refused
 * (may_be_absent). Absence comes from the contract, never from example data: a value may be absent when
 * any property along its path is optional (the leaf, or any parent). Absent, empty text, an empty object,
 * false and zero are all different: only a missing property is absence.
 *
 * Presence guarantees. Inside a construction built while source object P is present, P and every
 * property on its path are known to be present: anything optional only because of them isn't absent
 * there. Other optional properties still may be. Guarantees pass to nested constructions and add up,
 * never to a sibling or anything outside.
 *
 * Completeness, at every level: every object (the output, and each built object) against its own
 * contract: every required property made (missing_output_property) by something that can't be absent
 * there (may_be_absent), of the right type (wrong_output_type), and nothing the object doesn't have
 * (unknown_output_property).
 *
 * The language is closed: a source of any other kind, or a known kind that isn't well formed, is
 * refused (unsupported_source), never guessed at. An operation the Feature version doesn't own is
 * refused (unknown_function), whichever version owns it.
 */

export type Expression =
  | { readonly kind: 'literal'; readonly value: Scalar }
  | { readonly kind: 'property'; readonly name: string }
  | { readonly kind: 'call'; readonly fn: string; readonly args: readonly Argument[] }
  | { readonly kind: 'path'; readonly path: PropertyPath }
  | { readonly kind: 'construct'; readonly presence: Presence; readonly properties: readonly MappingProperty[] }
  | { readonly kind: 'copy'; readonly from: PropertyPath }

/** When a constructed object is made: always, or only while a source object (by exact path, one name or more) is present. */
export type Presence = { readonly when: 'always' } | { readonly when: 'present'; readonly source: PropertyPath }

/** A function's argument: one expression, or a list of them where the operation takes a list. */
export type Argument = Expression | { readonly kind: 'list'; readonly items: readonly Expression[] }

/** What an argument can be: one value of a field type, or a list of text. */
export type ArgumentType = FieldType | 'string[]'

/** One operation's types: its parameters, in order, and its result. What it does is the Feature version's (its specification, and its implementation). */
export interface OperationSignature {
  readonly params: readonly ArgumentType[]
  readonly returns: FieldType
}

/** The operations one Feature version owns, by exact identifier. Frozen, with no prototype. */
export type OperationTable = { readonly [fn: string]: OperationSignature }

/** An operation table, frozen all the way down and without a prototype, so nothing inherited can be found in it. */
export function operationTable(signatures: Record<string, OperationSignature>): OperationTable {
  const table = Object.create(null) as Record<string, OperationSignature>
  for (const [fn, s] of Object.entries(signatures)) table[fn] = Object.freeze({ params: Object.freeze([...s.params]), returns: s.returns })
  return Object.freeze(table)
}

/** The operation an identifier names in a table, or null: only an own entry with exactly that identifier, never anything inherited ("toString", "__proto__"). */
export function operationIn(operations: OperationTable, fn: unknown): OperationSignature | null {
  return typeof fn === 'string' && Object.hasOwn(operations, fn) ? operations[fn]! : null
}

export interface MappingProperty {
  readonly name: string
  readonly source: Expression
}

/** Steps into a source: a function's name, then an argument's or a list item's position. */
export type ExpressionPath = readonly (string | number)[]

/** Where a problem is: the output property it's about (by its path through built objects), and where inside that property's source. */
export interface MappingProblemLocation {
  readonly output: PropertyPath
  readonly expression: ExpressionPath
}

/** A problem with a Mapping, found before anything runs. Names properties, operations and types, never data. */
export type MappingIssue = { readonly at: MappingProblemLocation } & (
  | { readonly problem: 'empty_name' }
  | { readonly problem: 'duplicate_name' }
  | { readonly problem: 'unknown_property'; readonly name: string }
  | { readonly problem: 'unknown_function'; readonly fn: string }
  | { readonly problem: 'argument_count'; readonly fn: string; readonly expected: number; readonly actual: number }
  | { readonly problem: 'argument_type'; readonly fn: string; readonly expected: ArgumentType; readonly actual: ArgumentType | 'invalid' }
  | { readonly problem: 'list_item_type'; readonly expected: 'string'; readonly actual: ArgumentType }
  | { readonly problem: 'list_not_allowed' }
  | { readonly problem: 'invalid_literal' }
  /** Something it reads may be absent (each optional property by its full path), and the output property is required. */
  | { readonly problem: 'may_be_absent'; readonly optional: readonly PropertyPath[] }
  /** A top-level property read as a value is a local object or a referenced Definition. */
  | { readonly problem: 'object_property'; readonly name: string }
  /** Not a source this language has: says where, never what it held. */
  | { readonly problem: 'unsupported_source' }
  | { readonly problem: 'malformed_path' }
  | { readonly problem: 'unknown_path_property'; readonly step: number; readonly name: string }
  | { readonly problem: 'path_through_value'; readonly step: number }
  | { readonly problem: 'path_to_object' }
  | { readonly problem: 'unresolved_path'; readonly step: number }
  | { readonly problem: 'malformed_construction' }
  | { readonly problem: 'construction_in_expression' }
  | { readonly problem: 'construct_into_value' }
  | { readonly problem: 'value_into_object' }
  | { readonly problem: 'unknown_output_property'; readonly name: string }
  | { readonly problem: 'missing_output_property'; readonly name: string }
  | { readonly problem: 'wrong_output_type'; readonly expected: FieldType; readonly actual: FieldType }
  | { readonly problem: 'condition_not_object' }
  | { readonly problem: 'condition_not_chosen' }
  | { readonly problem: 'malformed_copy' }
  | { readonly problem: 'copy_in_expression' }
  | { readonly problem: 'copy_into_value' }
  | { readonly problem: 'copy_into_local_object' }
  | { readonly problem: 'copy_from_local_object' }
  | { readonly problem: 'copy_from_value' }
  | { readonly problem: 'copy_identity_mismatch'; readonly expected: DefinitionRef; readonly actual: DefinitionRef }
  | { readonly problem: 'unresolved_output' }
)
type Distribute<T> = T extends unknown ? Omit<T, 'at'> : never
type Found = Distribute<MappingIssue>

/** A list of exact property names, at least `min` and no more than the depth limit. */
function exactNames(names: unknown, min: number): names is PropertyPath {
  return Array.isArray(names) && names.length >= min && names.length <= MAX_OBJECT_LEVELS && names.every((n) => typeof n === 'string')
}

/** Whether something is a value source of a kind this language has, with each part of the shape that kind needs (a path's shape is judged where it's resolved). */
function wellFormed(arg: unknown): arg is Argument {
  if (kindOf(arg) !== 'object') return false
  const a = arg as Record<string, unknown>
  switch (a.kind) {
    case 'literal': return Object.hasOwn(a, 'value')
    case 'property': return typeof a.name === 'string'
    case 'list': return Array.isArray(a.items)
    case 'call': return typeof a.fn === 'string' && Array.isArray(a.args)
    case 'path': return true
    default: return false
  }
}

/** One value a source may read, wherever it is in the input contract. */
export interface ReadablePath {
  readonly path: PropertyPath
  readonly type: FieldType
  /** The optional properties along the path (the leaf or any parent): it may be absent if any is. */
  readonly optional: readonly PropertyPath[]
}

type Resolved = { readonly readable: ReadablePath } | { readonly problem: 'malformed_path' | 'path_to_object' } | { readonly problem: 'unknown_path_property' | 'path_through_value' | 'unresolved_path'; readonly step: number }

/** Where a path leads in a contract: a value (its type, and what may make it absent), or why it doesn't. References resolve exactly, with the owner rules. */
export function resolvePath(input: DefinitionVersion, path: unknown, resolve?: Resolve): Resolved {
  if (!exactNames(path, 2)) return { problem: 'malformed_path' }
  let fields: readonly Field[] = input.fields
  let owner = input.workspaceId
  const optional: PropertyPath[] = []
  for (const [step, name] of path.entries()) {
    const field = fields.find((f) => f.name === name)
    if (!field) return { problem: 'unknown_path_property', step }
    if (field.optional === true) optional.push(path.slice(0, step + 1))
    const last = step === path.length - 1
    if (field.type === 'object') {
      if (last) return { problem: 'path_to_object' }
      fields = field.fields
    } else if (field.type === 'reference') {
      if (last) return { problem: 'path_to_object' }
      const found = resolveReference(field.definition, owner, resolve)
      if ('problem' in found) return { problem: 'unresolved_path', step }
      fields = found.version.fields
      owner = found.version.workspaceId
    } else {
      if (!last) return { problem: 'path_through_value', step }
      return { readable: { path: [...path], type: field.type, optional } }
    }
  }
  return { problem: 'malformed_path' }
}

type ObjectResolved = { readonly object: { readonly path: PropertyPath; readonly optional: readonly PropertyPath[] } }
  | { readonly problem: 'malformed_path' | 'condition_not_object' }
  | { readonly problem: 'unknown_path_property' | 'path_through_value' | 'unresolved_path'; readonly step: number }

/** Where a presence condition leads: a source object (a local object or a referenced Definition), and the optional properties along its path; or why not. */
export function resolveObjectPath(input: DefinitionVersion, path: unknown, resolve?: Resolve): ObjectResolved {
  if (!exactNames(path, 1)) return { problem: 'malformed_path' }
  let fields: readonly Field[] = input.fields
  let owner = input.workspaceId
  const optional: PropertyPath[] = []
  for (const [step, name] of path.entries()) {
    const field = fields.find((f) => f.name === name)
    if (!field) return { problem: 'unknown_path_property', step }
    if (field.optional === true) optional.push(path.slice(0, step + 1))
    const last = step === path.length - 1
    if (field.type === 'object') fields = field.fields
    else if (field.type === 'reference') {
      if (last) break
      const found = resolveReference(field.definition, owner, resolve)
      if ('problem' in found) return { problem: 'unresolved_path', step }
      fields = found.version.fields
      owner = found.version.workspaceId
    } else return last ? { problem: 'condition_not_object' } : { problem: 'path_through_value', step }
  }
  return { object: { path: [...path], optional } }
}

type CopyResolved = { readonly value: { readonly definition: DefinitionRef; readonly optional: readonly PropertyPath[] } }
  | { readonly problem: 'malformed_copy' | 'copy_from_local_object' | 'copy_from_value' }
  | { readonly problem: 'unknown_path_property' | 'path_through_value' | 'unresolved_path'; readonly step: number }

/** What a copy's source is: a value of exactly which Definition version, and the optional properties on its way; or why it can't be copied. [] is the whole input. */
export function resolveCopySource(input: DefinitionVersion, from: unknown, resolve?: Resolve): CopyResolved {
  if (!exactNames(from, 0)) return { problem: 'malformed_copy' }
  if (!from.length) return { value: { definition: refOf(input), optional: [] } }
  let fields: readonly Field[] = input.fields
  let owner = input.workspaceId
  const optional: PropertyPath[] = []
  for (const [step, name] of from.entries()) {
    const field = fields.find((f) => f.name === name)
    if (!field) return { problem: 'unknown_path_property', step }
    if (field.optional === true) optional.push(from.slice(0, step + 1))
    const last = step === from.length - 1
    if (field.type === 'object') {
      if (last) return { problem: 'copy_from_local_object' }
      fields = field.fields
    } else if (field.type === 'reference') {
      const found = resolveReference(field.definition, owner, resolve)
      if ('problem' in found) return { problem: 'unresolved_path', step }
      if (last) return { value: { definition: refOf(field.definition), optional } }
      fields = found.version.fields
      owner = found.version.workspaceId
    } else return last ? { problem: 'copy_from_value' } : { problem: 'path_through_value', step }
  }
  return { problem: 'malformed_copy' }
}

/**
 * Every value a source may read in a contract, at any depth (inside local objects and referenced
 * Definitions, resolved exactly), with the optional properties along each path. From the contract
 * alone, never from data: what an editor offers, each exactly as resolvePath would resolve it.
 */
export function readablePaths(input: DefinitionVersion, resolve?: Resolve): ReadablePath[] {
  const out: ReadablePath[] = []
  const walk = (fields: readonly Field[], owner: string | null, at: PropertyPath, optional: readonly PropertyPath[], level: number) => {
    if (level > MAX_OBJECT_LEVELS) return
    for (const f of fields) {
      const here = [...at, f.name]
      const absent = f.optional === true ? [...optional, here] : optional
      if (f.type === 'object') walk(f.fields, owner, here, absent, level + 1)
      else if (f.type === 'reference') {
        const found = resolveReference(f.definition, owner, resolve)
        if (!('problem' in found)) walk(found.version.fields, found.version.workspaceId, here, absent, level + 1)
      } else out.push({ path: here, type: f.type, optional: absent })
    }
  }
  walk(input.fields, input.workspaceId, [], [], 1)
  return out
}

/** A source object in a contract: a local object, or a referenced Definition (with its exact version). */
export interface ObjectPath {
  readonly path: PropertyPath
  readonly definition?: DefinitionRef
  readonly optional: readonly PropertyPath[]
}

/** Every source object in a contract, at any depth, with the optional properties along each path: what a presence condition or a copy may name. */
export function objectPaths(input: DefinitionVersion, resolve?: Resolve): ObjectPath[] {
  const out: ObjectPath[] = []
  const walk = (fields: readonly Field[], owner: string | null, at: PropertyPath, optional: readonly PropertyPath[], level: number) => {
    if (level > MAX_OBJECT_LEVELS) return
    for (const f of fields) {
      const here = [...at, f.name]
      const absent = f.optional === true ? [...optional, here] : optional
      if (f.type === 'object') {
        out.push({ path: here, optional: absent })
        walk(f.fields, owner, here, absent, level + 1)
      } else if (f.type === 'reference') {
        out.push({ path: here, definition: refOf(f.definition), optional: absent })
        const found = resolveReference(f.definition, owner, resolve)
        if (!('problem' in found)) walk(found.version.fields, found.version.workspaceId, here, absent, level + 1)
      }
    }
  }
  walk(input.fields, input.workspaceId, [], [], 1)
  return out
}

/** Whether `prefix` is `path` or one of the properties on its way. */
const isPrefix = (prefix: PropertyPath, path: PropertyPath) => prefix.length <= path.length && prefix.every((n, i) => n === path[i])
/** The optional properties a presence guarantee doesn't cover: those not on the path of an object known to be present. */
export const notGuaranteed = (optional: readonly PropertyPath[], guaranteed: readonly PropertyPath[]) =>
  optional.filter((o) => !guaranteed.some((g) => isPrefix(o, g)))

const isConstruction = (source: unknown): source is Extract<Expression, { kind: 'construct' }> =>
  kindOf(source) === 'object' && (source as { kind?: unknown }).kind === 'construct'
const isCopy = (source: unknown): source is Extract<Expression, { kind: 'copy' }> =>
  kindOf(source) === 'object' && (source as { kind?: unknown }).kind === 'copy'

/** A construction with each part of its shape: a presence, and properties with names. */
function wellFormedConstruction(node: Extract<Expression, { kind: 'construct' }>): boolean {
  const presence = node.presence as unknown as Record<string, unknown> | undefined
  const presenceOk = kindOf(presence) === 'object' && (presence!.when === 'always' || (presence!.when === 'present' && Object.hasOwn(presence!, 'source')))
  return presenceOk && Array.isArray(node.properties) && node.properties.every((p) => kindOf(p) === 'object' && typeof p.name === 'string')
}

/** Where in a source a problem is (the property's own name first, then steps into the source), and what it reads that may be absent. */
type SourcePath = readonly (string | number)[]
type Checked = { type: ArgumentType | 'invalid'; issues: { path: SourcePath; issue: Found }[]; reads: PropertyPath[] }

function checkArgument(arg: unknown, input: DefinitionVersion, path: SourcePath, operations: OperationTable, resolve?: Resolve): Checked {
  const fail = (issue: Found): Checked => ({ type: 'invalid', issues: [{ path, issue }], reads: [] })
  if (isConstruction(arg)) return fail({ problem: 'construction_in_expression' })
  if (isCopy(arg)) return fail({ problem: 'copy_in_expression' })
  if (!wellFormed(arg)) return fail({ problem: 'unsupported_source' })
  switch (arg.kind) {
    case 'construct': return fail({ problem: 'construction_in_expression' })
    case 'copy': return fail({ problem: 'copy_in_expression' })
    case 'literal': {
      const kind = kindOf(arg.value)
      return kind === 'string' || kind === 'number' || kind === 'boolean' ? { type: kind, issues: [], reads: [] } : fail({ problem: 'invalid_literal' })
    }
    case 'property': {
      const field = input.fields.find((f) => f.name === arg.name)
      if (!field) return fail({ problem: 'unknown_property', name: arg.name })
      if (field.type === 'object' || field.type === 'reference') return fail({ problem: 'object_property', name: arg.name })
      return { type: field.type, issues: [], reads: field.optional === true ? [[field.name]] : [] }
    }
    case 'path': {
      const found = resolvePath(input, arg.path, resolve)
      if ('readable' in found) return { type: found.readable.type, issues: [], reads: [...found.readable.optional] }
      if (!('step' in found)) return fail({ problem: found.problem })
      if (found.problem === 'unknown_path_property') return fail({ problem: 'unknown_path_property', step: found.step, name: String(arg.path[found.step]) })
      return fail({ problem: found.problem, step: found.step })
    }
    case 'list': {
      const items = arg.items.map((item, i) => checkArgument(item, input, [...path, i], operations, resolve))
      const issues = items.flatMap((c) => c.issues)
      for (const [i, c] of items.entries()) {
        if (c.type !== 'invalid' && c.type !== 'string') issues.push({ path: [...path, i], issue: { problem: 'list_item_type', expected: 'string', actual: c.type } })
      }
      return { type: issues.length ? 'invalid' : 'string[]', issues, reads: items.flatMap((c) => c.reads) }
    }
    case 'call': {
      const signature = operationIn(operations, arg.fn)
      if (!signature) return fail({ problem: 'unknown_function', fn: arg.fn })
      const here = [...path, arg.fn]
      if (arg.args.length !== signature.params.length) {
        return { type: 'invalid', issues: [{ path: here, issue: { problem: 'argument_count', fn: arg.fn, expected: signature.params.length, actual: arg.args.length } }], reads: [] }
      }
      const issues: Checked['issues'] = []
      const reads: PropertyPath[] = []
      for (const [i, a] of arg.args.entries()) {
        const c = checkArgument(a, input, [...here, i], operations, resolve)
        issues.push(...c.issues)
        reads.push(...c.reads)
        if (c.type !== 'invalid' && c.type !== signature.params[i]) issues.push({ path: [...here, i], issue: { problem: 'argument_type', fn: arg.fn, expected: signature.params[i]!, actual: c.type } })
      }
      return { type: issues.length ? 'invalid' : signature.returns, issues, reads }
    }
  }
}

/**
 * What a value source makes, exactly as checkMapping types it: a field type, a list of text, or
 * 'invalid' when the check finds a problem in it. For an editor deciding what to offer next (an
 * operation takes text, so it's offered on text); never a check of its own.
 */
export function sourceType(source: unknown, input: DefinitionVersion, options: CheckOptions): ArgumentType | 'invalid' {
  if (isConstruction(source) || isCopy(source)) return 'invalid'
  return checkArgument(source, input, [''], options.operations, options.resolve).type
}

export interface CheckOptions {
  /** The operations the Feature version applying it owns. */
  readonly operations: OperationTable
  /** How references resolve (the workspace's own versions, exactly). */
  readonly resolve?: Resolve
}

/**
 * Every problem a Mapping has against its exact contracts: `input`, the Definition version it reads,
 * and `output`, the one it builds, each resolved by the caller with `resolve`, which also resolves
 * every reference inside them. Problems are located in two parts: the output property (by its path
 * through built objects), and the place in its source. An empty list means the Mapping can be applied.
 */
export function checkMapping(properties: readonly MappingProperty[], input: DefinitionVersion, output: DefinitionVersion, options: CheckOptions): MappingIssue[] {
  const found: MappingIssue[] = []
  const add = (out: PropertyPath, path: SourcePath, issue: Found) => found.push({ ...issue, at: { output: out, expression: path.slice(1) } } as MappingIssue)

  /**
   * One object's properties against its own contract (`fields`), with the source objects known to be
   * present here (`guaranteed`). `fields` is null inside a construction for a property its object
   * doesn't have (already a problem): what's inside is still checked, against no contract.
   */
  function level(list: readonly MappingProperty[], fields: readonly Field[] | null, owner: string | null, at: PropertyPath, guaranteed: readonly PropertyPath[]) {
    const seen = new Set<string>()
    for (const [i, { name, source }] of list.entries()) {
      const out = [...at, name]
      const path: SourcePath = [name || i]
      if (!name) add(out, path, { problem: 'empty_name' })
      else if (seen.has(name)) add(out, path, { problem: 'duplicate_name' })
      seen.add(name)
      const target = fields?.find((f) => f.name === name)
      if (fields && name && !target) add(out, path, { problem: 'unknown_output_property', name })

      if (isCopy(source)) { copy(source, out, path, target, owner, guaranteed); continue }
      if (isConstruction(source)) { construction(source, out, path, target, owner, guaranteed); continue }
      const checked = checkArgument(source, input, path, options.operations, options.resolve)
      checked.issues.forEach(({ path: p, issue }) => add(out, p, issue))
      if (checked.type === 'string[]') add(out, path, { problem: 'list_not_allowed' })
      const type = checked.type === 'invalid' || checked.type === 'string[]' ? null : checked.type
      const reads = notGuaranteed(dedupe(checked.reads), guaranteed)
      // An object property is built, never made from a value.
      if (target && (target.type === 'object' || target.type === 'reference')) add(out, path, { problem: 'value_into_object' })
      else if (target && isScalarField(target) && type && type !== target.type) add(out, path, { problem: 'wrong_output_type', expected: target.type, actual: type })
      if (reads.length && target && target.optional !== true) add(out, path, { problem: 'may_be_absent', optional: reads })
    }
    // No object misses a required property: nothing is invented to fill one.
    for (const field of fields ?? []) {
      if (field.optional !== true && !list.some((p) => p.name === field.name)) add([...at, field.name], [field.name], { problem: 'missing_output_property', name: field.name })
    }
  }

  /** A whole-value copy: exactly the target's Definition version, available where it's needed. */
  function copy(node: Extract<Expression, { kind: 'copy' }>, out: PropertyPath, path: SourcePath, target: Field | undefined, owner: string | null, guaranteed: readonly PropertyPath[]) {
    if (target && isScalarField(target)) return add(out, path, { problem: 'copy_into_value' })
    if (target?.type === 'object') return add(out, path, { problem: 'copy_into_local_object' })
    const source = resolveCopySource(input, node.from, options.resolve)
    if (!('value' in source)) {
      if (source.problem === 'unknown_path_property') return add(out, path, { problem: 'unknown_path_property', step: source.step, name: String(node.from[source.step]) })
      if ('step' in source) return add(out, path, { problem: source.problem, step: source.step })
      return add(out, path, { problem: source.problem })
    }
    if (target?.type === 'reference') {
      if ('problem' in resolveReference(target.definition, owner, options.resolve)) return add(out, path, { problem: 'unresolved_output' })
      // Exact identity and version: nothing else makes two Definitions the same.
      if (!sameDefinition(source.value.definition, target.definition)) {
        return add(out, path, { problem: 'copy_identity_mismatch', expected: refOf(target.definition), actual: source.value.definition })
      }
    }
    const reads = notGuaranteed(source.value.optional, guaranteed)
    if (reads.length && target && target.optional !== true) add(out, path, { problem: 'may_be_absent', optional: reads })
  }

  function construction(node: Extract<Expression, { kind: 'construct' }>, out: PropertyPath, path: SourcePath, target: Field | undefined, owner: string | null, guaranteed: readonly PropertyPath[]) {
    if (!wellFormedConstruction(node)) return add(out, path, { problem: 'malformed_construction' })
    if (target && target.type !== 'object' && target.type !== 'reference') return add(out, path, { problem: 'construct_into_value' })
    let fields: readonly Field[] | null = null
    let inner = owner
    if (target?.type === 'object') fields = target.fields
    if (target?.type === 'reference') {
      const found = resolveReference(target.definition, owner, options.resolve)
      if ('problem' in found) return add(out, path, { problem: 'unresolved_output' })
      fields = found.version.fields
      inner = found.version.workspaceId
    }
    let scope = guaranteed
    if (node.presence.when === 'present') {
      const where = [...path, 'presence']
      const condition = resolveObjectPath(input, node.presence.source, options.resolve)
      if (Array.isArray(node.presence.source) && node.presence.source.length === 0) add(out, where, { problem: 'condition_not_chosen' })
      else if (!('object' in condition)) {
        if (condition.problem === 'unknown_path_property') add(out, where, { problem: 'unknown_path_property', step: condition.step, name: String(node.presence.source[condition.step]) })
        else if ('step' in condition) add(out, where, { problem: condition.problem, step: condition.step })
        else add(out, where, { problem: condition.problem })
      } else {
        // A required object is always made: a condition that may not hold can't build one.
        const may = notGuaranteed(condition.object.optional, guaranteed)
        if (may.length && target && target.optional !== true) add(out, where, { problem: 'may_be_absent', optional: may })
        scope = [...guaranteed, condition.object.path]
      }
    }
    level(node.properties, fields, inner, out, scope)
  }

  level(properties, output.fields, output.workspaceId, [], [])
  return found
}

const dedupe = (paths: readonly PropertyPath[]) => [...new Map(paths.map((p) => [JSON.stringify(p), p])).values()]

/**
 * Whether two lists of output properties say the same thing: each name built from exactly the same
 * source. Their order is ignored (presentation, at every depth); everything inside a source is compared
 * exactly, argument order and list order included. Lists with a repeated name are only the same when
 * identical, in order: nothing is guessed about which is which.
 */
export function sameMappingProperties(a: readonly MappingProperty[], b: readonly MappingProperty[]): boolean {
  if (a.length !== b.length) return false
  const byName = new Map(b.map((p) => [p.name, p]))
  if (byName.size !== b.length || new Set(a.map((p) => p.name)).size !== a.length) return sameData(a, b)
  return a.every((p) => byName.has(p.name) && sameSource(p.source, byName.get(p.name)!.source))
}

/** Sources compared exactly, except that a construction's properties are compared as properties (their order is presentation); its presence is meaning. */
function sameSource(a: Expression, b: Expression): boolean {
  if (isConstruction(a) && isConstruction(b)) {
    const keys = (x: object) => Object.keys(x).sort().join()
    return keys(a) === keys(b) && sameData(a.presence, b.presence) && Array.isArray(a.properties) && Array.isArray(b.properties) && sameMappingProperties(a.properties, b.properties)
  }
  return sameData(a, b)
}
