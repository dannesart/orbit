// How Mapping Studio presents a Transform version's operations. Presentation only: what a step's
// version can do is its implementation's operation table (shared/features/featureImplementations.ts),
// and nothing here adds to it or decides it. Adapted from the approved experiment (d166c65,
// app/dev/designer/operations.ts) to production's one table per exact Feature version.
//
// Two shapes are shown as more than a call:
//   a step     an operation that takes one text and gives text back, applied to a value: an ordered
//              view of nested one-argument calls (pieces.ts)
//   combining  the operation that joins a list of text with a separator between each two
import type { ArgumentType, OperationTable } from '#shared/features/mappings'
import { operationIn } from '#shared/features/mappings'

export interface OperationWords {
  /** Its name in the editor: "First character". */
  readonly name: string
  /** What it does, in the specification's words. */
  readonly description: string
  /** How a summary says it, after the value it applies to: "first character". */
  readonly summary: string
  /** Its icon (ModifierIcon), when it has one of its own. */
  readonly icon?: 'trim' | 'first' | 'upper' | 'lower'
  /**
   * A small, fixed illustration of what it does: written here, never worked out. Not a preview and not
   * an evaluation (Mission 8 runs nothing): the same words every time, for every value.
   */
  readonly example?: { readonly before: string; readonly after: string }
}

/**
 * Words for Transform v1's operations, in the order the editor offers them. In the editor they're
 * "modifiers", so they're never confused with a Workflow's steps; what they are doesn't change.
 */
const WORDS: Readonly<Record<string, OperationWords>> = Object.freeze({
  trim: { name: 'Remove surrounding spaces', description: 'Removes spaces at the start and the end.', summary: 'spaces removed', icon: 'trim', example: { before: '  Daniel  ', after: 'Daniel' } },
  firstCharacter: { name: 'First character', description: 'Keeps only the first character.', summary: 'first character', icon: 'first', example: { before: 'Daniel', after: 'D' } },
  uppercase: { name: 'Uppercase', description: 'Makes every letter a capital.', summary: 'uppercase', icon: 'upper', example: { before: 'Daniel', after: 'DANIEL' } },
  lowercase: { name: 'Lowercase', description: 'Makes every letter small.', summary: 'lowercase', icon: 'lower', example: { before: 'Daniel', after: 'daniel' } },
})
const ORDER = Object.keys(WORDS)

/** An operation's words; one without words of its own is named by its identifier, exactly. */
export const operationWords = (fn: string): OperationWords =>
  (Object.hasOwn(WORDS, fn) ? WORDS[fn]! : { name: fn, description: `The ${fn} operation.`, summary: fn })

/** The operation that combines texts: a list of text and a separator, giving text. */
export const COMBINE = 'join'

/** Whether `fn`, in this table, takes one value of `type` and gives one of the same type: a step on such a value. */
export function isStep(operations: OperationTable, fn: unknown, type: ArgumentType = 'string'): fn is string {
  const s = operationIn(operations, fn)
  return !!s && s.params.length === 1 && s.params[0] === type && s.returns === type
}

/** Whether this table combines texts the way the editor shows as "Combine, in order". */
export function canCombine(operations: OperationTable): boolean {
  const s = operationIn(operations, COMBINE)
  return !!s && s.params.length === 2 && s.params[0] === 'string[]' && s.params[1] === 'string' && s.returns === 'string'
}

/** The steps this version offers on a value of `type`, in the editor's order. None for a type no operation takes. */
export function stepsFor(operations: OperationTable, type: ArgumentType | 'invalid' | null): string[] {
  if (!type || type === 'invalid') return []
  return Object.keys(operations)
    .filter((fn) => isStep(operations, fn, type))
    .sort((a, b) => (ORDER.includes(a) ? ORDER.indexOf(a) : ORDER.length) - (ORDER.includes(b) ? ORDER.indexOf(b) : ORDER.length) || a.localeCompare(b))
}
