import { diffArrays } from 'diff'
import type { KnowledgeContent } from './knowledge'
import { createKnowledgeMarkdown } from './knowledgeMarkdown'

/**
 * Comparing two revisions of a Knowledge document (docs/domain/knowledge.md, Comparing revisions): the later
 * one, complete and rendered as readers see it, with what was added, removed and changed since the earlier.
 *
 * Compared as people read it, in pieces: a heading, a paragraph, a list's item, a table, a quote, a piece of
 * code. Pieces that read the same are the same, however they were typed. A changed piece is shown before and
 * after, with the words that differ marked; what its rendering hides (where a link goes, say) is said in words.
 * Neighbouring changed pieces are one change.
 *
 * Bounded work, whatever the documents: each step below has a fixed allowance, counted, never timed, so the
 * same two revisions always get the same answer. Beyond one, less is claimed, never something wrong: words go
 * unmarked, a before and after become a removal and an addition, and at worst there's no piece-by-piece
 * comparison at all, said as such ('rewritten', 'too_much').
 *
 * The server compares saved revisions with it. A suggestion's review compares in the browser, as the text is
 * worked on (knowledgeReview.ts), and also needs to know where in both texts each change is: placeContent.
 */

/** Text in parts: `changed` where it differs from the other revision's. */
export interface ComparedText { text: string; changed: boolean }

/** One side of a change: something removed or added, or one piece before and after. */
export interface ComparedPart {
  kind: 'removed' | 'added' | 'before' | 'after'
  /** Rendered by Orbit's safe renderer (knowledgeMarkdown.ts), changed words in <del> or <ins>. */
  html: string
  /** What changed that the rendering doesn't show, in words (on 'after' only). */
  notes: string[]
}

export type ComparedSegment = { kind: 'same'; html: string } | { kind: 'change'; parts: ComparedPart[] }

export type ComparedContent =
  /** The later revision, complete, with its changes in place. `retyped`: some of it was typed differently but reads the same. */
  | { kind: 'compared'; segments: ComparedSegment[]; retyped: boolean }
  /** Little of the earlier revision is left: change by change would only confuse. */
  | { kind: 'rewritten' }
  /** More differs than Orbit compares in detail. */
  | { kind: 'too_much' }

/** A title or description that changed, before and after. */
export interface ComparedLine { before: ComparedText[]; after: ComparedText[] }

export interface KnowledgeContentComparison {
  title: ComparedLine | null
  description: ComparedLine | null
  content: ComparedContent
}

/** The allowances. A document is at most 100,000 characters (KNOWLEDGE_CONTENT_MAX). */
export const COMPARISON_LIMITS = {
  /** How many pieces may be removed and added in all, before it's 'too_much'. */
  pieces: 1500,
  /** How many words may be removed and added within one piece, before its words go unmarked. */
  words: 400,
  /** The work of marking words, over all pieces (each costs about its words' differences, squared). */
  wordWork: 1_500_000,
  /** The work of finding which removed piece became which added one. */
  pairWork: 2_000_000,
  /** How many links in one piece are looked into, on each side; and how many of their changes are said one by one. */
  links: 500,
  linkNotes: 8,
} as const

const md = createKnowledgeMarkdown()
type Token = ReturnType<typeof md.parse>[number]

// ---- Marking changed words while rendering ----

/** The parts of a token's text that changed, for the tokens that have any. */
type Marks = Map<Token, ComparedText[]>
const escape = md.utils.escapeHtml
const marked = (parts: ComparedText[], tag: string) => parts.map((p) => (p.changed ? `<${tag}>${escape(p.text)}</${tag}>` : escape(p.text))).join('')

for (const rule of ['text', 'code_inline', 'fence', 'code_block', 'image'] as const) {
  const plain = md.renderer.rules[rule]!
  md.renderer.rules[rule] = (tokens, idx, options, env, self) => {
    const token = tokens[idx]!
    const html = plain(tokens, idx, options, env, self)
    const { marks, tag = 'ins' } = (env ?? {}) as { marks?: Marks; tag?: 'ins' | 'del' }
    const parts = marks?.get(token)
    if (!parts) return html
    if (rule === 'image') return `<${tag}>${html}</${tag}>`
    if (rule === 'text') return marked(parts, tag)
    // Code: the same element around it, with its text marked.
    const open = html.slice(0, html.indexOf('>', html.indexOf('<code')) + 1)
    return `${open}${marked(parts, tag)}</code>${rule === 'code_inline' ? '' : '</pre>\n'}`
  }
}

