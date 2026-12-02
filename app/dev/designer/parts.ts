// The parts editor's view of a Mapping (Experiment #3). Only a way of looking at the closed
// expression tree in shared/features/mappings.ts, never a second language: every Piece is made
// from an Expression (toPiece) and turned straight back into one (fromPiece), and the two are
// exact inverses. A tree the parts view can't show exactly becomes an 'advanced' Piece that holds
// the original Expression untouched, for the recursive SourceEditor. Nothing here simplifies,
// normalizes or rewrites a tree: only an explicit edit by the person changes it.
//
// Steps (Mission #39B). Operations applied to one value, one after another, are its `steps`: an
// ordered view of nested one-argument calls, innermost first, so in the order they run.
// uppercase(firstCharacter(trim(firstName))) is the field firstName with steps
// ['trim', 'firstCharacter', 'uppercase']. Never a second expression format: fromPiece wraps the
// steps back into exactly those calls, and repeated steps are just repeated calls. Which calls are
// shown as steps is operations.ts's (text-to-text operations of any Transform version); whether the
// step's own version has one is its check, shown on that step.
import type { PropertyPath } from '#shared/features/definitions'
import type { Expression, MappingProperty, Path, Presence } from '#shared/features/mappings'
import { isStepFunction } from './operations'
import type { ReviewIssue } from './reading'

/**
 * One value, as the parts editor shows it.
 *   field     a property of the incoming value
 *   nested    a value inside one of its local objects or referenced Definitions, by exact path (Transform v3)
 *   text      literal text (a space is text too)
 *   literal   a fixed number, or true or false
 *   combine   values joined in order, with an optional separator between them (join)
 *   construct an output object built property by property, with its presence (Transform v3)
 *   copy      a whole value of exactly the target's Definition version (Transform v3); `from` is null
 *             until what to copy is chosen (draft work the check refuses)
 *   advanced  any other tree, kept exactly as it is
 * `steps`: the operations applied to the value, in the order they run (see above).
 */
export type Piece =
  | { readonly kind: 'field'; readonly name: string; readonly steps: Steps }
  | { readonly kind: 'nested'; readonly path: PropertyPath; readonly steps: Steps }
  | { readonly kind: 'text'; readonly value: string; readonly steps: Steps }
  | { readonly kind: 'literal'; readonly value: number | boolean }
  | { readonly kind: 'combine'; readonly parts: readonly Piece[]; readonly separator: string; readonly steps: Steps }
  | { readonly kind: 'construct'; readonly presence: Presence; readonly properties: readonly DraftProperty[] }
  | { readonly kind: 'copy'; readonly from: PropertyPath | null }
  | { readonly kind: 'advanced'; readonly expression: Expression }

/** Operations applied to a value, by function identifier, in the order they run. */
export type Steps = readonly string[]
/** The Pieces that can have steps. */
export type SteppedPiece = Extract<Piece, { readonly steps: Steps }>
export const hasSteps = (piece: Piece): piece is SteppedPiece => 'steps' in piece

/** A Mapping property while it is being edited: its name and its value as a Piece. */
export interface DraftProperty {
  readonly name: string
  readonly piece: Piece
}

/** Exactly these keys and no others, so nothing in a tree can be dropped on the way through. */
const hasKeys = (value: object, keys: string[]) => {
  const own = Object.keys(value)
  return own.length === keys.length && keys.every((k) => Object.hasOwn(value, k))
}
const advanced = (expression: Expression): Piece => ({ kind: 'advanced', expression })

/** An Expression as a Piece. Anything the parts view can't represent exactly stays as it is. */
export function toPiece(e: Expression): Piece {
  if (e?.kind === 'property' && hasKeys(e, ['kind', 'name']) && typeof e.name === 'string') {
    return { kind: 'field', name: e.name, steps: [] }
  }
  if (e?.kind === 'path' && hasKeys(e, ['kind', 'path']) && Array.isArray(e.path) && e.path.length >= 2 && e.path.every((n) => typeof n === 'string')) {
    return { kind: 'nested', path: e.path, steps: [] }
  }
  if (e?.kind === 'copy' && hasKeys(e, ['kind', 'from']) && Array.isArray(e.from) && e.from.every((n) => typeof n === 'string')) {
    return { kind: 'copy', from: e.from }
  }
  if (e?.kind === 'construct' && hasKeys(e, ['kind', 'presence', 'properties']) && Array.isArray(e.properties)) {
    return { kind: 'construct', presence: e.presence, properties: toDraft(e.properties) }
  }
  if (e?.kind === 'literal' && hasKeys(e, ['kind', 'value']) && typeof e.value === 'string') {
    return { kind: 'text', value: e.value, steps: [] }
  }
  if (e?.kind === 'literal' && hasKeys(e, ['kind', 'value']) && (typeof e.value === 'number' || typeof e.value === 'boolean')) {
    return { kind: 'literal', value: e.value }
  }
  if (e?.kind === 'call' && hasKeys(e, ['kind', 'fn', 'args']) && Array.isArray(e.args)) {
    // One more step on a value: the call runs after everything inside it, so it comes last.
    if (isStepFunction(e.fn) && e.args.length === 1 && (e.args[0] as { kind?: unknown } | null)?.kind !== 'list') {
      const inner = toPiece(e.args[0] as Expression)
      if (hasSteps(inner)) return { ...inner, steps: [...inner.steps, e.fn] }
      return advanced(e)
    }
    if (e.fn === 'join' && e.args.length === 2) {
      const [list, separator] = e.args
      if (
        list!.kind === 'list' && hasKeys(list!, ['kind', 'items']) && Array.isArray(list.items)
        && separator!.kind === 'literal' && hasKeys(separator!, ['kind', 'value']) && typeof separator.value === 'string'
      ) {
        return { kind: 'combine', parts: list.items.map(toPiece), separator: separator.value, steps: [] }
      }
    }
  }
  return advanced(e)
}

