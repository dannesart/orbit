// The order a Value's properties are shown in: its exact Definition version's own order, at every level
// (a local object by its fields, a referenced Definition by that exact version's fields). Presentation
// only: the Value itself is never changed, filled in or trimmed. A property the contract doesn't have
// (which a validated Value never has) follows, in the Value's own order; without a contract, the
// Value's own order is kept.
import type { Field, Resolve } from '#shared/features/definitions'

export interface OrderedProperty {
  readonly name: string
  readonly value: unknown
  /** The contract of an object value, when it's known: its properties are ordered by it too. */
  readonly fields?: readonly Field[]
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function orderedProperties(data: Record<string, unknown>, fields?: readonly Field[] | null, resolve?: Resolve | null): OrderedProperty[] {
  const present = (name: string) => Object.hasOwn(data, name)
  const inner = (field: Field | undefined): readonly Field[] | undefined => {
    if (!field) return undefined
    if (field.type === 'object') return field.fields
    if (field.type === 'reference') return resolve?.(field.definition)?.fields
    return undefined
  }
  const known = (fields ?? []).filter((f) => present(f.name))
  const rest = Object.keys(data).filter((name) => !known.some((f) => f.name === name))
  return [
    ...known.map((f) => ({ name: f.name, value: data[f.name], ...(isObject(data[f.name]) && inner(f) ? { fields: inner(f) } : {}) })),
    ...rest.map((name) => ({ name, value: data[name] })),
  ]
}
