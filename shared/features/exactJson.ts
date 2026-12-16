// Reading JSON exactly: text becomes a Value only when nothing about it would change between what was
// written, what's stored (PostgreSQL jsonb) and what's tested. Shared by a Test case's editor (its JSON
// mode), Orbit's server (a Test case's request body, read from its raw text) and the tests.
//
// Three different answers, never confused:
//   not_json   the text isn't JSON (yet): where it stops being JSON, and why.
//   not_exact  it's JSON, but Orbit would read or keep it differently from what it says, so saving it
//              would quietly change what's tested:
//                - a key twice in one object (JSON readers keep one, silently);
//                - a number a JSON number in Orbit can't hold exactly (more digits than it keeps, too
//                  large or too small), or -0 (kept as 0);
//                - text with a NUL character or half of a character (an unpaired surrogate), which
//                  jsonb can't store.
//   too_large  more than Orbit reads at once: the text's size, or how deeply it nests.
// What's never information, and so never a problem: whitespace, and the order of an object's keys.
//
// Bounded: the text's size is checked before anything is read, and nesting is bounded while reading,
// so deliberately oversized or deep input costs nothing to refuse.

/** Where something is in a Value: object keys and array positions. */
export type JsonPath = readonly (string | number)[]

export interface JsonProblem {
  readonly message: string
  /** Where in the Value (not_exact), or null. */
  readonly path: JsonPath | null
  /** Where in the text, for not_json: line and column, from 1. */
  readonly line?: number
  readonly column?: number
}

export type ExactJson =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly kind: 'not_json' | 'not_exact' | 'too_large'; readonly problems: readonly JsonProblem[] }

export interface JsonBounds {
  /** At most this many bytes of UTF-8 text. */
  readonly maxBytes: number
  /** At most this many objects and arrays inside each other. */
  readonly maxDepth: number
}

/** How many not_exact problems are reported at most (the first ones, in reading order). */
const PROBLEMS_SHOWN = 20

export const utf8Bytes = (text: string) => new TextEncoder().encode(text).length

/** A path in words: firstName, address › street, items › 3. */
export const jsonPathWords = (path: JsonPath): string => (path.length ? path.map(String).join(' › ') : 'the Value')

/**
 * A decimal number, canonical: its sign, its significant digits and the power of ten they're scaled
 * by. Two texts are the same number exactly when they're the same here ("1.50" and "15e-1" are).
 */
function canonicalDecimal(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text)
  if (!match) return `?${text}`
  const [, sign, int, frac = '', exp = '0'] = match
  let digits = (int! + frac).replace(/^0+/, '')
  let exponent = Number(exp) - frac.length
  if (!digits) return `${sign}0`
  while (digits.endsWith('0')) {
    digits = digits.slice(0, -1)
    exponent++
  }
  return `${sign}${digits}e${exponent}`
}

/** Why a number Orbit would hold isn't exactly what's written, or null when it is. */
function numberProblem(text: string): string | null {
  const n = Number(text)
  if (!Number.isFinite(n)) return `${text} is larger than a number in Orbit can be.`
  if (Object.is(n, -0)) return '-0 would be kept as 0.'
  if (canonicalDecimal(text) !== canonicalDecimal(String(n))) return `${text} has more precision than a number in Orbit keeps (it would be ${String(n)}).`
  return null
}

/** Why text can't be stored as it is, or null: a NUL character, or half of a character. */
export function textProblem(text: string): string | null {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 0) return 'It contains a NUL character, which can’t be stored.'
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++
        continue
      }
      return 'It contains half of a character (an unpaired surrogate), which can’t be stored.'
    }
    if (c >= 0xdc00 && c <= 0xdfff) return 'It contains half of a character (an unpaired surrogate), which can’t be stored.'
  }
  return null
}

class NotJson extends Error {
  constructor(readonly at: number, message: string) { super(message) }
}
class TooDeep extends Error {}