// ---- A document in pieces ----

interface Piece {
  /** The line it starts on. Its lines go on until the next piece starts, so every line belongs to one. */
  line: number
  tokens: Token[]
  /** What it reads as: two pieces with the same key are the same. */
  key: string
  /** As typed, without a list item's marker: to notice what's typed differently but reads the same. */
  source: string
  words: Word[]
  /** How many of each word, for telling how alike two pieces are. */
  counts: Map<string, number>
  /** The list it's an item of: which one (within its document), and its number there (null: bullets). */
  list: { id: number; number: number | null } | null
  /** The language its code is said to be in, never shown. */
  language: string
}
/** A word, a space or a sign, where it's written. `token`: null between the parts of a piece (a table's cells, say). */
interface Word { text: string; token: Token | null }

// Words with their accents, apostrophes and hyphens; scripts written without spaces, sign by sign.
const WORD = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]\p{M}*|[\p{L}\p{N}\p{M}_]+(?:['’-][\p{L}\p{N}\p{M}_]+)*|\s+|[^\s]/gu
const wordsOf = (text: string): string[] => text.match(WORD) ?? []

function readWords(tokens: Token[]): Word[] {
  const words: Word[] = []
  const add = (text: string, token: Token) => { for (const w of wordsOf(text)) words.push({ text: w, token }) }
  for (const token of tokens) {
    if (token.type === 'fence' || token.type === 'code_block') add(token.content, token)
    if (token.type !== 'inline') continue
    if (words.length) words.push({ text: '\n', token: null })
    for (const leaf of token.children ?? []) {
      if (leaf.type === 'text' || leaf.type === 'code_inline') add(leaf.content, leaf)
      else if (leaf.type === 'image') words.push({ text: `Image: ${leaf.content}`, token: leaf })
      else if (leaf.type === 'softbreak' || leaf.type === 'hardbreak') words.push({ text: ' ', token: null })
    }
  }
  return words
}

/** What rendered HTML reads as: a line wrapped elsewhere, or a list with more air in it, reads the same. Code is exact. */
const readsAs = (html: string) => (html.includes('<pre') ? html : html.replace(/\s+/g, ' ').replace(/ ?(<\/?(?:li|ul|ol)\b[^>]*>) ?(?:<\/?p> ?)*/g, '$1').replace(/(?:<\/?p> ?)+(?=<\/?(?:li|ul|ol)\b)/g, '').trim())

/** The document in pieces, in order: every part of it belongs to exactly one. */
function piecesOf(source: string, read = true): Piece[] {
  const env = {}
  const tokens = md.parse(source, env) // the whole document, so links defined elsewhere in it are known
  const lines = source.split('\n')
  const pieces: Piece[] = []
  const add = (from: number, to: number, list: Piece['list'], start = '') => {
    const own = tokens.slice(from, to)
    const words = read ? readWords(own) : []
    const counts = new Map<string, number>()
    for (const w of words) if (w.token && w.text.trim()) counts.set(w.text, (counts.get(w.text) ?? 0) + 1)
    const lead = own[0]!
    const typed = lines.slice(lead.map?.[0] ?? 0, lead.map?.[1] ?? 0).join('\n').trimEnd()
    pieces.push({
      line: lead.map?.[0] ?? 0, tokens: own, words, counts, list,
      key: `${lead.type === 'list_item_open' ? (list?.number === null ? 'bullet' : 'numbered') : ''}${start}|${readsAs(md.renderer.render(own, md.options, env))}`,
      source: list ? typed.replace(/^\s*(?:[-+*]|\d+[.)])\s*/, '') : typed,
      language: own.filter((t) => t.type === 'fence').map((t) => t.info.trim()).join(', '),
    })
    // Its own number, whatever stands around it once compared. (Not part of its key: numbers move when others come and go.)
    if (list && list.number !== null) lead.attrSet('value', String(list.number))
  }
  for (let i = 0, listId = 0; i < tokens.length;) {
    let end = i + 1
    if (tokens[i]!.nesting === 1) while (!(tokens[end]!.level === 0 && tokens[end]!.nesting === -1)) end++
    else end = i
    const open = tokens[i]!
    if (open.type === 'bullet_list_open' || open.type === 'ordered_list_open') {
      const first = open.type === 'ordered_list_open' ? Number(open.attrGet('start') ?? 1) : null
      let n = 0
      listId++
      for (let j = i + 1; j < end;) {
        let close = j + 1
        while (!(tokens[close]!.level === 1 && tokens[close]!.nesting === -1)) close++
        // Where numbering starts is only seen in its first item, and only worth telling apart when it isn't 1.
        add(j, close + 1, { id: listId, number: first === null ? null : first + n }, n === 0 && first !== null && first !== 1 ? `from ${first}` : '')
        n++
        j = close + 1
      }
    } else add(i, end + 1, null)
    i = end + 1
  }
  return pieces
}

/** What each piece of a text reads as, in order: two texts with the same keys read the same. */
export const readingOf = (source: string): string[] => piecesOf(source, false).map((p) => p.key)

/** Pieces in a row, rendered; a list's items within their list. */
function renderPieces(pieces: Piece[], tag: 'ins' | 'del' = 'ins', marks?: Marks): string {
  let html = ''
  let open: { id: number; end: string } | null = null
  for (const p of pieces) {
    if (open && open.id !== p.list?.id) { html += open.end; open = null }
    if (p.list && !open) {
      const name: string = p.list.number === null ? 'ul' : 'ol'
      html += `<${name}>\n`
      open = { id: p.list.id, end: `</${name}>\n` }
    }
    html += md.renderer.render(p.tokens, md.options, { marks, tag })
  }
  return html + (open?.end ?? '')
}

// ---- Comparing ----

/** Which of `a` and `b`, in order, are the same (0), only in `a` (-1) or only in `b` (1); null beyond `limit` differences. */
function align(a: readonly string[], b: readonly string[], limit: number): (-1 | 0 | 1)[] | null {
  // What begins and ends the same needs no looking into.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const found = diffArrays(a.slice(start, a.length - end), b.slice(start, b.length - end), { maxEditLength: limit })
  if (!found) return null
  const steps: (-1 | 0 | 1)[] = new Array(start).fill(0)
  for (const f of found) for (let i = 0; i < f.count; i++) steps.push(f.added ? 1 : f.removed ? -1 : 0)
  for (let i = 0; i < end; i++) steps.push(0)
  return steps
}

interface Allowance { wordWork: number; pairWork: number }

/** Which words differ between `a` and `b`, on each side; null when that's more than is worth marking, or than is allowed. */
function changedWords(a: readonly string[], b: readonly string[], allowance: Allowance): { a: boolean[]; b: boolean[] } | null {
  const limit = Math.min(COMPARISON_LIMITS.words, a.length + b.length, Math.floor(Math.sqrt(Math.max(0, allowance.wordWork))))
  const steps = align(a, b, limit)
  allowance.wordWork -= a.length + b.length + (steps ? steps.filter(Boolean).length : limit) ** 2
  if (!steps) return null
  const inA: boolean[] = []
  const inB: boolean[] = []
  // A space between two changed words is changed with them: one mark, not confetti.
  steps.forEach((s, i) => {
    const between = s === 0 && !!steps[i - 1] && !!steps[i + 1] && !a[inA.length]!.trim()
    if (s <= 0) inA.push(s < 0 || between)
    if (s >= 0) inB.push(s > 0 || between)
  })
  return { a: inA, b: inB }
}

function parts(words: readonly string[], changed: readonly boolean[]): ComparedText[] {
  const out: ComparedText[] = []
  const add = (text: string, isChanged: boolean) => {
    const last = out.at(-1)
    if (last && last.changed === isChanged) last.text += text
    else if (text) out.push({ text, changed: isChanged })
  }
  for (let i = 0; i < words.length;) {
    let end = i + 1
    while (end < words.length && changed[end] === changed[i]) end++
    const run = words.slice(i, end).join('')
    const core = run.trim()
    // The mark is on the words, not the space around them; unless space is all that changed.
    if (changed[i] && core) {
      const from = run.indexOf(core)
      add(run.slice(0, from), false)
      add(core, true)
      add(run.slice(from + core.length), false)
    } else add(run, changed[i]!)
    i = end
  }
  return out
}

function markWords(words: readonly Word[], changed: readonly boolean[], marks: Marks) {
  for (let i = 0; i < words.length;) {
    const token = words[i]!.token
    let end = i + 1
    while (end < words.length && words[end]!.token === token) end++
    if (token && changed.slice(i, end).some(Boolean)) marks.set(token, parts(words.slice(i, end).map((w) => w.text), changed.slice(i, end)))
    i = end
  }
}

/** How alike two pieces' words are: 0 (nothing in common) to 1 (the same words). */
function likeness(a: Piece, b: Piece, allowance: Allowance): number {
  const [few, many] = a.counts.size <= b.counts.size ? [a.counts, b.counts] : [b.counts, a.counts]
  allowance.pairWork -= few.size + 1
  let shared = 0
  for (const [word, n] of few) shared += Math.min(n, many.get(word) ?? 0)
  return shared
}
const ALIKE = 0.5
const sizeOf = (p: Piece) => p.words.reduce((n, w) => n + (w.token && w.text.trim() ? 1 : 0), 0)

/** Which removed piece became which added one: the pairs most alike, in order. */
function pairUp(removed: Piece[], added: Piece[], allowance: Allowance): Map<number, number> {
  const pairs = new Map<number, number>()
  const n = removed.length
  const m = added.length
  if (!n || !m || n * m > allowance.pairWork) return pairs
  const sizes = [removed.map(sizeOf), added.map(sizeOf)] as const
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  const like = Array.from({ length: n }, () => new Float64Array(m))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const total = sizes[0][i]! + sizes[1][j]!
      // Alike enough only if their sizes allow it: most pairs are told apart by that alone.
      if (total && allowance.pairWork > 0 && (4 * Math.min(sizes[0][i]!, sizes[1][j]!)) / total >= 2 * ALIKE) {
        const score = (2 * likeness(removed[i]!, added[j]!, allowance)) / total
        if (score >= ALIKE) like[i]![j] = score
      }
      best[i]![j] = Math.max(best[i + 1]![j]!, best[i]![j + 1]!, like[i]![j] ? best[i + 1]![j + 1]! + like[i]![j]! : 0)
    }
  }
  allowance.pairWork -= n * m
  for (let i = 0, j = 0; i < n && j < m;) {
    if (like[i]![j] && best[i]![j] === best[i + 1]![j + 1]! + like[i]![j]!) pairs.set(i++, j++)
    else if (best[i]![j] === best[i + 1]![j]) i++
    else j++
  }
  return pairs
}

