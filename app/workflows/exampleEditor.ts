// Editing an Example data step's information in the Designer, apart from its components so it can be
// tested without a browser. The model is Orbit's (shared/features/exampleData.ts): authored values kept
// as authored, judged by Orbit's own validation. This only lays the contract out for editing, changes
// one place at a time (never in place), and says how things stand in words.
import {
  type DefinitionRef, type Field, type FieldType, MAX_OBJECT_LEVELS, type PropertyPath, type Resolve, propertyPathWords, sameDefinition,
} from '#shared/features/definitions'
import { type AuthoredObject, type AuthoredValue, type ExampleReadiness } from '#shared/features/exampleData'
import type { WorkflowGraph } from '#shared/features/workflowGraph'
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

/** How an Example data step stands, in words, and how loudly: quiet, a problem, or reassuring. */
export interface StandingWords { label: string; tone: 'quiet' | 'problem' | 'ready' }
export function standingWords(readiness: ExampleReadiness): StandingWords {
  switch (readiness.state) {
    case 'unconfigured': return { label: 'Choose a Definition', tone: 'quiet' }
    case 'unavailable': return { label: 'Its Definition can’t be found here', tone: 'problem' }
    case 'ready': return { label: 'Example ready', tone: 'ready' }
    case 'incomplete': {
      if (readiness.mismatched?.length) return { label: 'Doesn’t fit its Definition', tone: 'problem' }
      const n = readiness.issues.length
      return { label: n === 1 ? '1 thing to fix' : `${n} things to fix`, tone: 'problem' }
    }
  }
}

/** Orbit's validation problems, by place (pathKey) and in a list, in plain words. */
export function problemsOf(readiness: ExampleReadiness): { byPath: Readonly<Record<string, string>>; list: string[] } {
  if (readiness.state !== 'incomplete') return { byPath: {}, list: [] }
  if (readiness.mismatched?.length) return { byPath: {}, list: readiness.mismatched }
  const byPath: Record<string, string> = {}
  for (const issue of readiness.issues) byPath[pathKey(issue.path)] ??= issueWords(issue)
  return { byPath, list: readiness.issues.map(issueWords) }
}

/** A place, in words: "address › street". */
export const placeWords = (path: PropertyPath) => propertyPathWords(path)

/**
 * What a step would receive, by intention, from what connects to it: the exact Definition version an
 * Example data step is configured with, passed on unchanged through Consoles. Nothing here says that
 * anything has run or been received; a Transform's output isn't known until it's configured.
 */
export type Incoming =
  | { kind: 'none' }
  | { kind: 'known'; definition: DefinitionRef; from: string }
  | { kind: 'unknown'; reason: 'unconfigured_example' | 'transform' | 'nothing_before' }
export function incomingContract(graph: WorkflowGraph, stepId: string, seen = new Set<string>()): Incoming {
  const into = graph.connections.find((c) => c.target === stepId)
  if (!into || seen.has(stepId)) return { kind: 'none' }
  seen.add(stepId)
  const from = graph.steps.find((s) => s.id === into.source)
  if (!from) return { kind: 'none' }
  if (from.kind === 'example') return from.example ? { kind: 'known', definition: from.example.definition, from: from.id } : { kind: 'unknown', reason: 'unconfigured_example' }
  if (from.feature.id === 'orbit.transform') return { kind: 'unknown', reason: 'transform' }
  const before = incomingContract(graph, from.id, seen) // a Console hands on what reaches it, unchanged
  return before.kind === 'none' ? { kind: 'unknown', reason: 'nothing_before' } : before
}
