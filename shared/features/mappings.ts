import {
  type DefinitionRef, type DefinitionVersion, type Data, type Field, type FieldType, type PropertyPath, type Resolve, type Scalar,
  MAX_OBJECT_LEVELS, deepFreeze, frozenCopy, isScalarField, kindOf, refOf, resolveReference, sameData, sameDefinition,
} from './definitions'

/**
 * Mappings: how Orbit.Transform builds one object from another.
 *
 * A Mapping is a list of output properties, each with a name and a source. A source is a small,
 * closed expression tree: a literal, a property of the incoming value, or a call to one of a
 * fixed set of functions. It is data, never code: nothing is parsed from text and nothing is
 * evaluated as JavaScript.
 *
 * Functions belong to Transform versions. There is no global set of functions: each Transform
 * version owns exactly the operations it was made with (MappingFeature['functions'], a
 * FunctionTable), and checking and evaluating a source always takes that table explicitly, so a
 * version can neither accept nor run an operation it doesn't own. A table, each function in it and
 * each function's parameter list are frozen; lookup is by an own, exact identifier only (functionIn),
 * never through anything an object inherits. A published version's table is never changed: a new
 * operation means a new table for a new version, while the tree and the checks stay as they are.
 * A function identifier a version doesn't own is refused before anything runs (unknown_function),
 * whether some other version owns it or none does.
 *
 * A Mapping belongs to a workspace, names exact input and output Definition versions, and is
 * immutable once made: changing it makes a new version (reviseMapping). The order of its output
 * properties is presentation, like the order of a Definition's properties: each is built
 * independently of the others, so reordering them never makes a version (sameMappingProperties).
 * Order inside a source is meaning: a function's arguments and a list's items stay in order.
 *
 * Absence. An optional input property may be absent, and nothing here invents a value for it: a
 * source that reads an absent property has no value at all, so its output property is left out
 * (evaluatePresent). That is only allowed where the output property is optional too: a required
 * output fed by a source that may be absent is refused before anything runs (may_be_absent),
 * because Orbit can't promise a value it might not have. There is no fallback in the language yet.
 * This is Orbit.Transform v2's behaviour; v1 predates optional properties and refuses such sources
 * (absence_unsupported), keeping exactly the behaviour it was published with.
 *
 * Local objects and references. A source reads only top-level value properties: never a local object
 * or a referenced Definition, and nothing inside one (object_property). Nested reads and nested
 * output are future work, for a later Transform version. Decided for it, not built:
 *   - A whole value may be copied only between references to exactly the same Definition identity
 *     and version. Between different identities or versions it isn't supported, however alike they
 *     look; building the target property by property, explicitly, stays possible.
 *   - Copying a whole local object is deferred, not ruled out: an explicit structural transformation
 *     may come later, but no local object is ever given an identity of its own to make it possible.
 *   - An object is never left out automatically because it ended up empty: absent, empty ({}) and
 *     incomplete stay distinct, exactly as the validator tells them apart.
 *   - Open, for building objects (4.3): when an optional output object is built only while an
 *     optional source object is present, the source object's required properties may be guaranteed
 *     available within that condition. Its semantics are to be established before it is accepted
 *     or refused.
 *
 * Nested reads (Transform v3, provisional). A source may read a value inside a local object or a
 * referenced Definition by its structured path: { kind: 'path', path: ['contact', 'email'] }. A
 * path is a list of exact property names, at least two (a top-level read is a 'property' source, so
 * each read has one way to be written). Names are matched exactly, case included, and never split,
 * trimmed or corrected: a property literally named "a.b" is ['a.b'], never ['a', 'b']. The path is
 * resolved through the input contract (local objects, and references resolved exactly with the
 * domain's resolver) and must end at a value: reading a whole object as a value stays unsupported.
 * Absence follows the contract, never example data: a nested read may be absent when any property
 * along its path is optional (the leaf, or any parent), and then v2's rule applies unchanged (an
 * optional output is left out; a required one fed that way is refused before running). Only the
 * Feature versions that declare nested sources (MappingFeature['sources']) check them; the others
 * refuse a path source like any source they don't have (unsupported_source), and their problems keep
 * their Path. Problems checked for nested sources are located by MappingProblemLocation.
 *
 * Building objects (Transform v3, provisional). An output property that is a local object or a
 * reference to a Definition version is built property by property: its source is a construction,
 * { kind: 'construct', presence, properties }, whose properties are the object's own (each a value
 * expression or, deeper, a construction), checked against exactly that object's contract (a
 * referenced version resolved exactly). An object's properties are only ever made by its own
 * construction, so no output property can be made twice by overlapping operations. A construction
 * is a property's whole source: never a value inside an expression.
 *
 * Presence. A required output object is always built. An optional one is left out (not in the
 * Mapping), always built, or built when a source object is present ({ when: 'present', source }).
 * Never left out because its properties ended up absent, and never filled in: an object always built
 * may be empty ({}) when its contract allows that. A condition names its source object explicitly:
 * one not chosen yet is refused (condition_not_chosen), never filled in from the contract's order.
 *
 * Completeness, at every level. For Transform v3, every object (the output itself, and each built
 * object) is checked against its own contract before running: every required property made
 * (missing_output_property) by something that can't be absent there (may_be_absent), of the right
 * type (wrong_output_type), and nothing the object doesn't have (unknown_output_property). So an
 * incomplete or mismatched Mapping is refused before running (invalid_mapping) rather than run and
 * refused afterwards (failed, invalid_output), as v1 and v2 still do: an intentional change in
 * provisional v3, for invalid Mappings only; a valid Mapping makes exactly what it made before.
 * A check of some of a Mapping's properties on their own (`partial`, as an editor reviewing one
 * property at a time does) leaves the output's own completeness to whoever has them all.
 *
 * Presence guarantees. Within a construction built when source object P is present, P and every
 * property on its path are known to be present; anything a source reads that is optional only
 * because of them isn't absent there. Other optional properties (P's own optional children, anything
 * unrelated) still may be. Guarantees pass to nested constructions and add up; they never reach a
 * sibling or anything outside. The absence model is unchanged: a source's absence is still the list
 * of optional properties along what it reads; a guarantee only removes the ones it covers. At run
 * time the construction is only made when P is present, so evaluation agrees.
 *
 * Copying a whole value (Transform v3, provisional). An output property that references a
 * Definition version may be a copy of a whole value of exactly that version: { kind: 'copy', from }.
 * `from` is the exact path of a reference in the input, or [] for the whole input value. Its
 * Definition identity and version must be exactly the target's: matching names, matching
 * structures, another version of the same Definition or another Definition are never enough (for
 * those, build the value explicitly). A local object has no identity of its own, so it is never
 * copied whole (deferred), nor copied into. Availability is the same model as everywhere: a source
 * that may be absent (any optional property on its path, less what a presence guarantee covers)
 * can't fill a required property; an optional one is then left out. The value is copied exactly as
 * validated: nested values, absent optional properties and empty objects as they are; never rebuilt,
 * flattened or filled in. A copy is a property's whole source, never part of an expression, and a
 * property is a copy or a construction, never both: they are different operations, never equal.
 *
 * The source language is closed. A source of any other kind (one a later Transform version may
 * understand, or something malformed) is refused before anything runs (unsupported_source), never
 * guessed at and never evaluated: a version only runs what it was published to run. Sources of the
 * kinds below, well formed, mean exactly what they always meant.
 */

