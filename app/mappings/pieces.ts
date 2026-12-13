// Mapping Studio's way of looking at a source: readable pieces, never a second language. Ported from
// the approved experiment (d166c65, app/dev/designer/parts.ts), with its field and nested pieces made
// one (a value of the input, by its exact path) and steps decided by the step's own Transform version.
//
// Every Piece is made from an Expression (toPiece) and turns straight back into exactly it
// (fromPiece): the two are exact inverses, tested so. A source the pieces can't show exactly becomes
// an 'advanced' Piece holding the original Expression untouched, so nothing is ever simplified,
// normalized or lost: only an explicit edit by the person changes a source.
//
// Steps: operations applied to one value one after another, innermost first, so in the order they
// run. uppercase(firstCharacter(trim(firstName))) is the input value firstName with the steps
// ['trim', 'firstCharacter', 'uppercase']. fromPiece wraps them back into exactly those calls.
import type { PropertyPath } from '#shared/features/definitions'
import type { Expression, ExpressionPath, MappingProperty, OperationTable, Presence } from '#shared/features/mappings'
import { COMBINE, canCombine, isStep } from './operations'

/**
 * One source, as the editor shows it.
 *   input      a value of the input, by its exact path (one name: a top-level property)
 *   text       fixed text (a space is text too)
 *   literal    a fixed number, or yes or no
 *   combine    texts combined in order, with a separator between each two (may be empty)
 *   construct  an output object built property by property, with its presence
 *   copy       a whole value of exactly the output's Definition version, from the input
 *   advanced   any other source, kept exactly as it is
 * `steps`: the operations applied, in the order they run.
 */
export type Piece =
  | { readonly kind: 'input'; readonly path: PropertyPath; readonly steps: Steps }
  | { readonly kind: 'text'; readonly value: string; readonly steps: Steps }
  | { readonly kind: 'literal'; readonly value: number | boolean }
  | { readonly kind: 'combine'; readonly parts: readonly Piece[]; readonly separator: string; readonly steps: Steps }
  | { readonly kind: 'construct'; readonly presence: Presence; readonly properties: readonly MappingProperty[] }
  | { readonly kind: 'copy'; readonly from: PropertyPath }
  | { readonly kind: 'advanced'; readonly expression: Expression }

/** Operations applied to a value, by identifier, in the order they run. */
export type Steps = readonly string[]
export type SteppedPiece = Extract<Piece, { readonly steps: Steps }>
export const hasSteps = (piece: Piece): piece is SteppedPiece => 'steps' in piece

/** Exactly these keys and no others, so nothing in a source can be dropped on the way through. */
const hasKeys = (value: object, keys: readonly string[]) => {
  const own = Object.keys(value)
  return own.length === keys.length && keys.every((k) => Object.hasOwn(value, k))
}
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const names = (v: unknown, min: number): v is PropertyPath => Array.isArray(v) && v.length >= min && v.every((n) => typeof n === 'string')
const advanced = (expression: Expression): Piece => ({ kind: 'advanced', expression })

/** A source as a Piece, with the steps and combining this Transform version has. Anything else stays exactly as it is. */
export function toPiece(e: Expression, operations: OperationTable): Piece {
  if (!isObject(e)) return advanced(e)
  if (e.kind === 'property' && hasKeys(e, ['kind', 'name']) && typeof e.name === 'string') return { kind: 'input', path: [e.name], steps: [] }
  if (e.kind === 'path' && hasKeys(e, ['kind', 'path']) && names(e.path, 2)) return { kind: 'input', path: e.path, steps: [] }
  if (e.kind === 'copy' && hasKeys(e, ['kind', 'from']) && names(e.from, 0)) return { kind: 'copy', from: e.from }
  if (e.kind === 'construct' && hasKeys(e, ['kind', 'presence', 'properties']) && Array.isArray(e.properties) && wellFormedPresence(e.presence)
    && e.properties.every((p) => isObject(p) && hasKeys(p, ['name', 'source']) && typeof p.name === 'string')) {
    return { kind: 'construct', presence: e.presence, properties: e.properties }
  }
  if (e.kind === 'literal' && hasKeys(e, ['kind', 'value'])) {
    if (typeof e.value === 'string') return { kind: 'text', value: e.value, steps: [] }
    if ((typeof e.value === 'number' && Number.isFinite(e.value)) || typeof e.value === 'boolean') return { kind: 'literal', value: e.value }
  }
  if (e.kind === 'call' && hasKeys(e, ['kind', 'fn', 'args']) && Array.isArray(e.args)) {
    // One more step on a value: the call runs after everything inside it, so it comes last.
    const [first, second] = e.args as readonly unknown[]
    if (e.args.length === 1 && isStep(operations, e.fn) && isObject(first) && first.kind !== 'list') {
      const inner = toPiece(first as Expression, operations)
      return hasSteps(inner) ? { ...inner, steps: [...inner.steps, e.fn] } : advanced(e)
    }
    if (e.fn === COMBINE && canCombine(operations) && e.args.length === 2
      && isObject(first) && first.kind === 'list' && hasKeys(first, ['kind', 'items']) && Array.isArray(first.items) && first.items.every(isObject)
      && isObject(second) && second.kind === 'literal' && hasKeys(second, ['kind', 'value']) && typeof second.value === 'string') {
      return { kind: 'combine', parts: (first.items as Expression[]).map((item) => toPiece(item, operations)), separator: second.value, steps: [] }
    }
  }
  return advanced(e)
}

