// Editing information laid out by an exact Definition version (an Input's sample, or what a run is given)
// apart from its components, so it can be tested without a browser. The model is Orbit's (shared/features/exampleData.ts): authored values kept
// as authored, judged by Orbit's own validation. This only lays the contract out for editing, changes
// one place at a time (never in place), and says how things stand in words.
import {
  type DefinitionRef, type Field, type FieldType, MAX_OBJECT_LEVELS, type PropertyPath, type Resolve, propertyPathWords, sameDefinition,
} from '#shared/features/definitions'
import { type AuthoredObject, type AuthoredValue, type ExampleReadiness } from '#shared/features/exampleData'
import type { WorkflowGraph } from '#shared/features/workflowGraph'
import { resolveFeature } from '#shared/features/featureCatalogue'
import { issueWords, pathKey } from '../definitions/example'

/** One property of the contract, laid out for editing: a value, a local object, or a reference. */
export interface ExampleField {
  readonly name: string
  readonly kind: 'value' | 'object' | 'reference'
  /** A value's type; objects and references hold properties instead. */
  readonly type: FieldType | 'object'
  readonly optional: boolean
  readonly path: PropertyPath
  readonly children: readonly ExampleField[]
  /** A reference's exact version, and whether it resolves here. */
  readonly definition?: DefinitionRef
  readonly unresolved?: boolean
}

/** The contract's properties, at every level, references resolved exactly (never deeper than Orbit allows). */
export function exampleFields(fields: readonly Field[], resolve: Resolve, at: PropertyPath = [], level = 1): ExampleField[] {
  if (level > MAX_OBJECT_LEVELS) return []
  return fields.map((f) => {
    const path = [...at, f.name]
    const optional = f.optional === true
    if (f.type === 'object') return { name: f.name, kind: 'object', type: 'object', optional, path, children: exampleFields(f.fields, resolve, path, level + 1) }
    if (f.type === 'reference') {
      const version = resolve(f.definition)
      const found = !!version && sameDefinition(version, f.definition)
      return {
        name: f.name, kind: 'reference', type: 'object', optional, path, definition: f.definition,
        children: found ? exampleFields(version!.fields, resolve, path, level + 1) : [], ...(found ? {} : { unresolved: true }),
      }
    }
    return { name: f.name, kind: 'value', type: f.type, optional, path, children: [] }
  })
}

const isObject = (v: unknown): v is AuthoredObject => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What's authored at a place, or undefined when it's left out (or something holding it is). */
export function authoredAt(values: AuthoredObject, path: PropertyPath): AuthoredValue | undefined {
  let at: AuthoredValue | undefined = values
  for (const name of path) {
    if (!isObject(at) || !Object.hasOwn(at, name)) return undefined
    at = at[name]
  }
  return at
}

/** The values with one place set (whatever holds it given, as an object, if it wasn't). Never changes what it's given. */
export function setAuthored(values: AuthoredObject, path: PropertyPath, value: AuthoredValue): AuthoredObject {
  const [name, ...rest] = path
  if (name === undefined) return values
  if (!rest.length) return { ...values, [name]: value }
  const inner = isObject(values[name]) ? values[name] as AuthoredObject : {}
  return { ...values, [name]: setAuthored(inner, rest, value) }
}

/** The values with one place left out (and everything inside it). Never changes what it's given. */
export function leaveOut(values: AuthoredObject, path: PropertyPath): AuthoredObject {
  const [name, ...rest] = path
  if (name === undefined || !Object.hasOwn(values, name)) return values
  if (!rest.length) {
    const { [name]: _gone, ...others } = values
    return others
  }
  const inner = values[name]
  if (!isObject(inner)) return values
  return { ...values, [name]: leaveOut(inner, rest) }
}

/** What giving a place starts with: the person's own choice, never an invented value (empty text, no properties). */
export const givenValue = (field: ExampleField, choice?: boolean): AuthoredValue =>
  field.kind !== 'value' ? {} : field.type === 'boolean' ? choice === true : ''

// Required and optional properties are authored differently (the information is the same):
//   - An optional property is included deliberately, with its own switch (yes or no: Left out, Yes,
//     No); once included, its box holds exactly what's typed, empty text included.
//   - A required property is there to fill in, with nothing to switch on: its box is available at
//     once and holds nothing until something is typed. An empty box is not given; empty text is given
//     only deliberately (Give empty text), and Clear leaves out whatever was given. Yes or no starts
//     with neither chosen. A required object or reference shows its own properties at once and is
//     given when something inside it is; emptied again, it's not given again (unless every property
//     in it is optional: then nothing inside is complete, and it's given or cleared deliberately).
// Showing a box never puts anything in the information: only typing, choosing or a deliberate action does.

/** Whether an object's or reference's properties are all optional: then it's complete with nothing in it. */
export const completeWhenEmpty = (field: ExampleField) => field.kind !== 'value' && !field.unresolved && field.children.every((c) => c.optional)

/** What typing this text into a box gives: for a required property, an empty box is not given. */
export const typedValue = (field: ExampleField, text: string): AuthoredValue | undefined => (text === '' && !field.optional ? undefined : text)