/** Reads `text` as JSON, exactly (see above). */
export function readJsonExactly(text: string, bounds: JsonBounds): ExactJson {
  if (utf8Bytes(text) > bounds.maxBytes) {
    return { ok: false, kind: 'too_large', problems: [{ message: `It’s larger than ${Math.floor(bounds.maxBytes / 1024)} KiB, the most Orbit keeps for one Value.`, path: null }] }
  }
  let at = 0
  const inexact: JsonProblem[] = []
  const note = (message: string, path: JsonPath) => { if (inexact.length < PROBLEMS_SHOWN) inexact.push({ message, path }) }
  const space = () => { while (at < text.length && ' \t\n\r'.includes(text[at]!)) at++ }
  const fail = (message: string): never => { throw new NotJson(at, message) }

  function string(): string {
    at++ // the opening quote
    let out = ''
    for (;;) {
      if (at >= text.length) fail('This text isn’t closed with a quote.')
      const c = text[at]!
      if (c === '"') { at++; return out }
      if (c === '\\') {
        const e = text[at + 1]
        const simple: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }
        if (e !== undefined && e in simple) { out += simple[e]; at += 2; continue }
        if (e === 'u') {
          const hex = text.slice(at + 2, at + 6)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('A \\u escape needs four hexadecimal digits.')
          out += String.fromCharCode(parseInt(hex, 16))
          at += 6
          continue
        }
        fail('That isn’t an escape JSON has.')
      }
      if (c.charCodeAt(0) < 0x20) fail('Text can’t contain a line break or a control character unescaped.')
      out += c
      at++
    }
  }

  function value(path: JsonPath, depth: number): unknown {
    space()
    const c = text[at]
    if (c === '{' || c === '[') {
      if (depth >= bounds.maxDepth) throw new TooDeep()
      return c === '{' ? object(path, depth + 1) : array(path, depth + 1)
    }
    if (c === '"') {
      const s = string()
      const why = textProblem(s)
      if (why) note(why, path)
      return s
    }
    if (c === '-' || (c !== undefined && c >= '0' && c <= '9')) {
      const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(at))
      if (!match) fail('That isn’t a number JSON can have.')
      at += match![0].length
      const why = numberProblem(match![0])
      if (why) note(why, path)
      return Number(match![0])
    }
    for (const [word, v] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(word, at)) { at += word.length; return v }
    }
    return fail(c === undefined ? 'It ends before its value does.' : 'A value was expected here: text in quotes, a number, true, false, null, an object or an array.')
  }

  function object(path: JsonPath, depth: number): Record<string, unknown> {
    at++
    const out: Record<string, unknown> = {}
    const seen = new Set<string>()
    space()
    if (text[at] === '}') { at++; return out }
    for (;;) {
      space()
      if (text[at] !== '"') fail('A key in quotes was expected here.')
      const key = string()
      const keyWhy = textProblem(key)
      if (keyWhy) note(`A key: ${keyWhy}`, [...path, key])
      if (seen.has(key)) note(`“${key}” is in the same object twice; only one would be kept.`, [...path, key])
      seen.add(key)
      space()
      if (text[at] !== ':') fail('A colon was expected after the key.')
      at++
      setOwn(out, key, value([...path, key], depth))
      space()
      if (text[at] === ',') { at++; continue }
      if (text[at] === '}') { at++; return out }
      fail('A comma or a closing } was expected here.')
    }
  }

  function array(path: JsonPath, depth: number): unknown[] {
    at++
    const out: unknown[] = []
    space()
    if (text[at] === ']') { at++; return out }
    for (;;) {
      out.push(value([...path, out.length], depth))
      space()
      if (text[at] === ',') { at++; continue }
      if (text[at] === ']') { at++; return out }
      fail('A comma or a closing ] was expected here.')
    }
  }

  try {
    space()
    if (at >= text.length) return { ok: false, kind: 'not_json', problems: [{ message: 'There’s nothing here yet.', path: null, line: 1, column: 1 }] }
    const read = value([], 0)
    space()
    if (at < text.length) fail('There’s more after the value; JSON has one value.')
    if (inexact.length) return { ok: false, kind: 'not_exact', problems: inexact }
    return { ok: true, value: read }
  } catch (e) {
    if (e instanceof TooDeep) return { ok: false, kind: 'too_large', problems: [{ message: `It nests more than ${bounds.maxDepth} levels deep, more than Orbit reads.`, path: null }] }
    if (!(e instanceof NotJson)) throw e
    const before = text.slice(0, e.at)
    const line = before.split('\n').length
    const column = e.at - before.lastIndexOf('\n')
    return { ok: false, kind: 'not_json', problems: [{ message: e.message, path: null, line, column }] }
  }
}

/**
 * Whether a Value made in Orbit (not read from text: edited as fields, or copied from a sample) can be
 * kept exactly as it is: the same checks as reading text exactly, for what a value can hold. Problems,
 * or none.
 */
export function exactnessProblems(value: unknown, bounds: JsonBounds): { kind: 'not_exact' | 'too_large'; problems: JsonProblem[] } | null {
  const problems: JsonProblem[] = []
  let deep = false
  const walk = (v: unknown, path: JsonPath, depth: number) => {
    if (problems.length >= PROBLEMS_SHOWN || v === null) return
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) problems.push({ message: 'That isn’t a number JSON can hold.', path })
      else if (Object.is(v, -0)) problems.push({ message: '-0 would be kept as 0.', path })
    } else if (typeof v === 'string') {
      const why = textProblem(v)
      if (why) problems.push({ message: why, path })
    } else if (v !== null && typeof v === 'object') {
      if (depth >= bounds.maxDepth) { deep = true; return }
      if (Array.isArray(v)) v.forEach((item, i) => walk(item, [...path, i], depth + 1))
      else for (const [k, item] of Object.entries(v)) {
        const why = textProblem(k)
        if (why) problems.push({ message: `A key: ${why}`, path: [...path, k] })
        walk(item, [...path, k], depth + 1)
      }
    } else if (typeof v !== 'boolean') {
      problems.push({ message: 'That isn’t something JSON can hold.', path })
    }
  }
  walk(value, [], 0)
  if (deep) return { kind: 'too_large', problems: [{ message: `It nests more than ${bounds.maxDepth} levels deep, more than Orbit reads.`, path: null }] }
  if (problems.length) return { kind: 'not_exact', problems }
  if (utf8Bytes(JSON.stringify(value)) > bounds.maxBytes) return { kind: 'too_large', problems: [{ message: `It’s larger than ${Math.floor(bounds.maxBytes / 1024)} KiB, the most Orbit keeps for one Value.`, path: null }] }
  return null
}

/** One canonical text for a Value: keys in order at every level, so two Values are the same exactly when their texts are. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

/** A Value as JSON text for a person: two-space indents, in the order given (see orderedJson). */
export const prettyJson = (value: unknown): string => JSON.stringify(value, null, 2)

/**
 * Gives `target` its own property `key`: any key, `__proto__` and `constructor` included, is kept as a
 * key like any other (plain assignment would set the object's prototype instead, and lose the key).
 */
export function setOwn(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}
