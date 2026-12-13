// What Mapping Studio's editors share while one Mapping is open: its contracts, the step's Transform
// version's operations, the shared assessment's problems, and the one way to change a place. Also
// what a value is being chosen for right now (a pick target), so the supporting panel beside the
// output (SourcePanel) can offer the input's values for exactly that.
import type { ComputedRef, InjectionKey, Ref, ShallowRef } from 'vue'
import type { DefinitionRef, DefinitionVersion, FieldType, PropertyPath, Resolve } from '#shared/features/definitions'
import type { MappingProblem } from '#shared/features/mappingDrafts'
import type { Expression, OperationTable } from '#shared/features/mappings'

/** Something a value is being chosen for: what type it needs, in words what for, and what choosing does. */
export interface PickTarget {
  readonly id: symbol
  /** The type a value must have here (null: any value). */
  readonly need: FieldType | null
  /** What it's for, in words: "displayName", "displayName, part 2". */
  readonly what: string
  readonly pick: (path: PropertyPath) => void
  /** The source objects known to be present there (what may be missing is said from them). */
  readonly guaranteed?: Readonly<Ref<readonly PropertyPath[]>>
}

export interface StudioContext {
  readonly operations: OperationTable
  readonly resolve: Resolve
  readonly label: (ref: DefinitionRef) => string
  readonly input: ComputedRef<DefinitionVersion | null>
  readonly output: ComputedRef<DefinitionVersion | null>
  readonly editable: ComputedRef<boolean>
  /** The shared assessment's problems located in the Mapping's properties. */
  readonly problems: ComputedRef<readonly MappingProblem[]>
  /** Sets one output place (null: nothing makes it). `typing`: part of a burst of typing there (one Undo step). */
  readonly set: (path: PropertyPath, next: Expression | null, typing?: boolean) => void
  /** Selects an output place in the inspector. */
  readonly select: (path: PropertyPath) => void
  /** The step's Feature version in words ("Transform v1"): what can and can't be done is its. */
  readonly feature: string
  /** Brings the supporting panel (what it reads) into view: beside the output, or over it on narrow screens. */
  readonly browse: () => void
  /** What a value is being chosen for now: the last one registered wins. */
  readonly targets: ShallowRef<readonly PickTarget[]>
}

export const STUDIO: InjectionKey<StudioContext> = Symbol('mapping-studio')
/** The source objects known to be present where a value is being chosen (each enclosing construction's condition). */
export const GUARANTEED: InjectionKey<Readonly<Ref<readonly PropertyPath[]>>> = Symbol('guaranteed')

/** Registers a pick target while a component that chooses values is shown; returns how to remove it. */
export function addTarget(targets: ShallowRef<readonly PickTarget[]>, target: PickTarget): () => void {
  targets.value = [...targets.value.filter((t) => t.id !== target.id), target]
  return () => { targets.value = targets.value.filter((t) => t.id !== target.id) }
}

export const typeWords: Record<string, string> = { string: 'text', number: 'number', boolean: 'yes or no', object: 'object', reference: 'Definition' }

/** Why a value may be absent, in one wording: "may be missing: home is optional". '' when it's always there. */
export function absenceWords(optional: readonly PropertyPath[]): string {
  if (!optional.length) return ''
  const names = optional.map((p) => p.join(' › '))
  return `may be missing: ${names.join(', ')} ${names.length === 1 ? 'is' : 'are'} optional`
}
