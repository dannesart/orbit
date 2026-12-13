// Mapping Studio's two contracts as trees: what it reads, and what it builds with how each place is
// made. Adapted from the approved experiment (d166c65, app/dev/designer/studio.ts). Only a way of
// looking at what exists: the input's availability comes from its contract (the optional properties
// along each path), and each output place's state from the shared assessment's located problems.
// Nothing here decides whether anything fits, is complete or may be applied.
import {
  type DefinitionRef, type DefinitionVersion, type Field, type PropertyPath, type PropertyType, type Resolve, MAX_OBJECT_LEVELS, sameDefinition,
} from '#shared/features/definitions'
import type { MappingProblem } from '#shared/features/mappingDrafts'
import type { Argument, Expression, MappingProperty, OperationTable } from '#shared/features/mappings'
import { fieldsOf } from './scope'
import { compactSource } from './summary'

export const pathKey = (path: readonly (string | number)[]) => JSON.stringify(path)
export const samePath = (a: readonly unknown[] | null | undefined, b: readonly unknown[] | null | undefined) =>
  !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i])
/** Whether `path` is `within` or inside it. */
export const isWithin = (path: readonly unknown[], within: readonly unknown[]) => within.length <= path.length && within.every((p, i) => p === path[i])

// --- What it reads ---

export interface InputNode {
  readonly name: string
  readonly path: PropertyPath
  readonly type: PropertyType
  /** A reference's exact version. */
  readonly definition?: DefinitionRef
  readonly optional: boolean
  /** The optional properties along its path (itself or any parent): it may be absent if any is. */
  readonly absence: readonly PropertyPath[]
  /** A reference that doesn't resolve here: said so, never left out. */
  readonly unresolved: boolean
  readonly children: readonly InputNode[]
}

/** The input contract as a tree, references resolved exactly, as deep as Orbit allows. */
export function inputTree(input: DefinitionVersion, resolve: Resolve): InputNode[] {
  const walk = (fields: readonly Field[], at: PropertyPath, absent: readonly PropertyPath[], level: number): InputNode[] => fields.map((f) => {
    const path = [...at, f.name]
    const absence = f.optional === true ? [...absent, path] : absent
    const inside = level < MAX_OBJECT_LEVELS ? fieldsOf(f, resolve) : null
    return {
      name: f.name,
      path,
      type: f.type,
      ...(f.type === 'reference' ? { definition: f.definition } : {}),
      optional: f.optional === true,
      absence,
      unresolved: f.type === 'reference' && !fieldsOf(f, resolve),
      children: inside ? walk(inside, path, absence, level + 1) : [],
    }
  })
  return walk(input.fields, [], [], 1)
}

/** Every input place a source reads: values, copied values and presence conditions. Presentation only. */
export function readsOf(source: Expression | Argument | null | undefined): PropertyPath[] {
  if (typeof source !== 'object' || source === null) return []
  switch (source.kind) {
    case 'property': return typeof source.name === 'string' ? [[source.name]] : []
    case 'path': return Array.isArray(source.path) ? [source.path] : []
    case 'copy': return Array.isArray(source.from) && source.from.length ? [source.from] : []
    case 'construct': return [
      ...(source.presence?.when === 'present' && Array.isArray(source.presence.source) && source.presence.source.length ? [source.presence.source] : []),
      ...(Array.isArray(source.properties) ? source.properties.flatMap((p) => readsOf(p?.source)) : []),
    ]
    case 'list': return Array.isArray(source.items) ? source.items.flatMap(readsOf) : []
    case 'call': return Array.isArray(source.args) ? source.args.flatMap(readsOf) : []
    default: return []
  }
}

/** What to open in the input so these places can be seen: every object that holds one. */
export function revealFor(paths: readonly PropertyPath[]): Set<string> {
  const keys = new Set<string>()
  for (const p of paths) for (let at = 1; at < p.length; at++) keys.add(pathKey(p.slice(0, at)))
  return keys
}

// --- What it builds ---

/**
 * made     something makes it, and nothing is wrong here
 * needed   required, and nothing makes it yet: unfinished work
 * left_out optional, and deliberately not made
 * partly   a built object with something unfinished or wrong inside it, or a choice still to make
 * problem  something here keeps the Mapping from being applied
 */
export type PlaceState = 'made' | 'needed' | 'left_out' | 'partly' | 'problem'

export type How =
  | { readonly kind: 'value'; readonly words: string; readonly detail: string }
  | { readonly kind: 'build'; readonly words: string }
  | { readonly kind: 'copy'; readonly words: string }
  | { readonly kind: 'none' }

export interface OutputNode {
  readonly name: string
  readonly path: PropertyPath
  readonly type: PropertyType
  readonly definition?: DefinitionRef
  readonly optional: boolean
  /** What makes it now (null: nothing). */
  readonly source: Expression | null
  readonly state: PlaceState
  readonly how: How
  /** The problems exactly here (about the place itself or its source), in words. */
  readonly problems: readonly string[]
  /** A built object's own properties, as its contract has them. Copied and plain values have none. */
  readonly children: readonly OutputNode[]
  /** Properties a built object makes that its contract doesn't have. */
  readonly extras: readonly MappingProperty[]
}

const isConstruct = (e: Expression | null): e is Extract<Expression, { kind: 'construct' }> =>
  !!e && e.kind === 'construct' && Array.isArray((e as { properties?: unknown }).properties)