export type Expression =
  | { readonly kind: 'literal'; readonly value: Scalar }
  | { readonly kind: 'property'; readonly name: string }
  | { readonly kind: 'call'; readonly fn: string; readonly args: readonly Argument[] }
  /** A value inside a local object or a referenced Definition: exact names, at least two (Transform v3). */
  | { readonly kind: 'path'; readonly path: PropertyPath }
  /** An output object built property by property (Transform v3): a property's whole source, never a value inside one. */
  | { readonly kind: 'construct'; readonly presence: Presence; readonly properties: readonly MappingProperty[] }
  /** A whole value of exactly the target's Definition version, copied (Transform v3): a reference's exact path, or [] for the whole input. */
  | { readonly kind: 'copy'; readonly from: PropertyPath }

/** When a constructed object is made: always, or only when a source object (by exact path, one name or more) is present. */
export type Presence = { readonly when: 'always' } | { readonly when: 'present'; readonly source: PropertyPath }

/** A function's argument: one expression, or a list of them where the function takes a list. */
export type Argument = Expression | { readonly kind: 'list'; readonly items: readonly Expression[] }

/** What an argument can be: one value of a field type, or a list of strings. */
export type ArgumentType = FieldType | 'string[]'

/**
 * One operation: its parameter types, in order, its result type and what it does. `apply` is only
 * ever handed arguments of exactly those types (checked before running) and is total for them:
 * it returns a value for every such argument and never throws. An operation that could fail for
 * some values of its parameter types needs failure semantics this language doesn't have yet.
 */
export interface FunctionSpec {
  readonly params: readonly ArgumentType[]
  readonly returns: FieldType
  readonly apply: (args: readonly unknown[]) => Scalar
}

/** The operations one Transform version owns, by exact identifier. Frozen, with no prototype. */
export type FunctionTable = { readonly [fn: string]: FunctionSpec }

/** One operation, frozen with its parameter list, once: tables that share it share exactly this object. */
const operation = (spec: FunctionSpec): FunctionSpec => Object.freeze({ params: Object.freeze([...spec.params]), returns: spec.returns, apply: spec.apply })

/** A function table of frozen operations (operation): the table frozen and without a prototype, so nothing inherited can be found in it. */
function functionTable(specs: Record<string, FunctionSpec>): FunctionTable {
  const table = Object.create(null) as Record<string, FunctionSpec>
  for (const [fn, spec] of Object.entries(specs)) {
    if (!Object.isFrozen(spec) || !Object.isFrozen(spec.params)) throw new Error(`The operation ${fn} must be frozen`)
    table[fn] = spec
  }
  return Object.freeze(table)
}

/** Removes whitespace from both ends (JavaScript's trim: Unicode White_Space and line terminators). */
const trim = operation({ params: ['string'], returns: 'string', apply: ([text]) => (text as string).trim() })
/** Joins strings, with `separator` between each two. */
const join = operation({ params: ['string[]', 'string'], returns: 'string', apply: ([items, separator]) => (items as string[]).join(separator as string) })

/**
 * The operations Orbit.Transform v1 was published with, and exactly those of v2 and v3 too: trim and
 * join. Never extended: a version that does more has a table of its own.
 */
export const FUNCTIONS_V1: FunctionTable = functionTable({ trim, join })

/**
 * The first character of a text: its first Unicode code point after NFC normalization, or empty
 * text for empty text. NFC first, so a letter written as a base and a combining mark that has a
 * composed form ("A" + U+030A) gives that one composed letter ("Å"), exactly as when it was written
 * composed; and by code point, so a character outside the Basic Multilingual Plane ("𝒜", an emoji) is
 * never split into half a surrogate pair. Only the first character is normalized: what's returned
 * is NFC even if the text wasn't.
 *
 * A code point isn't always what a reader sees as one character (an extended grapheme cluster): a
 * letter with a combining mark that has no composed form keeps only its base ("q" + U+0307 gives
 * "q"), an emoji sequence keeps only its first code point (a family emoji gives its first person;
 * a flag gives its first regional indicator), and in scripts such as Devanagari a conjunct gives its
 * first consonant. Grapheme clusters were decided against: their segmentation rules change between
 * Unicode versions and depend on the runtime's ICU data (Intl.Segmenter), which this never consults.
 *
 * NFC uses the runtime's Unicode data too (String.prototype.normalize). Unicode's normalization
 * stability policy keeps the result identical for text whose characters every runtime involved
 * knows; text with characters newer than a runtime's Unicode version may normalize differently there
 * (an unknown combining mark isn't reordered or composed). So the result is deterministic within one
 * runtime, and across runtimes for characters they all know: no stronger claim is made.
 *
 * A text that isn't well-formed UTF-16 (a lone surrogate, which JSON can carry) is handled as it is:
 * a lone surrogate first gives that lone surrogate.
 */