// ---- What the rendering hides, in words ----

interface Link { label: string; to: string; image: boolean }
function linksOf(piece: Piece): Link[] {
  const links: Link[] = []
  for (const inline of piece.tokens) {
    let open: Link | null = null
    for (const t of inline.children ?? []) {
      if (t.type === 'link_open') links.push(open = { label: '', to: String(t.attrGet('href') ?? ''), image: false })
      else if (t.type === 'link_close') open = null
      else if (t.type === 'image') links.push({ label: t.content, to: String(t.attrGet('src') ?? ''), image: true })
      else if (open) open.label += t.type === 'softbreak' || t.type === 'hardbreak' ? ' ' : t.content
    }
  }
  return links
}

const said = (l: Link) => (l.image ? `The image “${l.label.trim() || l.to}”` : `The link “${l.label.trim() || l.to}”`)

function linkNotes(before: Piece, after: Piece): string[] {
  const was = linksOf(before)
  const now = linksOf(after)
  if (Math.max(was.length, now.length) > COMPARISON_LIMITS.links) {
    const same = was.length === now.length && was.every((w, i) => w.to === now[i]!.to)
    return same ? [] : ['Some links here now go elsewhere. There are too many to list.']
  }
  const take = (from: Link[], fits: (l: Link) => boolean) => {
    const at = from.findIndex(fits)
    return at < 0 ? null : from.splice(at, 1)[0]!
  }
  // First those that stayed as they were; then the same words leading elsewhere; then the same place under other words.
  const moved = now.filter((n) => !take(was, (w) => w.to === n.to && w.label === n.label && w.image === n.image))
  const notes: string[] = []
  const unmatched = moved.filter((n) => {
    const old = take(was, (w) => w.label === n.label && w.image === n.image)
    if (old) notes.push(`${said(n)} now goes to ${n.to}. Before, it went to ${old.to}.`)
    return !old
  })
  for (const n of unmatched) if (!take(was, (w) => w.to === n.to && w.image === n.image)) notes.push(`${said(n)} is new. It goes to ${n.to}.`)
  for (const w of was) notes.push(`${said(w)} is gone. It went to ${w.to}.`)
  const more = notes.length - COMPARISON_LIMITS.linkNotes
  return more > 1 ? [...notes.slice(0, COMPARISON_LIMITS.linkNotes), `${more} more links here changed too.`] : notes
}

