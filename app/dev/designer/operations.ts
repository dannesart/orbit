// How the editor presents operations on one value (Mission #39B). Presentation only: what a step's
// Transform version can run is its own function table (MappingFeature['functions']), and nothing
// here adds to it or decides it. This module decides how those operations are named, described and
// summarised, and which of them the parts editor shows as "steps": operations that take one value
// and give a value of the same type, applied one after another (an ordered view of nested calls,
// never a second expression format: see parts.ts).
import type { FieldType } from '#shared/features/definitions'
import { type MappingFeature, TRANSFORM_VERSIONS } from '#shared/features/features'
import { type ArgumentType, type FunctionTable, functionIn } from '#shared/features/mappings'

export interface OperationWords {
  /** Its name in the editor: "First character". */
  readonly name: string
  /** What it does, in a line. */
  readonly description: string
  /** How a summary says it, after the value it applies to: "first character". */
  readonly summary: string
}

/** Words for the operations Orbit has, in the order the editor offers them. */
const WORDS: Readonly<Record<string, OperationWords>> = Object.freeze({
  trim: { name: 'Remove spaces', description: 'Removes spaces from both ends.', summary: 'trimmed' },
  firstCharacter: { name: 'First character', description: 'Keeps only the first character.', summary: 'first character' },
  uppercase: { name: 'Uppercase', description: 'Makes every letter upper case.', summary: 'uppercase' },
  lowercase: { name: 'Lowercase', description: 'Makes every letter lower case.', summary: 'lowercase' },
})
const ORDER = Object.keys(WORDS)

/** An operation's words; one Orbit has no words for yet is named by its identifier, exactly. */
export const operationWords = (fn: string): OperationWords =>
  (Object.hasOwn(WORDS, fn) ? WORDS[fn]! : { name: fn, description: `The ${fn} operation.`, summary: fn })

/** Whether a function, in this table, takes one value of `type` and gives a value of the same type: a step on such a value. */
const isStep = (functions: FunctionTable, fn: string, type: FieldType | ArgumentType) => {
  const spec = functionIn(functions, fn)
  return !!spec && spec.params.length === 1 && spec.params[0] === type && spec.returns === type
}

/**
 * The operations this Transform version offers on a value of `type`, in the editor's order: only
 * those in its own table that take one such value and give one back. None for a type no operation
 * takes (numbers and yes-or-no, today), so the editor offers nothing there.
 */
export function operationsFor(feature: MappingFeature, type: FieldType | ArgumentType | null): string[] {
  if (!type) return []
  const fns = Object.keys(feature.functions).filter((fn) => isStep(feature.functions, fn, type))
  return fns.sort((a, b) => (ORDER.includes(a) ? ORDER.indexOf(a) : ORDER.length) - (ORDER.includes(b) ? ORDER.indexOf(b) : ORDER.length) || a.localeCompare(b))
}

/**
 * Whether the parts editor shows a call of `fn` as a step: it's a text-to-text operation of some
 * Orbit.Transform version. Whether the step's own version has it is that version's check, shown on
 * the step (a v4 operation in a v3 draft stays visible, with v3's refusal), never decided here.
 */
export const isStepFunction = (fn: unknown): fn is string =>
  typeof fn === 'string' && TRANSFORM_VERSIONS.some((v) => isStep(v.functions, fn, 'string'))