function firstCharacterOf(text: string): string {
  const first = text.normalize('NFC').codePointAt(0)
  return first === undefined ? '' : String.fromCodePoint(first)
}

/**
 * Text in upper case, or in lower case: JavaScript's toUpperCase and toLowerCase, Unicode's default
 * case mappings, never a locale's (no Turkish dotted or dotless i, whatever the runtime's locale).
 * Full mappings, so the text may grow ("ß" → "SS", "ŉ" → "ʼN", "İ" lower-cased → "i̇", two code
 * points) and lower-casing Σ depends on its place in a word (Final_Sigma: "ΟΔΟΣ" → "οδος"). No
 * normalization: text in one normal form may come back in another. The mappings are those of the
 * Unicode version the JavaScript runtime implements; they change rarely, but a runtime with older
 * Unicode data may map a newly added character differently (or not at all).
 */
const uppercase = operation({ params: ['string'], returns: 'string', apply: ([text]) => (text as string).toUpperCase() })
const lowercase = operation({ params: ['string'], returns: 'string', apply: ([text]) => (text as string).toLowerCase() })

/**
 * The operations of Orbit.Transform v4 (provisional): v1's (trim, join), and firstCharacter,
 * uppercase and lowercase. Each takes text and gives text, and is defined for every text (empty
 * included), so composing them in any order the types allow can't fail. Order is meaning:
 * uppercase(firstCharacter("ßa")) is "SS", firstCharacter(uppercase("ßa")) is "S".
 */
export const FUNCTIONS_V4: FunctionTable = functionTable({
  trim, join,
  firstCharacter: operation({ params: ['string'], returns: 'string', apply: ([text]) => firstCharacterOf(text as string) }),
  uppercase,
  lowercase,
})

/**
 * The function an identifier names in a version's table, or null: only an own entry with exactly
 * that identifier (a string), never anything an object inherits ("toString", "__proto__", ...).
 */
export function functionIn(functions: FunctionTable, fn: unknown): FunctionSpec | null {
  return typeof fn === 'string' && Object.hasOwn(functions, fn) ? functions[fn]! : null
}

export interface MappingProperty {
  readonly name: string
  readonly source: Expression
}

export interface Mapping {
  readonly id: string
  readonly version: number
  readonly workspaceId: string
  readonly from: DefinitionRef
  readonly to: DefinitionRef
  readonly properties: readonly MappingProperty[]
}

/** Where in a Mapping a problem is: the property, then each step into its source. */
export type Path = readonly (string | number)[]

/**
 * A problem with a Mapping itself, found before anything runs. Like data issues, these name
 * properties, functions and types, never the data a Mapping would be applied to.
 */
export type MappingIssue =
  | { readonly problem: 'empty_name'; readonly path: Path }
  | { readonly problem: 'duplicate_name'; readonly path: Path }
  | { readonly problem: 'unknown_property'; readonly path: Path; readonly name: string }
  | { readonly problem: 'unknown_function'; readonly path: Path; readonly fn: string }
  | { readonly problem: 'argument_count'; readonly path: Path; readonly fn: string; readonly expected: number; readonly actual: number }
  | { readonly problem: 'argument_type'; readonly path: Path; readonly fn: string; readonly expected: ArgumentType; readonly actual: ArgumentType | 'invalid' }
  | { readonly problem: 'list_item_type'; readonly path: Path; readonly expected: 'string'; readonly actual: ArgumentType }
  | { readonly problem: 'list_not_allowed'; readonly path: Path }
  | { readonly problem: 'invalid_literal'; readonly path: Path }
  /** The source reads an optional input property, so it may have no value, but the output property is required. */
  | { readonly problem: 'may_be_absent'; readonly path: Path; readonly optional: readonly string[] }
  /** The source reads a local object or a referenced Definition as if it were a value. Sources read text, numbers and yes/no only; there are no nested reads. */
  | { readonly problem: 'object_property'; readonly path: Path; readonly name: string }
  /** The source reads an optional input property, and the Feature version applying it has no behaviour for absence. */
  | { readonly problem: 'absence_unsupported'; readonly path: Path; readonly optional: readonly string[] }
  /**
   * Not a source this language has (an unknown kind, or a known kind that isn't well formed). Says
   * where, never what it held: it may be anything.
   */
  | { readonly problem: 'unsupported_source'; readonly path: Path }

/**
 * Where a problem in a nested Mapping is (for a later Transform version; v1 and v2 use Path): the
 * output property it's about, as a PropertyPath (['contact', 'email']), and where inside that
 * property's source, as steps into the expression (function names and argument or item positions,
 * as Path does after the property today). Two separate lists, never one joined path, so an output
 * property named like a function, or a number, can't be mistaken for a step into its source.
 */
export interface MappingProblemLocation {
  readonly output: PropertyPath
  readonly expression: ExpressionPath
}
/** Steps into a source: a function's name, then an argument's or a list item's position. */
export type ExpressionPath = readonly (string | number)[]

/**
 * A problem as the checker finds it, before it's reported the way the Feature version reports
 * problems: Path for flat versions (MappingIssue), MappingProblemLocation for nested ones.
 */
