// Running a Mapping's properties on data: the approved experiment's evaluator (d166c65,
// shared/features/mappings.ts: evaluate, evaluatePresent, construct), on Mission 8's Mapping model,
// unchanged in meaning. Server-only: running is the execution boundary's (boundary.ts), never the
// browser's.
//
// Only for a Mapping the running Feature version's own check found sound (checkMapping, with its
// operations), and input already validated against the exact Definition version the Mapping reads:
// the boundary makes sure of both before anything here is called. So nothing here guesses:
//   * Absence is never filled in. A source that reads an absent property has no value, and its output
//     property is left out. No empty text, zero, false or null is ever substituted.
//   * Absent, empty and incomplete stay different: an object is never left out because it ended up
//     empty; only its condition leaves it out.
//   * A copy is the value as it is: nested values, absent optional properties and empty objects.
//   * Calls run only the running version's own operations (operations.ts); nothing is converted.
// Anything that isn't as checked (a property the data doesn't have where one was guaranteed) throws:
// the boundary records that as a failure of the run, by the error's kind only.
import type { Data, PropertyPath, Scalar } from '#shared/features/definitions'
import { kindOf } from '#shared/features/definitions'
import { setOwn } from '#shared/features/exactJson'
import type { Argument, Expression, MappingProperty } from '#shared/features/mappings'
import { type OperationBehaviour, behaviourIn } from './operations'

type Behaviours = Readonly<Record<string, OperationBehaviour>>

/**
 * The value at a path in validated data, or that it isn't there: a property absent at any step means
 * absent. Only a missing property is absence: anything else where an object should be (null included)
 * means the data doesn't fit its contract, so it's refused, never read as absent.
 */
function valueAt(data: Data, path: PropertyPath): { readonly present: true; readonly value: unknown } | { readonly present: false } {
  let here: unknown = data
  for (const name of path) {
    if (kindOf(here) !== 'object') throw new TypeError('A source reads through something that isn’t an object')
    if (!Object.hasOwn(here as object, name)) return { present: false }
    here = (here as Record<string, unknown>)[name]
  }
  return { present: true, value: here }
}

function evaluateArgument(arg: Argument, input: Data, operations: Behaviours): Scalar | Scalar[] {
  switch (arg.kind) {
    case 'literal':
      return arg.value
    case 'property': {
      if (!Object.hasOwn(input, arg.name)) throw new ReferenceError('A source reads a property the data doesn’t have')
      return input[arg.name] as Scalar
    }
    case 'path': {
      const found = valueAt(input, arg.path)
      if (!found.present) throw new ReferenceError('A source reads a property the data doesn’t have')
      return found.value as Scalar
    }
    case 'list':
      return arg.items.map((item) => evaluateArgument(item, input, operations) as Scalar)
    case 'call': {
      // Only the running version's own operations: checked before running, never found anywhere else.
      const apply = behaviourIn(operations, arg.fn)
      if (!apply) throw new ReferenceError('A source calls an operation this Transform version doesn’t have')
      return apply(arg.args.map((a) => evaluateArgument(a, input, operations)))
    }
    case 'construct':
    case 'copy':
      throw new TypeError('A construction or a copy is a property’s whole source, never a value inside one')
  }
}

/** Every input property a source reads, by full path. */
function propertiesRead(arg: Argument): PropertyPath[] {
  switch (arg.kind) {
    case 'literal': return []
    case 'property': return [[arg.name]]
    case 'path': return [arg.path]
    case 'construct': return []
    case 'copy': return []
    case 'list': return arg.items.flatMap(propertiesRead)
    case 'call': return arg.args.flatMap(propertiesRead)
  }
}

type Made = { readonly present: true; readonly value: Scalar | Data } | { readonly present: false }

/** A property's value for `input`, or none when its source reads something the input doesn't have. */
export function evaluatePresent(source: Expression, input: Data, operations: Behaviours): Made {
  if (source.kind === 'construct') return construct(source, input, operations)
  if (source.kind === 'copy') {
    const found = valueAt(input, source.from)
    return found.present ? { present: true, value: found.value as Data } : { present: false }
  }
  if (propertiesRead(source).some((path) => !valueAt(input, path).present)) return { present: false }
  return { present: true, value: evaluateArgument(source, input, operations) as Scalar }
}

/** A constructed object: left out when its condition's source object isn't there; otherwise each property made as everywhere. */
function construct(node: Extract<Expression, { kind: 'construct' }>, input: Data, operations: Behaviours): Made {
  if (node.presence.when === 'present' && !valueAt(input, node.presence.source).present) return { present: false }
  return { present: true, value: build(node.properties, input, operations) }
}

/** What a Mapping's properties make from `input`: each built on its own, left out when it has no value. */
export function build(properties: readonly MappingProperty[], input: Data, operations: Behaviours): Data {
  const value: Record<string, Scalar | Data> = {}
  for (const p of properties) {
    const made = evaluatePresent(p.source, input, operations)
    if (made.present) setOwn(value, p.name, made.value)
  }
  return value
}