const wellFormedPresence = (p: unknown): p is Presence => isObject(p)
  && ((p.when === 'always' && hasKeys(p, ['when'])) || (p.when === 'present' && hasKeys(p, ['when', 'source']) && names(p.source, 0)))

/** A Piece as exactly the source it stands for. */
export function fromPiece(piece: Piece): Expression {
  let e: Expression
  switch (piece.kind) {
    case 'advanced': return piece.expression
    case 'construct': return { kind: 'construct', presence: piece.presence, properties: piece.properties }
    case 'copy': return { kind: 'copy', from: piece.from }
    case 'literal': return { kind: 'literal', value: piece.value }
    case 'input': e = piece.path.length === 1 ? { kind: 'property', name: piece.path[0]! } : { kind: 'path', path: [...piece.path] }; break
    case 'text': e = { kind: 'literal', value: piece.value }; break
    case 'combine':
      e = { kind: 'call', fn: COMBINE, args: [{ kind: 'list', items: piece.parts.map(fromPiece) }, { kind: 'literal', value: piece.separator }] }
      break
  }
  // Each step wraps everything before it: the first innermost, the last outermost.
  return piece.steps.reduce<Expression>((inner, fn) => ({ kind: 'call', fn, args: [inner] }), e)
}

// --- Edits: each returns a new list or Piece, and changes only what was asked ---

export const insertAt = <T>(list: readonly T[], i: number, item: T): T[] => [...list.slice(0, i), item, ...list.slice(i)]
export const replaceAt = <T>(list: readonly T[], i: number, item: T): T[] => list.map((x, j) => (j === i ? item : x))
export const removeAt = <T>(list: readonly T[], i: number): T[] => list.filter((_, j) => j !== i)
export function move<T>(list: readonly T[], i: number, delta: -1 | 1): T[] {
  const j = i + delta
  if (j < 0 || j >= list.length) return [...list]
  const next = [...list]
  ;[next[i], next[j]] = [next[j]!, next[i]!]
  return next
}

/** "Add another part" on a single value: it becomes the first of two, combined with nothing between. */
export const combineWith = (first: Piece, second: Piece): Piece => ({ kind: 'combine', parts: [first, second], separator: '', steps: [] })

/** Choosing a different value for a place keeps its steps. */
export function replaceValue(previous: Piece | null, next: Piece): Piece {
  const steps = previous && hasSteps(previous) ? previous.steps : []
  return hasSteps(next) ? { ...next, steps } : next
}

/** A value of the input, as a piece. */
export const inputPiece = (path: PropertyPath): Piece => ({ kind: 'input', path, steps: [] })

// --- Where problems belong (locations as checkMapping reports them, within one property's source) ---

const startsWith = (path: ExpressionPath, prefix: ExpressionPath) => prefix.length <= path.length && prefix.every((s, i) => path[i] === s)
const samePath = (a: ExpressionPath, b: ExpressionPath) => a.length === b.length && startsWith(a, b)

/** Where the value itself is, inside its steps' calls: through each step, outermost first. */
const valuePath = (piece: Piece, path: ExpressionPath): ExpressionPath =>
  (hasSteps(piece) ? [...path, ...[...piece.steps].reverse().flatMap((fn) => [fn, 0])] : path)

/** Where a combine's parts are. */
export function partPaths(piece: Piece, path: ExpressionPath): ExpressionPath[] {
  if (piece.kind !== 'combine') return []
  const base = valuePath(piece, path)
  return piece.parts.map((_, i) => [...base, COMBINE, 0, i])
}

/** Where each step's call is, in the order the steps run. */
export function stepPaths(piece: Piece, path: ExpressionPath): ExpressionPath[] {
  if (!hasSteps(piece)) return []
  return piece.steps.map((_, i) => [...path, ...piece.steps.slice(i + 1).reverse().flatMap((fn) => [fn, 0])])
}

/** Something located in a source: its place, and the checks' own code. */
export interface Located { readonly code: string; readonly expression: ExpressionPath }

/** Whether a problem is about the step at `at` calling `fn`: the call itself, its argument count, or what it's given. */
function aboutStep(issue: Located, at: ExpressionPath, fn: string): boolean {
  if (issue.code === 'unknown_function') return samePath(issue.expression, at)
  if (issue.code === 'argument_count') return samePath(issue.expression, [...at, fn])
  if (issue.code === 'argument_type') return samePath(issue.expression, [...at, fn, 0])
  return false
}

/** Each step's own problems, in the order the steps run. */
export function stepIssues<T extends Located>(piece: Piece, path: ExpressionPath, issues: readonly T[]): T[][] {
  if (!hasSteps(piece)) return []
  const at = stepPaths(piece, path)
  return piece.steps.map((fn, i) => issues.filter((issue) => aboutStep(issue, at[i]!, fn)))
}

/** The problems about this Piece itself: not one of its parts', nor one of its steps'. */
export function ownIssues<T extends Located>(piece: Piece, path: ExpressionPath, issues: readonly T[]): T[] {
  const parts = partPaths(piece, path)
  const steps = new Set(stepIssues(piece, path, issues).flat())
  return issues.filter((i) => startsWith(i.expression, path) && !parts.some((p) => startsWith(i.expression, p)) && !steps.has(i))
}