export type FoundMappingIssue =
  | Exclude<MappingIssue, { readonly problem: 'may_be_absent' | 'absence_unsupported' }>
  /** The optional properties the source depends on, each by its full path (the leaf or a parent). */
  | { readonly problem: 'may_be_absent' | 'absence_unsupported'; readonly path: Path; readonly optional: readonly PropertyPath[] }
  /** A path source that isn't a list of at least two names. */
  | { readonly problem: 'malformed_path'; readonly path: Path }
  /** No property with exactly this name at that step of the path (`step`: its position, from 0). */
  | { readonly problem: 'unknown_path_property'; readonly path: Path; readonly step: number; readonly name: string }
  /** The path goes on past a value, as if it were an object. */
  | { readonly problem: 'path_through_value'; readonly path: Path; readonly step: number }
  /** The path ends at a local object or a referenced Definition: a source reads values only. */
  | { readonly problem: 'path_to_object'; readonly path: Path }
  /** A reference along the path doesn't resolve here (missing, or not allowed). */
  | { readonly problem: 'unresolved_path'; readonly path: Path; readonly step: number }
  /** A construction isn't well formed (its presence or its properties). */
  | { readonly problem: 'malformed_construction'; readonly path: Path }
  /** A construction used as a value inside an expression: it can only be a property's whole source. */
  | { readonly problem: 'construction_in_expression'; readonly path: Path }
  /** A construction for an output property that is a value, not an object. */
  | { readonly problem: 'construct_into_value'; readonly path: Path }
  /** A value expression for an output property that is an object (build it instead). */
  | { readonly problem: 'value_into_object'; readonly path: Path }
  /** Inside a construction: a property the object's contract doesn't have. */
  | { readonly problem: 'unknown_output_property'; readonly path: Path; readonly name: string }
  /** Inside a construction: a required property nothing makes. */
  | { readonly problem: 'missing_output_property'; readonly path: Path; readonly name: string }
  /** Inside a construction: a value of another type than the property's. */
  | { readonly problem: 'wrong_output_type'; readonly path: Path; readonly expected: FieldType; readonly actual: FieldType }
  /** A presence condition that names a value, not a source object. */
  | { readonly problem: 'condition_not_object'; readonly path: Path }
  /** A presence condition whose source object hasn't been chosen yet (an empty path). */
  | { readonly problem: 'condition_not_chosen'; readonly path: Path }
  /** A copy whose source isn't a path of exact names. */
  | { readonly problem: 'malformed_copy'; readonly path: Path }
  /** A copy used as a value inside an expression: it can only be a property's whole source. */
  | { readonly problem: 'copy_in_expression'; readonly path: Path }
  /** A copy for an output property that is a value: only a referenced Definition's value is copied. */
  | { readonly problem: 'copy_into_value'; readonly path: Path }
  /** A copy for a local object: it has no identity to match, so it is built instead (copying deferred). */
  | { readonly problem: 'copy_into_local_object'; readonly path: Path }
  /** A copy from a local object: it has no identity, so it is never copied whole. */
  | { readonly problem: 'copy_from_local_object'; readonly path: Path }
  /** A copy from a value: only a referenced Definition's value (or the whole input) is copied. */
  | { readonly problem: 'copy_from_value'; readonly path: Path }
  /** A copy from another Definition, or another version of it, than the target's. */
  | { readonly problem: 'copy_identity_mismatch'; readonly path: Path; readonly expected: DefinitionRef; readonly actual: DefinitionRef }
  /** An output reference that doesn't resolve here (missing, or not allowed). */
  | { readonly problem: 'unresolved_output'; readonly path: Path }

type Locate<T> = T extends { readonly path: Path } ? { readonly [K in keyof T as K extends 'path' ? never : K]: T[K] } & { readonly at: MappingProblemLocation } : never
/** A problem with a Mapping checked for nested sources (Transform v3): located in two parts. */
export type LocatedMappingIssue = Locate<FoundMappingIssue>
/** A Mapping problem in either representation: Path (flat versions) or located (nested ones). */
export type AnyMappingIssue = MappingIssue | LocatedMappingIssue

/** `reads`: the optional input properties the argument depends on, by full path (absent if any of them is). */
type Checked = { type: ArgumentType | 'invalid'; issues: FoundMappingIssue[]; reads: PropertyPath[] }

/** What a check may accept: nested sources (and how references resolve for them), or flat ones only, and the version's own operations. */
interface Accepts {
  readonly nested: boolean
  readonly functions: FunctionTable
  readonly resolve?: Resolve
  /** Only some of a Mapping's properties: the output's own completeness isn't judged (see above). */
  readonly partial?: boolean
}

/** Whether something is a source of a kind this language has, with each part of the shape that kind needs. */
function wellFormed(arg: unknown, nested: boolean): arg is Argument {
  if (kindOf(arg) !== 'object') return false
  const a = arg as Record<string, unknown>
  switch (a.kind) {
    case 'literal': return Object.hasOwn(a, 'value')
    case 'property': return typeof a.name === 'string'
    case 'list': return Array.isArray(a.items)
    case 'call': return typeof a.fn === 'string' && Array.isArray(a.args)
    // Its shape is checked where it's resolved (malformed_path), so that problem can say so.
    case 'path': return nested
    default: return false
  }
}

/** One value a source may read, wherever it is in the input contract. */
export interface ReadablePath {
  /** Exact names, outermost first. */
  readonly path: PropertyPath
  readonly type: FieldType
  /** The optional properties along the path (the leaf or any parent), each by its full path: it may be absent if any is. */
  readonly optional: readonly PropertyPath[]
}

/** A list of exact property names, at least `min` and no more than the depth limit: the shape of a path, a condition's source and a copy's source. */
function exactNames(names: unknown, min: number): names is PropertyPath {
  return Array.isArray(names) && names.length >= min && names.length <= MAX_OBJECT_LEVELS && names.every((n) => typeof n === 'string')
}

/**
 * Whether a source (or one part of one) is something this language has, well formed, whichever
 * Transform version reads it: a value expression, a nested read, a construction or a copy, each of
 * the shape the version that reads it requires (its own parts aside: they are judged where they are).
 * It decides nothing about what any version accepts (checkMapping, checkNestedMapping do). It tells a
 * capability a version lacks (a nested read, for a flat version) from something no version could
 * read, for whoever explains an unsupported_source: both are refused the same way, as published.
 */
export function wellFormedSource(source: unknown): boolean {
  if (kindOf(source) !== 'object') return false
  const s = source as Record<string, unknown>
  if (s.kind === 'path') return exactNames(s.path, 2)
  if (s.kind === 'copy') return exactNames(s.from, 0)
  if (s.kind === 'construct') return wellFormedConstruction(s as Extract<Expression, { kind: 'construct' }>)
  return wellFormed(s, false)
}

/**
 * Which property a flat Path starts at: its first step is the property's name, or its position when
 * it has no name (checkProperties). With two properties of one name (itself a problem), the first. -1: none.
 */
export function propertyIndexAt(properties: readonly MappingProperty[], path: Path): number {
  const first = path[0]
  if (typeof first === 'number') return first < properties.length ? first : -1
  return properties.findIndex((p) => p.name === first)
}