/** Text without what can't be seen in it: invisible characters, kinds of space, and how accents are put together. */
const visible = (text: string) => text.normalize('NFC').replace(/[\p{Cf}\p{Cc}]/gu, (c) => (c === '\n' || c === '\t' ? ' ' : '')).replace(/[\s\p{Zs}]+/gu, ' ').trim()

function notesOf(before: Piece, after: Piece): string[] {
  const notes = linkNotes(before, after)
  const [was, now] = [before, after].map((p) => p.words.map((w) => w.text).join('')) as [string, string]
  if (before.language !== after.language) {
    const name = (l: string) => (l ? `“${l}”` : 'none')
    notes.push(`The language named for this code is now ${name(after.language)}. Before, it was ${name(before.language)}.`)
  }
  if (was !== now && visible(was) === visible(now)) notes.push('Only spacing or characters you can’t see are different here.')
  if (was === now && !notes.length) {
    notes.push(before.list && after.list && before.list.number !== after.list.number ? 'The words are the same. The numbering is different.' : 'The words are the same. Only how they’re formatted is different.')
  }
  return notes
}

// ---- The comparison ----

function compareLine(before: string, after: string, allowance: Allowance): ComparedLine | null {
  if (before === after) return null
  const [a, b] = [wordsOf(before), wordsOf(after)]
  const changed = changedWords(a, b, allowance)
  // Lines with little in common are clearer whole.
  const kept = changed ? changed.a.filter((c, i) => !c && a[i]!.trim()).length : 0
  if (!changed || !kept) return { before: before ? [{ text: before, changed: false }] : [], after: after ? [{ text: after, changed: false }] : [] }
  return { before: parts(a, changed.a), after: parts(b, changed.b) }
}

