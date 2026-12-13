// Editing exactly one place of the output, at any depth, without changing what the Mapping means.
// Ported from the approved experiment (d166c65, app/dev/designer/scope.ts), working on the sources
// themselves rather than on pieces. A nested place isn't a property of its own: it's a place inside
// its top-level property's construction. Its editor is given that place (scopeAt): what makes it, its
// field as the contract has it, and the source objects known to be present around it (each enclosing
// object built only while its source object is present). What it sets goes back through the same
// enclosing constructions (setAt), changing nothing else.
import { type Field, type PropertyPath, type Resolve, sameDefinition } from '#shared/features/definitions'
import type { Expression, MappingProperty } from '#shared/features/mappings'

type Construct = Extract<Expression, { kind: 'construct' }>
const isConstruct = (e: Expression | null): e is Construct =>
  !!e && e.kind === 'construct' && Array.isArray((e as Construct).properties) && typeof (e as Construct).presence === 'object' && (e as Construct).presence !== null

/** A field's own properties: a local object's, or exactly the referenced version's (null when it can't be found). */
export function fieldsOf(field: Field, resolve: Resolve): readonly Field[] | null {
  if (field.type === 'object') return field.fields
  if (field.type === 'reference') {
    const found = resolve(field.definition)
    return found && sameDefinition(found, field.definition) ? found.fields : null
  }
  return null
}

export type Scope =
  | {
    readonly ok: true
    /** What makes the place now (null: nothing yet). */
    readonly source: Expression | null
    /** The place as its contract has it. */
    readonly field: Field
    /** Source objects known to be present here: the conditions of the objects built around it, outermost first. */
    readonly guaranteed: readonly PropertyPath[]
  }
  | {
    readonly ok: false
    /** The enclosing object that has to be built before anything inside it is made, by its full path. */
    readonly at: PropertyPath
    readonly why: 'not_built' | 'copied' | 'not_in_contract'
  }

/** The place at `below` inside a top-level property (made by `top`, as `field`). `below` [] is the property itself. */
export function scopeAt(top: Expression | null, field: Field, below: readonly string[], resolve: Resolve): Scope {
  let source = top
  let here = field
  const guaranteed: PropertyPath[] = []
  const at: string[] = [field.name]
  for (const name of below) {
    if (!isConstruct(source)) return { ok: false, at: [...at], why: source?.kind === 'copy' ? 'copied' : 'not_built' }
    if (source.presence.when === 'present' && Array.isArray(source.presence.source)) guaranteed.push(source.presence.source)
    const next = fieldsOf(here, resolve)?.find((f) => f.name === name)
    if (!next) return { ok: false, at: [...at], why: 'not_in_contract' }
    source = source.properties.find((p) => p.name === name)?.source ?? null
    here = next
    at.push(name)
  }
  return { ok: true, source, field: here, guaranteed }
}

/**
 * The top-level property's source with the place at `below` made by `next` (null: nothing makes it),
 * through the same enclosing constructions, everything else exactly as it was. A new property inside
 * an object goes last.
 */
export function setAt(top: Expression | null, below: readonly string[], next: Expression | null): Expression | null {
  if (!below.length) return next
  if (!isConstruct(top)) return top // nothing inside to set (scopeAt says why)
  const [name, ...rest] = below as [string, ...string[]]
  const at = top.properties.findIndex((p) => p.name === name)
  const before = at < 0 ? null : top.properties[at]!.source
  const child = setAt(before, rest, next)
  if (rest.length && child === before) return top
  const properties: MappingProperty[] = child === null
    ? top.properties.filter((p) => p.name !== name)
    : at < 0 ? [...top.properties, { name, source: child }] : top.properties.map((p, i) => (i === at ? { name, source: child } : p))
  return { ...top, properties }
}

/** The draft's properties with one output place set (null: nothing makes it), at any depth. */
export function setPlace(properties: readonly MappingProperty[], path: PropertyPath, next: Expression | null): MappingProperty[] {
  const [name, ...below] = path
  if (name === undefined) return [...properties]
  const i = properties.findIndex((p) => p.name === name)
  const top = setAt(i < 0 ? null : properties[i]!.source, below, next)
  if (top === null) return i < 0 ? [...properties] : properties.filter((_, j) => j !== i)
  return i < 0 ? [...properties, { name, source: top }] : properties.map((p, j) => (j === i ? { name, source: top } : p))
}