/**
 * The part of a Mapping a flat Path leads to: the property it starts at (propertyIndexAt), then into
 * a call's arguments (a function's name, then a position) and a list's items (a position). Undefined
 * when nothing is there.
 */
export function sourceAt(properties: readonly MappingProperty[], path: Path): unknown {
  let here: unknown = properties[propertyIndexAt(properties, path)]?.source
  for (const step of path.slice(1)) {
    if (typeof step === 'string') continue
    const node = here as { kind?: unknown; args?: unknown; items?: unknown } | undefined
    const inner = node?.kind === 'call' ? node.args : node?.kind === 'list' ? node.items : undefined
    here = Array.isArray(inner) ? inner[step] : undefined
  }
  return here
}

type Resolved = { readonly readable: ReadablePath } | { readonly problem: 'malformed_path' | 'path_to_object' } | { readonly problem: 'unknown_path_property' | 'path_through_value' | 'unresolved_path'; readonly step: number }

/**
 * Where a path leads in a contract: a value (its type, and what may make it absent), or why it
 * doesn't. Through local objects, and through references resolved exactly (the containing version's
 * owner decides what it may reference, as everywhere). Names match exactly; nothing is guessed.
 */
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

/**
 * Where a presence condition leads: a source object (a local object or a referenced Definition, one
 * name or more), and the optional properties along its path; or why it doesn't.
 */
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

/** Whether `prefix` is `path` or one of the properties on its way. */
const isPrefix = (prefix: PropertyPath, path: PropertyPath) => prefix.length <= path.length && prefix.every((n, i) => n === path[i])
/**
 * The optional properties a guarantee doesn't cover: those not on the path of an object known to be
 * present (presence guarantees). The one rule, for checking and for anything that shows availability.
 */
export const notGuaranteed = (optional: readonly PropertyPath[], guaranteed: readonly PropertyPath[]) =>
  optional.filter((o) => !guaranteed.some((g) => isPrefix(o, g)))

/** A source object a presence condition may name: a local object or a reference, at any depth. */
export interface ObjectPath {
  readonly path: PropertyPath
  /** The referenced version, when it's a reference. */
  readonly definition?: DefinitionRef
  /** The optional properties along its path, itself included. */
  readonly optional: readonly PropertyPath[]
}

/** Every source object in a contract, depth-first: what a construction may be conditioned on. */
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
        out.push({ path: here, definition: f.definition, optional: absent })
        const found = resolveReference(f.definition, owner, resolve)
        if (!('problem' in found)) walk(found.version.fields, found.version.workspaceId, here, absent, level + 1)
      }
    }
  }
  walk(input.fields, input.workspaceId, [], [], 1)
  return out
}

const isConstruction = (source: unknown): source is Extract<Expression, { kind: 'construct' }> =>
  kindOf(source) === 'object' && (source as { kind?: unknown }).kind === 'construct'
const isCopy = (source: unknown): source is Extract<Expression, { kind: 'copy' }> =>
  kindOf(source) === 'object' && (source as { kind?: unknown }).kind === 'copy'

type CopyResolved = { readonly value: { readonly definition: DefinitionRef; readonly optional: readonly PropertyPath[] } }
  | { readonly problem: 'malformed_copy' | 'copy_from_local_object' | 'copy_from_value' }
  | { readonly problem: 'unknown_path_property' | 'path_through_value' | 'unresolved_path'; readonly step: number }

/**
 * What a copy's source is: a value of exactly which Definition version, and the optional properties
 * on its way; or why it can't be copied. [] is the whole input, of the input's own version.
 * References along the way (and the one copied) resolve exactly, with the owner rules as everywhere.
 */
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

/** A construction with each part of its shape: a presence, and properties with names. */
function wellFormedConstruction(node: Extract<Expression, { kind: 'construct' }>): boolean {
  const presence = node.presence as unknown as Record<string, unknown> | undefined
  const presenceOk = kindOf(presence) === 'object' && (presence!.when === 'always' || (presence!.when === 'present' && Object.hasOwn(presence!, 'source')))
  return presenceOk && Array.isArray(node.properties) && node.properties.every((p) => kindOf(p) === 'object' && typeof p.name === 'string')
}

