// Example data: the start step's example information, for one exact Definition version. Orbit's model
// of it, shared by the server (which decides what may be kept) and the Designer (which edits it and
// says how it stands). Pure and storage-free.
//
// Example data is not a Record: it has no identity of its own and creates nothing anywhere. It's part
// of a Workflow's draft, configured on its Example data step:
//
//   unconfigured  no Definition chosen yet.
//   configured    `{ definition, values }`: an exact Definition version, pinned (choosing a Definition
//                 may start from its latest version, but what's kept names one exactly, and publishing
//                 a newer version never changes it), and the example information authored for it.
//
// Authored values are kept exactly as authored, never coerced or tidied:
//   - text and number properties: the text as typed (a number is "12", or "12a" while being typed);
//   - yes/no properties: true or false;
//   - local objects and references: an object of their own properties;
//   - a property left out: no key at all. Absent is never empty text, zero or No.
// What the information *is* (a number where a number goes) is derived from the authored values and
// the contract (valueOf), and judged by Orbit's own validation (validate): nothing here is a second
// validator. So a draft may keep incomplete or not-yet-valid information without pretending it fits.
//
// What's always required, even of an unfinished draft: the Definition is the workspace's own and
// resolves exactly; every authored property is one the version has, holding the kind of thing that
// property is authored as; and sizes are bounded. How complete and valid the information is, is its
// readiness: derived, never stored, never trusted from a request.
import {
  type Data, type DefinitionRef, type DefinitionVersion, type Field, type Issue, MAX_OBJECT_LEVELS, type PropertyPath, type Resolve,
  propertyPathWords, sameDefinition, validate,
} from './definitions'
import { setOwn } from './exactJson'
import { numberFromText } from './numberText'

/** What's authored for one property: text as typed, yes or no, or an object's own properties. */
export type AuthoredValue = string | boolean | AuthoredObject
export interface AuthoredObject { [property: string]: AuthoredValue }

/** A configured Example data step: the exact contract, and what's authored for it. */
export interface ExampleConfig {
  definition: DefinitionRef
  values: AuthoredObject
}

