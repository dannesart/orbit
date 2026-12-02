// What the selected place's whole expression makes from the example, for the inspector's footer
// (Mission #39B). Presentation of the existing preview only: the value is previewSource's (the step's
// Transform version's own checks and pure run, on this one value: never invoked, so never evidence),
// and whether the expression is sound is the review's findings at exactly this place. Each outcome is
// kept apart, because they mean different things: empty text is a value; absent is no value (the
// example lacks what it reads, so it's left out); no example says nothing about the expression; and
// an invalid one has no example result at all.
import type { DefinitionVersion, PropertyPath, Scalar } from '#shared/features/definitions'
import { type Piece, fromPiece } from './parts'
import { type DraftReview, type Example, previewSource } from './preview'
import type { Reading } from './reading'

export type PlaceResult =
  /** A value, exactly as made ('' is empty text). */
  | { readonly kind: 'value'; readonly value: Scalar }
  /** No value: the example doesn't have what it reads (by path, in words), so it's left out. */
  | { readonly kind: 'absent'; readonly what: readonly string[] }
  /** There's no example to preview with (why, in words): nothing is said about the expression. */
  | { readonly kind: 'no_example'; readonly why: string }
  /** The expression has a problem, so it makes nothing to show (the first, in words). */
  | { readonly kind: 'invalid'; readonly why: string }
  /** Nothing makes it yet. */
  | { readonly kind: 'not_set' }
  /** It makes an object (shown property by property in the inspector itself). */
  | { readonly kind: 'object' }

const same = (a: PropertyPath | null, b: PropertyPath) => !!a && a.length === b.length && a.every((x, i) => x === b[i])

/** The result of the value at `path` (`piece`: what makes it there, null when nothing does). */
export function placeResult(piece: Piece | null, path: PropertyPath, review: DraftReview, input: DefinitionVersion, example: Example, reading: Reading): PlaceResult {
  if (!piece) return { kind: 'not_set' }
  // The review's own findings at exactly this place: an invalid or incompatible expression has no result.
  const wrong = review.findings.find((f) => same(f.at, path) && (f.category === 'invalid' || f.category === 'incompatible'))
  if (wrong) return { kind: 'invalid', why: wrong.short }
  const made = previewSource(fromPiece(piece), input, example, reading)
  if ('problems' in made) return { kind: 'invalid', why: made.problems[0] ?? '' }
  if ('noExample' in made) return { kind: 'no_example', why: 'problem' in example ? example.problem : '' }
  if ('absent' in made) return { kind: 'absent', what: made.absent }
  if ('object' in made) return { kind: 'object' }
  return { kind: 'value', value: made.value }
}