/**
 * Every value a source may read in a contract, depth-first in the contract's order: top-level ones
 * (read as 'property') and nested ones (read as 'path'). A reference that doesn't resolve here
 * offers nothing inside it. For choosing a source; the check is still resolvePath.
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

function checkArgument(arg: Argument, input: DefinitionVersion, path: Path, accepts: Accepts): Checked {
  if (accepts.nested && isConstruction(arg)) return { type: 'invalid', issues: [{ problem: 'construction_in_expression', path }], reads: [] }
  if (accepts.nested && isCopy(arg)) return { type: 'invalid', issues: [{ problem: 'copy_in_expression', path }], reads: [] }
  if (!wellFormed(arg, accepts.nested)) return { type: 'invalid', issues: [{ problem: 'unsupported_source', path }], reads: [] }
  switch (arg.kind) {
    case 'construct': return { type: 'invalid', issues: [{ problem: 'construction_in_expression', path }], reads: [] }
    case 'copy': return { type: 'invalid', issues: [{ problem: 'copy_in_expression', path }], reads: [] }
    case 'literal': {
      const kind = kindOf(arg.value)
      return kind === 'string' || kind === 'number' || kind === 'boolean'
        ? { type: kind, issues: [], reads: [] }
        : { type: 'invalid', issues: [{ problem: 'invalid_literal', path }], reads: [] }
    }
    case 'property': {
      const field = input.fields.find((f) => f.name === arg.name)
      if (!field) return { type: 'invalid', issues: [{ problem: 'unknown_property', path, name: arg.name }], reads: [] }
      if (field.type === 'object' || field.type === 'reference') return { type: 'invalid', issues: [{ problem: 'object_property', path, name: arg.name }], reads: [] }
      return { type: field.type, issues: [], reads: field.optional === true ? [[field.name]] : [] }
    }
    case 'path': {
      const found = resolvePath(input, arg.path, accepts.resolve)
      if ('readable' in found) return { type: found.readable.type, issues: [], reads: [...found.readable.optional] }
      const issue: FoundMappingIssue = !('step' in found)
        ? { problem: found.problem, path }
        : found.problem === 'unknown_path_property'
          ? { problem: 'unknown_path_property', path, step: found.step, name: arg.path[found.step]! }
          : { problem: found.problem, path, step: found.step }
      return { type: 'invalid', issues: [issue], reads: [] }
    }
    case 'list': {
      const items = arg.items.map((item, i) => checkArgument(item, input, [...path, i], accepts))
      const issues = items.flatMap((c) => c.issues)
      for (const [i, c] of items.entries()) {
        if (c.type !== 'invalid' && c.type !== 'string') issues.push({ problem: 'list_item_type', path: [...path, i], expected: 'string', actual: c.type })
      }
      return { type: issues.length ? 'invalid' : 'string[]', issues, reads: items.flatMap((c) => c.reads) }
    }
    case 'call': {
      const spec = functionIn(accepts.functions, arg.fn)
      if (!spec) return { type: 'invalid', issues: [{ problem: 'unknown_function', path, fn: arg.fn }], reads: [] }
      const here = [...path, arg.fn]
      if (arg.args.length !== spec.params.length) {
        return { type: 'invalid', issues: [{ problem: 'argument_count', path: here, fn: arg.fn, expected: spec.params.length, actual: arg.args.length }], reads: [] }
      }
      const issues: FoundMappingIssue[] = []
      const reads: PropertyPath[] = []
      for (const [i, a] of arg.args.entries()) {
        const c = checkArgument(a, input, [...here, i], accepts)
        issues.push(...c.issues)
        reads.push(...c.reads)
        if (c.type !== 'invalid' && c.type !== spec.params[i]) issues.push({ problem: 'argument_type', path: [...here, i], fn: arg.fn, expected: spec.params[i]!, actual: c.type })
      }
      return { type: issues.length ? 'invalid' : spec.returns, issues, reads }
    }
  }
}

/** Checks one property's source: its type (or why it has none) and the optional input it reads. */
function checkSource(source: Expression, input: DefinitionVersion, path: Path, accepts: Accepts): { type: FieldType | null; issues: FoundMappingIssue[]; reads: PropertyPath[] } {
  const c = checkArgument(source, input, path, accepts)
  const reads = [...new Map(c.reads.map((r) => [JSON.stringify(r), r])).values()]
  if (c.type === 'string[]') return { type: null, issues: [...c.issues, { problem: 'list_not_allowed', path }], reads }
  return { type: c.type === 'invalid' ? null : c.type, issues: c.issues, reads }
}

/**
 * Whether a Mapping can be applied to values of `input`, the type each property will have, and
 * which may be absent (`absent`: the optional input properties each one reads). Checked before
 * Transform runs. Given the `output` Definition, a required output property that may be absent is
 * refused too. `absence` is what the Feature version applying it does with an absent input
 * (MappingFeature['absence']): one without behaviour for it ('unsupported') can't take a source
 * that reads an optional property at all. `functions` are the operations that version owns
 * (MappingFeature['functions']): a call to anything else is refused (unknown_function). Whether the
 * result satisfies the target is a separate question, answered by validating the output (the
 * boundary never trusts a Feature's result).
 */
export function checkMapping(mapping: Pick<Mapping, 'properties'>, input: DefinitionVersion, output: DefinitionVersion | undefined, options: { readonly absence?: 'unsupported' | 'omitted'; readonly functions: FunctionTable }) {
  const { found, types, absent } = checkProperties(mapping, input, output, options.absence ?? 'omitted', { nested: false, functions: options.functions })
  // Flat sources read top-level properties only, so each optional one is named as it always was.
  const issues = found.map(({ issue }) => ('optional' in issue ? { ...issue, optional: issue.optional.map((p) => p[0]!) } : issue) as MappingIssue)
  return { issues, types, absent: absent.map((reads) => reads.map((p) => p[0]!)) }
}

/**
 * checkMapping for a Feature version that reads nested sources (Transform v3): paths resolved
 * through the input contract with `resolve`, absence through every optional property along them,
 * problems located in two parts (the output property, and the place in its source), calls checked
 * against exactly that version's operations (`functions`).
 */
export function checkNestedMapping(mapping: Pick<Mapping, 'properties'>, input: DefinitionVersion, output: DefinitionVersion | undefined, options: { readonly absence?: 'unsupported' | 'omitted'; readonly resolve?: Resolve; readonly partial?: boolean; readonly functions: FunctionTable }) {
  const { found, types, absent } = checkProperties(mapping, input, output, options.absence ?? 'omitted', { nested: true, resolve: options.resolve, partial: options.partial, functions: options.functions })
  const issues = found.map(({ output, issue }): LocatedMappingIssue => {
    const { path, ...rest } = issue
    return { ...rest, at: { output, expression: path.slice(1) } } as LocatedMappingIssue
  })
  return { issues, types, absent }
}

/**
 * Checks properties at every level. At the top, the output's properties as flat versions always
 * have; inside a construction (nested versions only), against that object's own contract too:
 * nothing it doesn't have, every required property made, each of its type. `guaranteed`: the source
 * objects known to be present here (presence guarantees from enclosing constructions).
 */