/** Text authored for one property, at most. */
export const EXAMPLE_TEXT_MAX = 10_000
/** Authored properties in one example, at most, at every level. */
export const EXAMPLE_PROPERTIES_MAX = 2_000

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * An example's configuration from a request, as written: exactly `{ definition: { id, version },
 * values }`, values being text, yes or no, or objects of the same, never deeper than Orbit's object
 * levels, within the size bounds. Whether it fits its Definition is checked separately, against the
 * workspace's versions (authoredProblems).
 */
export function parseExampleConfig(input: unknown, where: string, what = 'its example'): { config: ExampleConfig } | { problems: string[] } {
  const no = (problem: string) => ({ problems: [`${where}: ${problem}`] })
  if (!isPlainObject(input) || Object.keys(input).sort().join() !== 'definition,values') return no(`${what} needs a Definition and its values.`)
  const d = input.definition
  if (!isPlainObject(d) || Object.keys(d).sort().join() !== 'id,version' || typeof d.id !== 'string' || !UUID.test(d.id)
    || typeof d.version !== 'number' || !Number.isSafeInteger(d.version) || d.version < 1) {
    return no(`${what} must name exactly one version of a Definition.`)
  }
  let count = 0
  const read = (raw: unknown, level: number): AuthoredObject | string => {
    if (!isPlainObject(raw)) return `${what} values must be properties.`
    if (level > MAX_OBJECT_LEVELS) return `${what} values go deeper than ${MAX_OBJECT_LEVELS} levels.`
    const out: AuthoredObject = {}
    for (const [key, value] of Object.entries(raw)) {
      if (++count > EXAMPLE_PROPERTIES_MAX) return `${what} has more than ${EXAMPLE_PROPERTIES_MAX} values.`
      if (!key || [...key].length > 64) return `${what} has a property name Orbit can’t use.`
      if (typeof value === 'string') {
        if ([...value].length > EXAMPLE_TEXT_MAX) return `${what} has text longer than ${EXAMPLE_TEXT_MAX.toLocaleString('en')} characters.`
        setOwn(out, key, value)
      } else if (typeof value === 'boolean') setOwn(out, key, value)
      else if (isPlainObject(value)) {
        const inner = read(value, level + 1)
        if (typeof inner === 'string') return inner
        setOwn(out, key, inner)
      } else return `${what} values are kept as authored: text, yes or no, or properties.`
    }
    return out
  }
  const values = read(input.values, 1)
  if (typeof values === 'string') return no(values)
  return { config: { definition: { id: d.id, version: d.version }, values } }
}

/**
 * Whether what's authored can be kept for this exact contract: every authored property is one the
 * version has (at every level, references resolved exactly), holding what that property is authored
 * as (text for text and numbers, yes or no, or properties). Missing required properties and values
 * that aren't valid yet are fine here: that's readiness, not integrity.
 */
export function authoredProblems(fields: readonly Field[], values: AuthoredObject, resolve: Resolve, at: PropertyPath = [], level = 1): string[] {
  const problems: string[] = []
  for (const [name, value] of Object.entries(values)) {
    const path = [...at, name]
    const field = fields.find((f) => f.name === name)
    if (!field) {
      problems.push(`${propertyPathWords(path)} isn’t one of its Definition’s properties.`)
      continue
    }
    if (field.type === 'string' || field.type === 'number') {
      if (typeof value !== 'string') problems.push(`${propertyPathWords(path)} is authored as text.`)
    } else if (field.type === 'boolean') {
      if (typeof value !== 'boolean') problems.push(`${propertyPathWords(path)} is yes or no.`)
    } else if (!isPlainObject(value)) {
      problems.push(`${propertyPathWords(path)} holds properties of its own.`)
    } else if (level >= MAX_OBJECT_LEVELS) {
      problems.push(`${propertyPathWords(path)} goes deeper than Orbit allows.`)
    } else if (field.type === 'object') {
      problems.push(...authoredProblems(field.fields, value, resolve, path, level + 1))
    } else if (field.type === 'reference') {
      const version = resolve(field.definition)
      if (!version || !sameDefinition(version, field.definition)) problems.push(`${propertyPathWords(path)} refers to a Definition version that can’t be found here.`)
      else problems.push(...authoredProblems(version.fields, value, resolve, path, level + 1))
    }
  }
  return problems
}

/**
 * The information the authored values are, under this contract: text as typed; a number where the
 * text is one in ordinary decimal notation (numberFromText; otherwise the text, so validation says it
 * isn't a number); yes or no; objects of the
 * same. Left out stays absent. Never anything invented.
 */
export function valueOf(fields: readonly Field[], values: AuthoredObject, resolve: Resolve): Data {
  const data: Record<string, Data[string]> = {}
  for (const [name, value] of Object.entries(values)) {
    const field = fields.find((f) => f.name === name)
    if (!field) continue
    const number = typeof value === 'string' && field.type === 'number' ? numberFromText(value) : null
    if (number !== null) setOwn(data, name, number)
    else if (typeof value === 'object') {
      const inner = field.type === 'object' ? field.fields : field.type === 'reference' ? resolve(field.definition)?.fields ?? [] : []
      setOwn(data, name, valueOf(inner, value, resolve))
    } else setOwn(data, name, value)
  }
  return data
}

/** How an Example data step stands: derived from what's kept, every time, never stored or trusted. */
export type ExampleReadiness =
  | { state: 'unconfigured' }
  /** Its Definition version can't be found here: nothing can be judged. */
  | { state: 'unavailable'; definition: DefinitionRef }
  /**
   * Configured, but the information is incomplete or not valid yet: Orbit's own validation says what
   * (issues), told apart as what's still to be given (pending: a required property not given, or a
   * number given with nothing typed) and what's authored but wrong (invalid).
   */
  | { state: 'incomplete'; definition: DefinitionRef; version: DefinitionVersion; issues: Issue[]; pending: Issue[]; invalid: Issue[]; mismatched?: string[] }
  /** Configured, and the information is exactly what its Definition version describes. */
  | { state: 'ready'; definition: DefinitionRef; version: DefinitionVersion; data: Data }

export function exampleReadiness(config: ExampleConfig | undefined, resolve: Resolve): ExampleReadiness {
  if (!config) return { state: 'unconfigured' }
  const version = resolve(config.definition)
  if (!version || !sameDefinition(version, config.definition)) return { state: 'unavailable', definition: config.definition }
  // Authored for something else (never kept by the server; possible only in what's being edited): said as such.
  const mismatched = authoredProblems(version.fields, config.values, resolve)
  if (mismatched.length) return { state: 'incomplete', definition: config.definition, version, issues: [], pending: [], invalid: [], mismatched }
  const data = valueOf(version.fields, config.values, resolve)
  let issues: Issue[]
  try {
    issues = validate(version, data, resolve)
  } catch {
    return { state: 'unavailable', definition: config.definition } // a reference inside doesn't resolve here
  }
  if (!issues.length) return { state: 'ready', definition: config.definition, version, data }
  const pending = issues.filter((issue) => stillToGive(issue, config.values))
  return { state: 'incomplete', definition: config.definition, version, issues, pending, invalid: issues.filter((issue) => !pending.includes(issue)) }
}

/**
 * Whether a validation issue is information still to be given rather than something authored wrong:
 * a required property that isn't given, or a number that's given with nothing typed in it yet.
 */
function stillToGive(issue: Issue, values: AuthoredObject): boolean {
  if (issue.problem === 'missing') return true
  if (issue.problem !== 'wrong_type' || issue.expected !== 'number') return false
  let at: AuthoredValue | undefined = values
  for (const name of issue.path) at = isPlainObject(at) ? (at as AuthoredObject)[name] : undefined
  return typeof at === 'string' && at.trim() === ''
}

/** Whether anything at all is authored (so changing the contract would lose it). */
export const hasAuthored = (config: ExampleConfig | undefined) => !!config && Object.keys(config.values).length > 0
