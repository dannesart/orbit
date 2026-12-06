// What the model builder shares with every level of its tree (PropertyTree.vue): the draft, which
// row is open, which objects are folded, where new properties go, and dragging. One builder owns it
// (ModelBuilder.vue); each level only reads it and asks it to act. Ported from the approved Orbit
// Studio experiment (d166c65, app/dev/definitions/builder.ts), with the workspace's catalogue
// (catalogue.ts) in place of the experiment's.
import type { InjectionKey, Ref } from 'vue'
import type { DefinitionRef, PropertyPath, PropertyType } from '#shared/features/definitions'
import type { Catalogue } from './catalogue'
import type { Draft, DraftField } from './draft'

/** A building block the toolbox offers: a basic type, or a reference to one exact version (with a suggested name). */
export interface Block {
  readonly type: PropertyType
  readonly definition?: DefinitionRef
  readonly name?: string
}

/** Where a drop would land: among `parent`'s properties (null: the top level), before `index`. */
export interface DropPlace {
  readonly parent: number | null
  readonly index: number
}

export interface Builder {
  readonly draft: Ref<Draft>
  readonly idPrefix: string
  readonly catalogue: Ref<Catalogue>
  /** The row whose editor is open (one at a time). */
  readonly open: Ref<number | null>
  /** Local objects folded away (they start unfolded). */
  readonly folded: Ref<ReadonlySet<number>>
  /** References unfolded to show what they contain (they start folded). */
  readonly unfolded: Ref<ReadonlySet<number>>
  /** The object new properties go into (null: the top level). */
  readonly target: Ref<number | null>
  readonly dragging: Ref<'block' | 'row' | null>
  readonly dropAt: Ref<DropPlace | null>
  /** A search through the model by property name: only presentation, never a change. Moving waits while it's on. */
  readonly query: Ref<string>
  readonly searching: Ref<boolean>
  /** Whether a row is shown while searching: its name matches, or something inside it does. */
  matches: (field: DraftField) => boolean
  update: (draft: Draft) => void
  toggle: (key: number) => void
  fold: (key: number) => void
  unfold: (key: number) => void
  setTarget: (key: number | null) => void
  remove: (key: number) => void
  move: (key: number, by: number, refocus?: 'handle' | 'button') => void
  moveInto: (key: number, parent: number | null) => void
  startRow: (event: DragEvent, key: number) => void
  over: (event: DragEvent, parent: number | null) => void
  leave: (event: DragEvent) => void
  drop: (event: DragEvent, parent: number | null) => void
  end: () => void
  handleKey: (event: KeyboardEvent, key: number) => void
  /** How a path reads for people ("contact › email"; the top level: "the top level"). */
  where: (path: PropertyPath) => string
  /** Where a referenced version can be looked at, without leaving the draft (a new tab). */
  versionHref: (ref: DefinitionRef) => string
}

export const BUILDER: InjectionKey<Builder> = Symbol('definition-model-builder')