function checkProperties(mapping: Pick<Mapping, 'properties'>, input: DefinitionVersion, output: DefinitionVersion | undefined, absence: 'unsupported' | 'omitted', accepts: Accepts) {
  const found: { output: PropertyPath; issue: FoundMappingIssue }[] = []
  const types: (FieldType | null)[] = []
  const absent: PropertyPath[][] = []

  function level(properties: readonly MappingProperty[], fields: readonly Field[] | null, owner: string | null, at: PropertyPath, guaranteed: readonly PropertyPath[], inside: boolean) {
    const seen = new Set<string>()
    // Each object against its own contract: inside every construction, and (for nested versions,
    // unless only some properties are being checked) the output itself.
    const strict = inside || (accepts.nested && !accepts.partial)
    for (const [i, { name, source }] of properties.entries()) {
      const out = [...at, name]
      const path = [name || i]
      const add = (issue: FoundMappingIssue, where: PropertyPath = out) => found.push({ output: where, issue })
      if (!name) add({ problem: 'empty_name', path })
      else if (seen.has(name)) add({ problem: 'duplicate_name', path })
      seen.add(name)
      const target = fields?.find((field) => field.name === name)
      if (strict && fields && name && !target) add({ problem: 'unknown_output_property', path, name })

      if (accepts.nested && isCopy(source)) {
        const reads = copy(source, path, target, owner, guaranteed, add)
        if (!inside) { types.push(null); absent.push(reads) }
        continue
      }
      if (accepts.nested && isConstruction(source)) {
        if (!inside) { types.push(null); absent.push([]) }
        construction(source, path, out, target, owner, guaranteed, add)
        continue
      }
      const checked = checkSource(source, input, path, accepts)
      const reads = notGuaranteed(checked.reads, guaranteed)
      checked.issues.forEach((issue) => add(issue))
      if (!inside) { types.push(checked.type); absent.push(reads) }
      // An object property is built, never made from a value (at any level, for versions that build objects).
      if (accepts.nested && target && (target.type === 'object' || target.type === 'reference')) add({ problem: 'value_into_object', path })
      else if (strict && target && isScalarField(target) && checked.type && checked.type !== target.type) add({ problem: 'wrong_output_type', path, expected: target.type, actual: checked.type })
      if (reads.length && absence === 'unsupported') add({ problem: 'absence_unsupported', path, optional: reads })
      else if (reads.length && target && target.optional !== true) add({ problem: 'may_be_absent', path, optional: reads })
    }
    // No object misses a required property: nothing is invented to fill one.
    if (strict && fields) {
      for (const field of fields) {
        if (field.optional !== true && !properties.some((p) => p.name === field.name)) {
          found.push({ output: [...at, field.name], issue: { problem: 'missing_output_property', path: [field.name], name: field.name } })
        }
      }
    }
  }

  /** A whole-value copy: exactly the target's Definition version, available where it's needed. Returns what may make it absent. */
  function copy(node: Extract<Expression, { kind: 'copy' }>, path: Path, target: Field | undefined, owner: string | null, guaranteed: readonly PropertyPath[], add: (issue: FoundMappingIssue) => void): PropertyPath[] {
    if (target && isScalarField(target)) { add({ problem: 'copy_into_value', path }); return [] }
    if (target?.type === 'object') { add({ problem: 'copy_into_local_object', path }); return [] }
    const source = resolveCopySource(input, node.from, accepts.resolve)
    if (!('value' in source)) {
      if (source.problem === 'unknown_path_property') add({ problem: 'unknown_path_property', path, step: source.step, name: String(node.from[source.step]) })
      else if ('step' in source) add({ problem: source.problem, path, step: source.step })
      else add({ problem: source.problem, path })
      return []
    }
    if (target?.type === 'reference') {
      if ('problem' in resolveReference(target.definition, owner, accepts.resolve)) { add({ problem: 'unresolved_output', path }); return [] }
      // Exact identity and version: nothing else makes two Definitions the same.
      if (!sameDefinition(source.value.definition, target.definition)) {
        add({ problem: 'copy_identity_mismatch', path, expected: refOf(target.definition), actual: source.value.definition })
        return []
      }
    }
    const reads = notGuaranteed(source.value.optional, guaranteed)
    if (reads.length && absence === 'unsupported') add({ problem: 'absence_unsupported', path, optional: reads })
    else if (reads.length && target && target.optional !== true) add({ problem: 'may_be_absent', path, optional: reads })
    return reads
  }

  function construction(node: Extract<Expression, { kind: 'construct' }>, path: Path, out: PropertyPath, target: Field | undefined, owner: string | null, guaranteed: readonly PropertyPath[], add: (issue: FoundMappingIssue) => void) {
    if (!wellFormedConstruction(node)) return add({ problem: 'malformed_construction', path })
    let fields: readonly Field[] | null = null
    let inner = owner
    if (target && target.type !== 'object' && target.type !== 'reference') return add({ problem: 'construct_into_value', path })
    if (target?.type === 'object') fields = target.fields
    if (target?.type === 'reference') {
      const found = resolveReference(target.definition, owner, accepts.resolve)
      if ('problem' in found) return add({ problem: 'unresolved_output', path })
      fields = found.version.fields
      inner = found.version.workspaceId
    }
    let scope = guaranteed
    if (node.presence.when === 'present') {
      const where = [...path, 'presence']
      const condition = resolveObjectPath(input, node.presence.source, accepts.resolve)
      if (Array.isArray(node.presence.source) && node.presence.source.length === 0) add({ problem: 'condition_not_chosen', path: where })
      else if (!('object' in condition)) {
        if (condition.problem === 'unknown_path_property') add({ problem: 'unknown_path_property', path: where, step: condition.step, name: String(node.presence.source[condition.step]) })
        else if ('step' in condition) add({ problem: condition.problem, path: where, step: condition.step })
        else add({ problem: condition.problem, path: where })
      } else {
        // A required object is always made: a condition that may not hold can't build one.
        const may = notGuaranteed(condition.object.optional, guaranteed)
        if (may.length && target && target.optional !== true) add({ problem: 'may_be_absent', path: where, optional: may })
        scope = [...guaranteed, condition.object.path]
      }
    }
    level(node.properties, fields, inner, out, scope, true)
  }

  level(mapping.properties, output?.fields ?? null, output?.workspaceId ?? null, [], [], false)
  return { found, types, absent }
}