/** A Piece as the Expression it stands for. */
export function fromPiece(piece: Piece): Expression {
  let e: Expression
  switch (piece.kind) {
    case 'advanced': return piece.expression
    case 'construct': return { kind: 'construct', presence: piece.presence, properties: fromDraft(piece.properties) }
    // Nothing chosen yet stays visibly unchosen: the check refuses it (malformed_copy), so it's never applied.
    case 'copy': return { kind: 'copy', from: piece.from as PropertyPath }
    case 'literal': return { kind: 'literal', value: piece.value }
    case 'field': e = { kind: 'property', name: piece.name }; break
    case 'nested': e = { kind: 'path', path: [...piece.path] }; break
    case 'text': e = { kind: 'literal', value: piece.value }; break
    case 'combine':
      e = { kind: 'call', fn: 'join', args: [{ kind: 'list', items: piece.parts.map(fromPiece) }, { kind: 'literal', value: piece.separator }] }
      break
  }
  // Each step wraps everything before it: the first step innermost, the last outermost.
  return piece.steps.reduce<Expression>((inner, fn) => ({ kind: 'call', fn, args: [inner] }), e)
}

export const toDraft = (properties: readonly MappingProperty[]): DraftProperty[] =>
  properties.map((p) => ({ name: p.name, piece: toPiece(p.source) }))

export const fromDraft = (draft: readonly DraftProperty[]): MappingProperty[] =>
  draft.map((p) => ({ name: p.name, source: fromPiece(p.piece) }))

/** Whether "Show as parts" can show this tree (the advanced editor's way back). */
export const representable = (e: Expression) => toPiece(e).kind !== 'advanced'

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

/** "Add another part" on a single value: it becomes the first of two parts, joined with nothing between. */
export const combineWith = (first: Piece, second: Piece): Piece => ({ kind: 'combine', parts: [first, second], separator: '', steps: [] })

/** Choosing a different value for a part keeps its steps. */
export function replaceValue(previous: Piece, next: Piece): Piece {
  const steps = hasSteps(previous) ? previous.steps : []
  return hasSteps(next) ? { ...next, steps } : next
}

// --- Where problems belong ---

const startsWith = (path: Path, prefix: Path) => prefix.length <= path.length && prefix.every((s, i) => path[i] === s)

/** Where the value itself is, inside its steps' calls (as checkMapping reports paths): through each step, outermost first. */
const valuePath = (piece: Piece, path: Path): Path => (hasSteps(piece) ? [...path, ...[...piece.steps].reverse().flatMap((fn) => [fn, 0])] : path)

/** The paths (as checkMapping reports them) of a combine's parts. */
export function partPaths(piece: Piece, path: Path): Path[] {
  if (piece.kind !== 'combine') return []
  const base = valuePath(piece, path)
  return piece.parts.map((_, i) => [...base, 'join', 0, i])
}

/** Where each step's call is (as checkMapping reports paths), in the order the steps run. */
export function stepPaths(piece: Piece, path: Path): Path[] {
  if (!hasSteps(piece)) return []
  return piece.steps.map((_, i) => [...path, ...piece.steps.slice(i + 1).reverse().flatMap((fn) => [fn, 0])])
}

const samePath = (a: Path, b: Path) => a.length === b.length && startsWith(a, b)
/** Whether an issue is about the step at `at` calling `fn`: the call itself, its arguments' count, or the type of what it's given. */
function aboutStep(issue: ReviewIssue, at: Path, fn: string): boolean {
  if (!('fn' in issue) || issue.fn !== fn) return false
  if (issue.problem === 'unknown_function') return samePath(issue.path, at)
  if (issue.problem === 'argument_count') return samePath(issue.path, [...at, fn])
  if (issue.problem === 'argument_type') return samePath(issue.path, [...at, fn, 0])
  return false
}

/** Each step's own issues, in the order the steps run. */
export function stepIssues(piece: Piece, path: Path, issues: readonly ReviewIssue[]): ReviewIssue[][] {
  if (!hasSteps(piece)) return []
  const at = stepPaths(piece, path)
  return piece.steps.map((fn, i) => issues.filter((issue) => aboutStep(issue, at[i]!, fn)))
}

/** The issues that are about this Piece itself, not about one of its parts or one of its steps. */
export function ownIssues(piece: Piece, path: Path, issues: readonly ReviewIssue[]): ReviewIssue[] {
  const parts = partPaths(piece, path)
  const steps = new Set(stepIssues(piece, path, issues).flat())
  return issues.filter((i) => startsWith(i.path, path) && !parts.some((p) => startsWith(i.path, p)) && !steps.has(i))
}

/** Values that would add nothing: empty text and empty groups. Not errors, but rarely meant. */
export function emptyBits(piece: Piece, where = 'This value'): string[] {
  if (piece.kind === 'text' && piece.value === '') return [`${where} is empty text, so it adds nothing.`]
  if (piece.kind !== 'combine') return []
  if (piece.parts.length === 0) return [`${where} has no parts yet, so it makes empty text.`]
  return piece.parts.flatMap((p, i) => emptyBits(p, `${where === 'This value' ? 'Part' : `${where}, part`} ${i + 1}`))
}
