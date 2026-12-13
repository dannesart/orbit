// Plain words for how a property is made, so a row can say it without opening its editor:
// "firstName (spaces removed), a space and lastName". Generated from the source itself, so the words
// can't drift from what's configured. Ported from the approved experiment (d166c65,
// app/dev/designer/summary.ts) without its run states. Fixed values are configuration, never data,
// so quoting them is fine.
import { type PropertyPath, propertyPathWords } from '#shared/features/definitions'
import type { Argument, Expression, OperationTable } from '#shared/features/mappings'
import { COMBINE, canCombine, isStep, operationWords } from './operations'

/** A fixed value's words: whitespace is invisible, so it's named rather than quoted. */
export function literalWords(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'number') return String(value)
  if (typeof value !== 'string') return 'an unusable value'
  if (value === '') return 'empty text'
  if (value === ' ') return 'a space'
  if (!value.trim()) return `${value.length} spaces`
  return `“${value}”`
}

const pathWords = (path: unknown) => (Array.isArray(path) && path.every((n) => typeof n === 'string') ? propertyPathWords(path as PropertyPath) : 'an unreadable path')

/** One source in words, for this Transform version's operations. */
export function describeSource(source: Expression | Argument, operations: OperationTable): string {
  type Call = Extract<Expression, { kind: 'call' }>
  const isStepCall = (e: Expression | Argument): boolean =>
    e.kind === 'call' && Array.isArray(e.args) && e.args.length === 1 && e.args[0]?.kind !== 'list' && isStep(operations, e.fn)
  const atom = (e: Expression | Argument) => e.kind !== 'call' && e.kind !== 'list'
  const part = (item: Expression) => (atom(item) || isStepCall(item) ? describeSource(item, operations) : `(${describeSource(item, operations)})`)
  if (typeof source !== 'object' || source === null) return 'something this editor can’t describe'
  switch (source.kind) {
    case 'property': return typeof source.name === 'string' && source.name ? source.name : 'an unnamed property'
    case 'path': return pathWords(source.path)
    case 'copy': return Array.isArray(source.from) && !source.from.length ? 'the whole input, copied' : `${pathWords(source.from)}, copied whole`
    case 'construct': return source.presence?.when === 'present' ? `built while ${pathWords(source.presence.source)} is present` : 'built'
    case 'literal': return literalWords(source.value)
    case 'list': return Array.isArray(source.items) ? source.items.map(part).join(' + ') : 'a list'
    case 'call': {
      if (!Array.isArray(source.args)) return `${String(source.fn)}(…)`
      // Steps on one value, in the order they run: "firstName (spaces removed, first character)".
      if (isStepCall(source)) {
        const steps: string[] = []
        let value: Expression | Argument = source
        while (isStepCall(value)) { steps.unshift((value as Call).fn); value = (value as Call).args[0] as Expression }
        const words = steps.map((fn) => operationWords(fn).summary).join(', ')
        return atom(value) ? `${describeSource(value, operations)} (${words})` : `(${describeSource(value, operations)}) ${words}`
      }
      const [first, second] = source.args
      if (source.fn === COMBINE && canCombine(operations) && first?.kind === 'list' && Array.isArray(first.items)) {
        const parts = first.items.map(part)
        if (!parts.length) return 'nothing'
        const separator = second?.kind === 'literal' ? second.value : ''
        if (separator === '') return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
        return `${parts.join(', ')}, with ${literalWords(separator)} between`
      }
      return `${String(source.fn)}(…)`
    }
    default: return 'something this editor can’t describe'
  }
}

/** What a value is made of, counted: values read, fixed texts, and steps. */
function compositionOf(source: Expression | Argument, operations: OperationTable) {
  let values = 0, texts = 0, steps = 0, other = false
  const walk = (e: Expression | Argument): void => {
    if (typeof e !== 'object' || e === null) { other = true; return }
    switch (e.kind) {
      case 'property': case 'path': values++; return
      case 'literal': texts++; return
      case 'list': (Array.isArray(e.items) ? e.items : []).forEach(walk); return
      case 'call': {
        if (!Array.isArray(e.args)) { other = true; return }
        if (e.args.length === 1 && isStep(operations, e.fn) && e.args[0]?.kind !== 'list') { steps++; return walk(e.args[0]!) }
        const [first, second] = e.args
        if (e.fn === COMBINE && first?.kind === 'list' && (!second || second.kind === 'literal')) return walk(first)
        other = true
        return
      }
      default: other = true
    }
  }
  walk(source)
  return { values, texts, steps, other }
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * A source in a compact overview (a row): its words while they stay readable, and for a larger
 * composition what it's made of, counted ("2 values · 6 steps"). `detail` is always the full words,
 * for where there's room (a tooltip, a screen reader), so nothing is lost.
 */
export function compactSource(source: Expression | Argument, operations: OperationTable): { words: string; detail: string } {
  const detail = describeSource(source, operations)
  const c = compositionOf(source, operations)
  if (c.other || (c.steps < 3 && c.values + c.texts < 4)) return { words: detail, detail }
  const words = [counted(c.values, 'value', 'values'), ...(c.texts ? [counted(c.texts, 'fixed text', 'fixed texts')] : []), ...(c.steps ? [counted(c.steps, 'modifier', 'modifiers')] : [])].join(' · ')
  return { words, detail }
}