function evaluateArgument(arg: Argument, input: Data, functions: FunctionTable): Scalar | Scalar[] {
  switch (arg.kind) {
    case 'literal':
      return arg.value
    case 'property':
      if (!Object.hasOwn(input, arg.name)) throw new Error('A source refers to a property the value does not have')
      // checkMapping lets a source read only value properties (never a local object: object_property).
      return input[arg.name] as Scalar
    case 'path': {
      const found = valueAt(input, arg.path)
      if (!found.present) throw new Error('A source refers to a property the value does not have')
      return found.value as Scalar
    }
    case 'list':
      return arg.items.map((item) => evaluateArgument(item, input, functions) as Scalar)
    case 'call': {
      // Only the running version's own operations: checked before running (unknown_function), and never found anywhere else.
      const spec = functionIn(functions, arg.fn)
      if (!spec) throw new Error('A source calls a function this Transform version does not have')
      return spec.apply(arg.args.map((a) => evaluateArgument(a, input, functions)))
    }
    case 'construct':
      throw new Error('A construction is a property’s whole source, never a value inside one')
    case 'copy':
      throw new Error('A copy is a property’s whole source, never a value inside one')
  }
}

/**
 * A property's value for `input`, with the operations of the version running it (`functions`). Only
 * for Mappings that version's check found sound, and complete input.
 */
export const evaluate = (source: Expression, input: Data, functions: FunctionTable): Scalar => evaluateArgument(source, input, functions) as Scalar

/** Every input property a source reads, by full path, wherever it is in the tree. */
function propertiesRead(arg: Argument): PropertyPath[] {
  switch (arg.kind) {
    case 'literal': return []
    case 'property': return [[arg.name]]
    case 'path': return [arg.path]
    case 'construct': return []
    case 'copy': return []
    case 'list': return arg.items.flatMap(propertiesRead)
    case 'call': return arg.args.flatMap(propertiesRead)
  }
}

/**
 * The value at a path in some (validated) data, or that it isn't there: a property absent at any
 * step means absent. Only a missing property is absence: anything else where an object should be
 * (null included) means the data doesn't fit its contract, so it is refused, never read as absent.
 */
function valueAt(data: Data, path: PropertyPath): { readonly present: true; readonly value: unknown } | { readonly present: false } {
  let here: unknown = data
  for (const name of path) {
    if (kindOf(here) !== 'object') throw new Error('A source reads through something that isn’t an object')
    if (!Object.hasOwn(here as object, name)) return { present: false }
    here = (here as Record<string, unknown>)[name]
  }
  return { present: true, value: here }
}

/**
 * A property's value for `input`, or none when the source reads a property the input doesn't have
 * (an optional one, left out). Nothing is substituted: no empty text, zero, false or null. Calls use
 * the operations of the version running it (`functions`).
 */
export function evaluatePresent(source: Expression, input: Data, functions: FunctionTable): { readonly present: true; readonly value: Scalar | Data } | { readonly present: false } {
  if (source.kind === 'construct') return construct(source, input, functions)
  // A copy is the value as it is (validated input, never changed): the boundary hands on a private frozen copy of the result.
  if (source.kind === 'copy') {
    const found = valueAt(input, source.from)
    return found.present ? { present: true, value: found.value as Data } : { present: false }
  }
  if (propertiesRead(source).some((path) => !valueAt(input, path).present)) return { present: false }
  return { present: true, value: evaluate(source, input, functions) }
}

/**
 * A constructed object: left out when its condition's source object isn't there; otherwise each of
 * its properties made as everywhere (left out when absent). Nothing is filled in, and an object
 * whose properties are all absent is still made ({}): only its condition leaves it out.
 */
function construct(node: Extract<Expression, { kind: 'construct' }>, input: Data, functions: FunctionTable): { readonly present: true; readonly value: Data } | { readonly present: false } {
  if (node.presence.when === 'present' && !valueAt(input, node.presence.source).present) return { present: false }
  const value: Record<string, Scalar | Data> = {}
  for (const p of node.properties) {
    const made = evaluatePresent(p.source, input, functions)
    if (made.present) value[p.name] = made.value
  }
  return { present: true, value }
}

/**
 * Whether two lists of output properties say the same thing: each name built from exactly the same
 * source. Their order is ignored (presentation); everything inside a source is compared exactly,
 * argument order and list order included. Lists with a repeated name (which checkMapping refuses)
 * are only the same when identical, in order: nothing is guessed about which is which.
 */
export function sameMappingProperties(a: readonly MappingProperty[], b: readonly MappingProperty[]): boolean {
  if (a.length !== b.length) return false
  const byName = new Map(b.map((p) => [p.name, p]))
  if (byName.size !== b.length || new Set(a.map((p) => p.name)).size !== a.length) return sameData(a, b)
  return a.every((p) => byName.has(p.name) && sameSource(p.source, byName.get(p.name)!.source))
}

/** Sources compared exactly, except that a construction's properties are compared as properties (their order is presentation, at every depth); its presence is meaning. */
function sameSource(a: Expression, b: Expression): boolean {
  if (isConstruction(a) && isConstruction(b)) {
    const keys = (x: object) => Object.keys(x).sort().join()
    return keys(a) === keys(b) && sameData(a.presence, b.presence) && Array.isArray(a.properties) && Array.isArray(b.properties) && sameMappingProperties(a.properties, b.properties)
  }
  return sameData(a, b)
}

/** A Mapping's next version: same identity and contracts, new properties, frozen. */
export function reviseMapping(previous: Mapping, properties: readonly MappingProperty[]): Mapping {
  return deepFreeze({ ...previous, version: previous.version + 1, properties: frozenCopy(properties) })
}

/** A compact, read-only rendering of a source, e.g. join([trim(firstName), " ", lastName], ""). */
export function formatSource(arg: Argument): string {
  switch (arg.kind) {
    case 'literal':
      return JSON.stringify(arg.value) ?? String(arg.value)
    case 'property':
      return arg.name || '?'
    case 'list':
      return `[${arg.items.map(formatSource).join(', ')}]`
    case 'call':
      return `${arg.fn}(${arg.args.map(formatSource).join(', ')})`
    case 'path':
      return arg.path.join(' › ')
    case 'copy':
      return `copy(${!Array.isArray(arg.from) ? '?' : arg.from.length ? arg.from.join(' › ') : 'the input'})`
    case 'construct':
      return `object(${arg.presence.when === 'present' ? `when ${arg.presence.source.join(' › ')}` : 'always'}){ ${arg.properties.map((p) => `${p.name}: ${formatSource(p.source)}`).join(', ')} }`
    default:
      return '?'
  }
}
