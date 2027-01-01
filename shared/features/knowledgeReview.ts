// Working on a suggested revision of a Knowledge document, one change at a time (docs/domain/knowledge.md,
// Suggested changes): putting the original back in place of a change, and undoing that.
//
// There is one working text, and it is plain Markdown: nothing here keeps a list of accepted and refused
// changes beside it. Putting a change back replaces its lines with the original's, and what has changed is then
// worked out again from the text itself (placeContent), so what's shown is always what would be saved.
//
// Markdown is read as a whole: lines moved into another place can read differently there (a paragraph joins the
// one above it, code after a list becomes part of its last item, a list starts from another number). So every
// result is read back before it's used, and must read as exactly the pieces it was meant to: the original's
// where the change was, and everything else as it was. When a change can't be separated that way from one beside
// it, they're put back together. When not even that works, nothing is done and the person is told: never a text
// that reads differently from what they were shown.
import { type Kept, type PlacedContent, type PlacedText, type Run, placeContent, readingOf } from './knowledgeComparison'

/** A change that was put back: what was taken out, and where the original stands in its place. */
export interface Restoration {
  id: number
  /** The original's pieces that stand there now (none: something suggested was left out between two). */
  run: Run
  /** The lines taken out, and what they read as. */
  taken: string[]
  reading: string[]
  /** The whole text before and after: undone exactly while nothing else has changed. */
  before: string
  after: string
}

type Compared = Extract<PlacedContent, { kind: 'compared' }>
/** The most changes put back together when they can't be told apart: beyond, it's the person's to edit. */
const TOGETHER = 3

const linesOf = (text: string) => text.split('\n')
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])
const blank = (line: string | undefined) => line === undefined || !line.trim()

/** The lines a run of pieces covers: from where its first starts to where the next one after it does. */
function linesAt(text: PlacedText, count: number, [from, to]: Run): Run {
  const at = (piece: number) => text.lines[piece] ?? count
  return [at(from), at(to)]
}

/** `text` with the lines of `where` replaced, `apart`: with an empty line around them. */
function splice(text: readonly string[], [from, to]: Run, lines: readonly string[], apart: boolean): string {
  const [head, tail] = [text.slice(0, from), text.slice(to)]
  if (!apart) return [...head, ...lines, ...tail].join('\n')
  const middle = [...lines]
  if (middle.length && head.length && !blank(head.at(-1))) middle.unshift('')
  if (tail.length && !blank(tail[0]) && !blank(middle.at(-1) ?? head.at(-1))) middle.push('')
  return [...head, ...middle, ...tail].join('\n')
}

const changesOf = (content: Compared) => content.segments.filter((s) => s.kind === 'change')

/** The changes to put back for the one asked for: it alone; then with one beside it, the nearer first; then with both. */
function windows(content: Compared, n: number): Run[] {
  const changes = changesOf(content)
  const gap = (i: number) => changes[i + 1]!.was[0] - changes[i]!.was[1]
  const beside: Run[] = []
  if (n > 0) beside.push([n - 1, n + 1])
  if (n < changes.length - 1) beside.push([n, n + 2])
  if (beside.length === 2 && gap(n) < gap(n - 1)) beside.reverse()
  return [[n, n + 1], ...beside, ...(TOGETHER > 2 && n > 0 && n < changes.length - 1 ? [[n - 1, n + 2] as const] : [])]
}

/**
 * Puts the original back in place of change `n` (counting the content's changes, in order) in `working`. `together`:
 * how many changes that took. Null when it can't be done without something else reading differently.
 */
export function putBack(base: string, working: string, n: number, id: number): { text: string; restoration: Restoration; together: number } | null {
  const content = placeContent(base, working)
  if (content.kind !== 'compared') return null
  const changes = changesOf(content)
  if (!changes[n]) return null
  const [was, now] = [linesOf(base), linesOf(working)]
  const { before, after } = content

  for (const [first, last] of windows(content, n)) {
    const from = changes[first]!
    const to = changes[last - 1]!
    const [run, out]: [Run, Run] = [[from.was[0], to.was[1]], [from.now[0], to.now[1]]]
    const expected = [...after.keys.slice(0, out[0]), ...before.keys.slice(...run), ...after.keys.slice(out[1])]
    const done = (text: string) => ({
      text,
      together: last - first,
      restoration: { id, run, taken: now.slice(...linesAt(after, now.length, out)), reading: after.keys.slice(...out), before: working, after: text },
    })
    // Nothing else is changed: that's the original, exactly as it was typed.
    if (same(expected, before.keys)) return done(base)
    // On its own; or with a neighbour that didn't change typed as the original has it (a list's numbers, say).
    for (const [above, below] of [[0, 0], [0, 1], [1, 0], [1, 1]] as const) {
      if (run[0] < above || out[0] < above || run[1] + below > before.keys.length || out[1] + below > after.keys.length) continue
      const lines = was.slice(...linesAt(before, was.length, [run[0] - above, run[1] + below]))
      const where = linesAt(after, now.length, [out[0] - above, out[1] + below])
      for (const apart of [false, true]) {
        const text = splice(now, where, lines, apart)
        if (same(readingOf(text), expected)) return done(text)
      }
    }
  }
  return null
}

/** Puts what was suggested back in place of the original, in `working` as it is now. Null when it no longer fits there on its own. */
export function undoPutBack(base: string, working: string, restoration: Restoration): string | null {
  if (working === restoration.after) return restoration.before
  const content = placeContent(base, working, [{ id: restoration.id, run: restoration.run }])
  if (content.kind !== 'compared') return null
  const at = content.segments.find((s) => s.kind === 'kept')
  if (!at) return null
  const now = linesOf(working)
  const { keys } = content.after
  const expected = [...keys.slice(0, at.now[0]), ...restoration.reading, ...keys.slice(at.now[1])]
  for (const apart of [false, true]) {
    const text = splice(now, linesAt(content.after, now.length, at.now), restoration.taken, apart)
    if (same(readingOf(text), expected)) return text
  }
  return null
}

/** What to show apart: the newest of any that cover the same place. */
export function keptOf(restorations: readonly Restoration[]): Kept[] {
  const kept: Kept[] = []
  for (const { id, run } of [...restorations].reverse()) {
    const [from, to] = run
    if (!kept.some(({ run: [f, t] }) => (from < t && f < to) || (from === f && to === t))) kept.push({ id, run })
  }
  return kept
}