/** A run of pieces: from one, up to but not including another. */
export type Run = readonly [from: number, to: number]

/** A part of the earlier text to show apart where it reads the same in the later: `id`, and its pieces (none: a place between two). */
export interface Kept { id: number; run: Run }

export type PlacedSegment =
  | { kind: 'same'; html: string; was: Run; now: Run }
  | { kind: 'kept'; id: number; html: string; was: Run; now: Run }
  | { kind: 'change'; parts: ComparedPart[]; was: Run; now: Run }

/** One of the two texts: what its pieces read as, and the line each starts on. */
export interface PlacedText { keys: string[]; lines: number[] }

export type PlacedContent =
  | { kind: 'compared'; segments: PlacedSegment[]; retyped: boolean; before: PlacedText; after: PlacedText }
  | { kind: 'rewritten' }
  | { kind: 'too_much' }

/** Two texts compared as compareKnowledge does, with where in both each segment is, and what's `kept` shown apart. */
export const placeContent = (before: string, after: string, kept: readonly Kept[] = []): PlacedContent =>
  compareContent(before, after, { wordWork: COMPARISON_LIMITS.wordWork, pairWork: COMPARISON_LIMITS.pairWork }, kept)

function compareContent(before: string, after: string, allowance: Allowance, apart: readonly Kept[] = []): PlacedContent {
  const a = piecesOf(before)
  const b = piecesOf(after)
  const steps = align(a.map((p) => p.key), b.map((p) => p.key), COMPARISON_LIMITS.pieces)
  if (!steps) return { kind: 'too_much' }

  const segments: PlacedSegment[] = []
  let retyped = false
  let kept = 0 // characters that stayed, on both sides
  let i = 0
  let j = 0
  for (let s = 0; s < steps.length;) {
    let end = s
    if (steps[s] === 0) {
      while (end < steps.length && steps[end] === 0) end++
      const same = b.slice(j, j + end - s)
      same.forEach((p, k) => {
        if (p.source !== a[i + k]!.source) retyped = true
        kept += p.source.length + a[i + k]!.source.length
      })
      // What's shown apart: only where all of it is in this run. A place between two pieces: only where neither changed.
      const here = apart.filter(({ run: [from, to] }) => from >= i && to <= i + same.length
        && (to > from || ((from > i || s === 0) && (from < i + same.length || end === steps.length)))).sort((x, y) => x.run[0] - y.run[0])
      let done = 0
      const upTo = (n: number) => {
        if (n > done) segments.push({ kind: 'same', html: renderPieces(same.slice(done, n)), was: [i + done, i + n], now: [j + done, j + n] })
        done = Math.max(done, n)
      }
      for (const { id, run: [from, to] } of here) {
        if (from - i < done) continue // it overlaps the one before
        upTo(from - i)
        segments.push({ kind: 'kept', id, html: renderPieces(same.slice(done, to - i)), was: [from, to], now: [j + done, j + to - i] })
        done = to - i
      }
      upTo(same.length)
      i += end - s
      j += end - s
      s = end
      continue
    }
    while (end < steps.length && steps[end] !== 0) end++
    const removed = a.slice(i, i + steps.slice(s, end).filter((x) => x < 0).length)
    const added = b.slice(j, j + end - s - removed.length)
    i += removed.length
    j += added.length
    s = end

    const pairs = pairUp(removed, added, allowance)
    const change: ComparedPart[] = []
    const whole = (kind: 'removed' | 'added', pieces: Piece[]) => { if (pieces.length) change.push({ kind, html: renderPieces(pieces), notes: [] }) }
    let x = 0
    let y = 0
    for (const [p, q] of pairs) {
      whole('removed', removed.slice(x, p))
      whole('added', added.slice(y, q))
      const [was, now] = [removed[p]!, added[q]!]
      const words = changedWords(was.words.map((w) => w.text), now.words.map((w) => w.text), allowance)
      const marks: Marks = new Map()
      if (words) {
        markWords(was.words, words.a, marks)
        markWords(now.words, words.b, marks)
      }
      change.push({ kind: 'before', html: renderPieces([was], 'del', marks), notes: [] }, { kind: 'after', html: renderPieces([now], 'ins', marks), notes: notesOf(was, now) })
      kept += was.source.length + now.source.length
      x = p + 1
      y = q + 1
    }
    whole('removed', removed.slice(x))
    whole('added', added.slice(y))
    segments.push({ kind: 'change', parts: change, was: [i - removed.length, i], now: [j - added.length, j] })
  }
  if (!steps.length) for (const { id } of apart.slice(0, 1)) segments.push({ kind: 'kept', id, html: '', was: [0, 0], now: [0, 0] })

  const all = [...a, ...b].reduce((n, p) => n + p.source.length, 0)
  const differing = steps.filter(Boolean).length
  if (differing >= 24 && kept < all * 0.2) return { kind: 'rewritten' }
  // Typed differently in a way no piece shows (more space between paragraphs, say).
  if (!differing && before.trim() !== after.trim()) retyped = true
  const placed = (pieces: Piece[]): PlacedText => ({ keys: pieces.map((p) => p.key), lines: pieces.map((p) => p.line) })
  return { kind: 'compared', segments, retyped, before: placed(a), after: placed(b) }
}

/** A comparison as it's shown: without its places. */
function shown(content: PlacedContent): ComparedContent {
  if (content.kind !== 'compared') return content
  return {
    kind: 'compared',
    segments: content.segments.map((s) => (s.kind === 'change' ? { kind: 'change', parts: s.parts } : { kind: 'same', html: s.html })),
    retyped: content.retyped,
  }
}

/** A title or description, before and after; null when it's the same. */
export const compareText = (before: string, after: string): ComparedLine | null =>
  compareLine(before, after, { wordWork: COMPARISON_LIMITS.wordWork, pairWork: COMPARISON_LIMITS.pairWork })

/** What changed from `before` to `after`: see above. */
export function compareKnowledge(before: KnowledgeContent, after: KnowledgeContent): KnowledgeContentComparison {
  const allowance: Allowance = { wordWork: COMPARISON_LIMITS.wordWork, pairWork: COMPARISON_LIMITS.pairWork }
  return {
    title: compareLine(before.title, after.title, allowance),
    description: compareLine(before.description, after.description, allowance),
    content: shown(compareContent(before.content, after.content, allowance)),
  }
}