/** The property at a place in the contract's layout. */
export function fieldAt(fields: readonly ExampleField[], path: PropertyPath): ExampleField | undefined {
  let list = fields
  let found: ExampleField | undefined
  for (const name of path) {
    found = list.find((f) => f.name === name)
    if (!found) return undefined
    list = found.children
  }
  return found
}

/**
 * The values with one place left out, and with it every required object or reference holding it that
 * that leaves with nothing inside (back to not given, as before anything was typed in it). One whose
 * properties are all optional stays, being complete empty; so does anything an optional property holds.
 */
export function clearPlace(fields: readonly ExampleField[], values: AuthoredObject, path: PropertyPath): AuthoredObject {
  let out = leaveOut(values, path)
  for (let depth = path.length - 1; depth >= 1; depth--) {
    const holder = fieldAt(fields, path.slice(0, depth))
    if (!holder || holder.optional || completeWhenEmpty(holder)) break
    const inside = authoredAt(out, holder.path)
    if (!isObject(inside) || Object.keys(inside).length) break
    out = leaveOut(out, holder.path)
  }
  return out
}

/** How a place stands in the editor: not given, given as empty text or with nothing inside, or given. */
export function presenceAt(values: AuthoredObject, field: ExampleField): 'absent' | 'empty' | 'given' {
  const at = authoredAt(values, field.path)
  if (at === undefined) return 'absent'
  if (at === '' || (isObject(at) && !Object.keys(at).length)) return 'empty'
  return 'given'
}

/** How authored information (a sample, or a Value being given) stands, in words, and how loudly: quiet, a problem, or reassuring. */
export interface StandingWords { label: string; tone: 'quiet' | 'problem' | 'ready' }
export function standingWords(readiness: ExampleReadiness): StandingWords {
  switch (readiness.state) {
    case 'unconfigured': return { label: 'Choose a Definition', tone: 'quiet' }
    case 'unavailable': return { label: 'Its Definition can’t be found here', tone: 'problem' }
    case 'ready': return { label: 'Complete', tone: 'ready' }
    case 'incomplete': {
      if (readiness.mismatched?.length) return { label: 'Doesn’t fit its Definition', tone: 'problem' }
      // What's authored wrong comes first, and is noticeable; what's simply not given yet is quiet.
      const n = readiness.invalid.length
      if (n) return { label: n === 1 ? '1 thing to fix' : `${n} things to fix`, tone: 'problem' }
      return { label: `${readiness.pending.length} still needed`, tone: 'quiet' }
    }
  }
}

/**
 * Orbit's validation problems in plain words: what's authored wrong, by place (pathKey) and in a list;
 * and, apart, what's still to be given, by place in words ("address › street"), never as a mistake.
 */
export function problemsOf(readiness: ExampleReadiness): { byPath: Readonly<Record<string, string>>; list: string[]; needed: string[] } {
  if (readiness.state !== 'incomplete') return { byPath: {}, list: [], needed: [] }
  if (readiness.mismatched?.length) return { byPath: {}, list: readiness.mismatched, needed: [] }
  const byPath: Record<string, string> = {}
  for (const issue of readiness.invalid) byPath[pathKey(issue.path)] ??= issueWords(issue)
  return { byPath, list: readiness.invalid.map(issueWords), needed: readiness.pending.map((issue) => propertyPathWords(issue.path)) }
}

/** A place, in words: "address › street". */
export const placeWords = (path: PropertyPath) => propertyPathWords(path)

/**
 * What a step would receive, by intention, from what connects to it: the exact Definition version the
 * Workflow's Input expects, passed on unchanged through pass-through Features (Console),
 * or what a configured Feature (Transform) builds once it has applied a configuration (applied, from
 * the server: its applied Mapping's output). Nothing here says that anything has run or been received;
 * what a configured Feature makes isn't known until it has applied one.
 */
export type Incoming =
  | { kind: 'none' }
  | { kind: 'known'; definition: DefinitionRef; from: string }
  | { kind: 'unknown'; reason: 'unconfigured_input' | 'nothing_before' }
  /** `from`: the configured Feature's step, whose output isn't known yet. */
  | { kind: 'unknown'; reason: 'configured'; from: string }
export function incomingContract(graph: WorkflowGraph, stepId: string, applied?: (stepId: string) => DefinitionRef | null, seen = new Set<string>()): Incoming {
  const into = graph.connections.find((c) => c.target === stepId)
  if (!into || seen.has(stepId)) return { kind: 'none' }
  seen.add(stepId)
  const from = graph.steps.find((s) => s.id === into.source)
  if (!from) return { kind: 'none' }
  if (from.kind !== 'feature') {
    const expects = from.kind === 'input' ? from.definition : from.example?.definition
    return expects ? { kind: 'known', definition: expects, from: from.id } : { kind: 'unknown', reason: 'unconfigured_input' }
  }
  // Its contract kind decides, never its name: only a pass-through Feature hands on what reaches it, unchanged.
  if (resolveFeature(from.feature)?.version.contract.kind !== 'pass-through') {
    const built = applied?.(from.id)
    return built ? { kind: 'known', definition: built, from: from.id } : { kind: 'unknown', reason: 'configured', from: from.id }
  }
  const before = incomingContract(graph, from.id, applied, seen)
  return before.kind === 'none' ? { kind: 'unknown', reason: 'nothing_before' } : before
}
