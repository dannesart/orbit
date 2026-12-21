// What the Workflow tools (workflow-tools.ts) may send, apart from reading it, so it can be tested without
// a database: every answer within RESPONSE_BYTES as compact JSON, whatever the counts, and no Mapping
// constant's content. Pure: nothing here reads, judges or re-derives anything; it only leaves things out,
// and always says what it left out and how to read the rest.
import { utf8Bytes } from '#shared/features/exactJson'
import type { Expectation } from '#shared/features/testCases'
import { EXPECTED_SHOWN_BYTES, type ExpectationView } from '../utils/testRuns'

/**
 * The most any Workflow tool answers at once, as compact JSON (its structured content; the MCP message
 * also carries the same as text). Lists continue with a cursor or a next position; a Workflow too large
 * for one answer shows its Mappings' properties step by step.
 */
export const RESPONSE_BYTES = 64 * 1024

export const jsonBytes = (value: unknown) => utf8Bytes(JSON.stringify(value))

/**
 * How many of `items`, in order, fit in an answer that is `rest` with the list empty. Each item Orbit
 * lists is bounded far below RESPONSE_BYTES (a recorded result is at most about 17 KiB), so at least one
 * always fits; never fewer than one while there are any, so a cursor always moves on.
 */
export function fitting(items: readonly unknown[], rest: unknown, budget = RESPONSE_BYTES): number {
  let total = jsonBytes(rest)
  let n = 0
  for (const item of items) {
    const more = jsonBytes(item) + (n ? 1 : 0)
    if (total + more > budget) break
    total += more
    n++
  }
  return Math.max(n, items.length ? 1 : 0)
}

/** A constant, as assistants are shown it: that it is one, and its type; never its content. */
export interface HiddenConstant { kind: 'literal'; valueType: 'string' | 'number' | 'boolean' | 'null'; exposed: false }

/**
 * An applied Mapping's properties as assistants are shown them: their structure exactly, every constant
 * (a literal, wherever it is in an expression) replaced by its type, and said to be not exposed.
 */
export function withoutConstants<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => withoutConstants(v)) as T
  if (value && typeof value === 'object') {
    const node = value as Record<string, unknown>
    if (node.kind === 'literal') {
      const v = node.value
      const valueType = v === null ? 'null' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string'
      return { kind: 'literal', valueType, exposed: false } satisfies HiddenConstant as T
    }
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, withoutConstants(v)])) as T
  }
  return value
}

/** An expectation as views show it: an expected refusal's reasons within EXPECTED_SHOWN_BYTES, with how many it has. */
export function shownExpectation(e: Expectation): ExpectationView {
  if (e.kind !== 'refused' || e.reason !== 'invalid_value') return e
  const issues: typeof e.issues[number][] = []
  let bytes = 2
  for (const issue of e.issues) {
    const more = jsonBytes(issue) + (issues.length ? 1 : 0)
    if (bytes + more > EXPECTED_SHOWN_BYTES) break
    issues.push(issue)
    bytes += more
  }
  return { kind: 'refused', reason: 'invalid_value', issues, total: e.issues.length }
}

/** A step as get_workflow answers it; a Transform's applied Mapping carries its properties (or not, in this answer). */
export interface BoundedStep {
  stepId: string
  mapping?: { applied: ({ propertyCount: number; properties: unknown[] | null; propertiesFrom?: number; propertiesNext?: number | null } & Record<string, unknown>) | null } & Record<string, unknown>
  [key: string]: unknown
}
export interface BoundedWorkflow { journey: BoundedStep[]; notConnected: BoundedStep[]; propertiesNotShown: string[]; [key: string]: unknown }

/**
 * A Workflow's answer within the bound. Without `focus`: every applied Mapping's properties while they
 * fit, in journey order; any that don't are left out (properties null) and named in propertiesNotShown,
 * to read with focus. With `focus`: every other step without its properties, and that step's properties
 * from `from`, as many as fit (propertiesNext says where to continue; null when none are left). A single
 * property too large for any answer on its own is shown by name with its source left out.
 */
export function boundWorkflow(full: BoundedWorkflow, focus?: { stepId: string; from: number }, budget = RESPONSE_BYTES): BoundedWorkflow {
  const steps = (w: BoundedWorkflow) => [...w.journey, ...w.notConnected]
  const bare = structuredClone(full)
  for (const s of steps(bare)) if (s.mapping?.applied) s.mapping.applied.properties = null
  bare.propertiesNotShown = []
  if (!focus) {
    if (jsonBytes({ ...full, propertiesNotShown: [] }) <= budget) return { ...full, propertiesNotShown: [] }
    const fullSteps = steps(full)
    const out = bare
    for (const [i, s] of steps(out).entries()) {
      const applied = s.mapping?.applied
      if (!applied) continue
      applied.properties = fullSteps[i]!.mapping!.applied!.properties
      if (jsonBytes(out) > budget) {
        applied.properties = null
        out.propertiesNotShown.push(s.stepId)
      }
    }
    // Naming what was left out costs a little room: if that tipped it over, leave out more, from the end.
    for (const s of steps(out).reverse()) {
      if (jsonBytes(out) <= budget) break
      if (s.mapping?.applied?.properties) {
        s.mapping.applied.properties = null
        out.propertiesNotShown.unshift(s.stepId)
      }
    }
    return out
  }
  const out = bare
  const target = steps(out).find((s) => s.stepId === focus.stepId)
  const source = steps(full).find((s) => s.stepId === focus.stepId)?.mapping?.applied?.properties ?? null
  if (!target?.mapping?.applied || !source) return out
  const applied = target.mapping.applied
  const shown: unknown[] = []
  applied.properties = shown
  applied.propertiesFrom = focus.from
  let i = focus.from
  for (; i < source.length; i++) {
    shown.push(source[i])
    applied.propertiesNext = null // measured at its longest: any position it ends as is shorter
    if (jsonBytes(out) > budget) {
      shown.pop()
      if (!shown.length) {
        // Too large on its own: by name, its source left out, so reading moves on.
        const p = source[i] as { name?: unknown }
        shown.push({ name: p?.name ?? null, source: null, sourceTooLarge: true })
        i++
      }
      break
    }
  }
  applied.propertiesNext = i < source.length ? i : null
  return out
}

/** One recorded step's outcome, as get_execution answers it: its issues may be shown in part. */
export interface BoundedRunStep { outcome: Record<string, unknown>; [key: string]: unknown }

/**
 * An Execution's answer within the bound: as recorded when it fits; otherwise each step's issues are
 * shown in part (the first ones, the same number for every step, with issuesShown and issuesTotal), the
 * fewest needed for it to fit.
 */
export function boundExecution<T extends { run: BoundedRunStep[] }>(full: T, budget = RESPONSE_BYTES): T {
  if (jsonBytes(full) <= budget) return full
  for (const keep of [100, 50, 20, 10, 5, 2, 1, 0]) {
    const out = structuredClone(full)
    for (const s of out.run) {
      const issues = s.outcome.issues
      if (Array.isArray(issues) && issues.length > keep) s.outcome = { ...s.outcome, issues: issues.slice(0, keep), issuesShown: keep, issuesTotal: issues.length }
    }
    if (jsonBytes(out) <= budget) return out
  }
  return full // unreachable: a run has at most 100 steps, each small without its issues
}