function howOf(source: Expression | null, operations: OperationTable, pathWords: (p: PropertyPath) => string): How {
  if (!source) return { kind: 'none' }
  if (source.kind === 'construct') {
    const p = source.presence
    return { kind: 'build', words: p?.when === 'present' ? (Array.isArray(p.source) && p.source.length ? `Built while ${pathWords(p.source)} is present` : 'Built while… (choose the source object)') : 'Built' }
  }
  if (source.kind === 'copy') return { kind: 'copy', words: Array.isArray(source.from) ? (source.from.length ? `Copied whole from ${pathWords(source.from)}` : 'The whole input, copied') : 'Copied whole' }
  return { kind: 'value', ...compactSource(source, operations) }
}

/**
 * The output contract as a tree, with what the draft makes at each place and how it stands, from the
 * shared assessment's problems at exactly that place (and inside it, for built objects).
 */
export function outputTree(
  output: DefinitionVersion, properties: readonly MappingProperty[], problems: readonly MappingProblem[],
  context: { resolve: Resolve; operations: OperationTable; pathWords: (p: PropertyPath) => string },
): OutputNode[] {
  const located = problems.filter((p) => p.at)
  const node = (field: Field, path: PropertyPath, source: Expression | null, level: number): OutputNode => {
    const here = located.filter((p) => samePath(p.at!.output, path))
    const inside = located.filter((p) => p.at!.output.length > path.length && isWithin(p.at!.output, path))
    const built = isConstruct(source) ? source : null
    const fields = built && level < MAX_OBJECT_LEVELS ? fieldsOf(field, context.resolve) : null
    const state: PlaceState = !source
      ? (field.optional === true ? 'left_out' : 'needed')
      : here.some((p) => p.category !== 'unfinished') ? 'problem'
        : here.length || inside.length ? 'partly' : 'made'
    return {
      name: field.name,
      path,
      type: field.type,
      ...(field.type === 'reference' ? { definition: field.definition } : {}),
      optional: field.optional === true,
      source,
      state,
      how: howOf(source, context.operations, context.pathWords),
      // What isn't made says so by its state: only what's wrong, or a choice to make, is said here.
      problems: here.filter((p) => p.code !== 'missing_output_property').map((p) => p.words),
      children: built && fields ? fields.map((f) => node(f, [...path, f.name], built.properties.find((p) => p.name === f.name)?.source ?? null, level + 1)) : [],
      extras: built && fields ? built.properties.filter((p) => !fields.some((f) => f.name === p.name)) : [],
    }
  }
  return output.fields.map((f) => node(f, [f.name], properties.find((p) => p.name === f.name)?.source ?? null, 1))
}

/** The draft's top-level properties its output doesn't have. */
export const extrasOf = (output: DefinitionVersion, properties: readonly MappingProperty[]) =>
  properties.filter((p) => !output.fields.some((f) => f.name === p.name))

/** The output place at exactly `path`, if the tree has it. */
export function findNode<N extends { name: string; children: readonly N[] }>(nodes: readonly N[], path: PropertyPath): N | null {
  let level = nodes
  let found: N | null = null
  for (const name of path) {
    found = level.find((n) => n.name === name) ?? null
    if (!found) return null
    level = found.children
  }
  return found
}

/** How many required top-level properties are made, of how many. */
export function madeCount(nodes: readonly OutputNode[]) {
  const required = nodes.filter((n) => !n.optional)
  return { made: required.filter((n) => n.state === 'made').length, required: required.length }
}

/**
 * The places still to do, in the order the output has them (depth first): each that needs a value or
 * has a problem of its own. What's left out, or only partly made because of what's inside it, isn't
 * one: the places inside it are.
 */
export function toDo(nodes: readonly OutputNode[]): OutputNode[] {
  return nodes.flatMap((n) => [...(n.state === 'needed' || n.state === 'problem' ? [n] : []), ...toDo(n.children)])
}

/** The next place to do after `at` (in the output's order, coming round to the start), or null when there's none but it. */
export function nextToDo(nodes: readonly OutputNode[], at: PropertyPath | null): OutputNode | null {
  const list = toDo(nodes)
  if (!at) return list[0] ?? null
  const all: OutputNode[] = []
  const walk = (ns: readonly OutputNode[]) => ns.forEach((n) => { all.push(n); walk(n.children) })
  walk(nodes)
  const here = all.findIndex((n) => samePath(n.path, at))
  const after = list.find((n) => all.indexOf(n) > here)
  const next = after ?? list[0] ?? null
  return next && !samePath(next.path, at) ? next : null
}

/** Whether a place's name or path matches a search ("address › street", "address.street"). */
const matches = (path: PropertyPath, q: string) =>
  path.at(-1)!.toLowerCase().includes(q) || path.join(' › ').toLowerCase().includes(q) || path.join('.').toLowerCase().includes(q)

/** The places whose name (or path) contains `query`, with the objects that lead to them. An empty query keeps everything. */
export function findInTree<N extends { path: PropertyPath; children: readonly N[] }>(nodes: readonly N[], query: string): N[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...nodes]
  return nodes.flatMap((n) => {
    if (matches(n.path, q)) return [n]
    const children = findInTree(n.children, q)
    return children.length ? [{ ...n, children }] : []
  })
}

/** Every object on the way to a place (by key): what to open to show it. */
export const ancestorsOf = (path: PropertyPath): string[] => path.slice(0, -1).map((_, i) => pathKey(path.slice(0, i + 1)))

/** Whether a reference in the input is exactly this version. */
export const exactly = (a: DefinitionRef | undefined, b: DefinitionRef | undefined) => !!a && !!b && sameDefinition(a, b)
