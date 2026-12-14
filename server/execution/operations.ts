// What Orbit.Transform v1's operations do when a Mapping runs: server-only behaviour, under the exact
// identity of the version it belongs to (docs/domain/features.md). The specification
// (featureCatalogue.ts) says what each does, in words; the signatures (featureImplementations.ts) say
// their types; this says how, once, and a test holds the three together: the same operations, the
// same identifiers, and these behaviours satisfying the specification's own examples.
//
// From the approved experiment's evaluator (d166c65, shared/features/mappings.ts: trim, join,
// firstCharacter, uppercase, lowercase), unchanged. Each operation is handed arguments of exactly its
// signature's types (checked before running) and is total for them: it returns a value for every
// such argument and never throws.
import type { Scalar } from '#shared/features/definitions'

/** One operation's behaviour: its arguments, already of its signature's types, to its result. */
export type OperationBehaviour = (args: readonly unknown[]) => Scalar

/** Removes whitespace from both ends (JavaScript's trim: Unicode White_Space and line terminators). */
const trim: OperationBehaviour = ([text]) => (text as string).trim()

/** Joins texts, with the separator between each two. */
const join: OperationBehaviour = ([items, separator]) => (items as string[]).join(separator as string)

/**
 * The first character of a text: its first Unicode code point after NFC normalisation, or empty
 * text for empty text. NFC first, so a letter written as a base and a combining mark that has a
 * composed form gives that one composed letter; by code point, so a character outside the Basic
 * Multilingual Plane is never split into half a surrogate pair. (The reference's full note, d166c65,
 * explains what this deliberately isn't: grapheme clusters.)
 */
const firstCharacter: OperationBehaviour = ([text]) => {
  const first = (text as string).normalize('NFC').codePointAt(0)
  return first === undefined ? '' : String.fromCodePoint(first)
}

/** Unicode's default case mappings, never a locale's: text may grow ("ß" → "SS"). */
const uppercase: OperationBehaviour = ([text]) => (text as string).toUpperCase()
const lowercase: OperationBehaviour = ([text]) => (text as string).toLowerCase()

/** A table of behaviours, frozen and without a prototype, so nothing inherited can be found in it. */
function behaviours(entries: Record<string, OperationBehaviour>): Readonly<Record<string, OperationBehaviour>> {
  const table = Object.create(null) as Record<string, OperationBehaviour>
  for (const [fn, apply] of Object.entries(entries)) table[fn] = apply
  return Object.freeze(table)
}

/** Orbit.Transform v1's operations, exactly the five its specification lists. */
export const TRANSFORM_V1_BEHAVIOUR = behaviours({ trim, join, firstCharacter, uppercase, lowercase })

/** The behaviour an identifier names in a table: only an own entry, never anything inherited. */
export const behaviourIn = (table: Readonly<Record<string, OperationBehaviour>>, fn: unknown): OperationBehaviour | null =>
  typeof fn === 'string' && Object.hasOwn(table, fn) ? table[fn]! : null
