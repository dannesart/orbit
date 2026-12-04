// What the model builder shares with its rows (PropertyTree.vue): the draft, which row is open, a
// search, and dragging. One builder owns it (ModelBuilder.vue); the rows only read it and ask it to
// act. Ported from the approved Orbit Studio experiment (d166c65, app/dev/definitions/builder.ts),
// for the properties this Library makes: text, number and yes or no, at the top level.
import type { InjectionKey, Ref } from 'vue'
import type { Draft, DraftField } from './draft'

/** A building block the toolbox offers: one of the property types this Library makes. */
export interface Block {
  readonly type: 'string' | 'number' | 'boolean'
}

/** Where a drop would land: before `index` among the properties. */
export interface DropPlace {
  readonly index: number
}

export interface Builder {
  readonly draft: Ref<Draft>
  readonly idPrefix: string
  /** The row whose editor is open (one at a time). */
  readonly open: Ref<number | null>
  readonly dragging: Ref<'block' | 'row' | null>
  readonly dropAt: Ref<DropPlace | null>
  /** A search through the model by property name: only presentation, never a change. Moving waits while it's on. */
  readonly query: Ref<string>
  readonly searching: Ref<boolean>
  /** Whether a row is shown while searching: its name matches. */
  matches: (field: DraftField) => boolean
  update: (draft: Draft) => void
  toggle: (key: number) => void
  remove: (key: number) => void
  move: (key: number, by: number, refocus?: 'handle' | 'button') => void
  startRow: (event: DragEvent, key: number) => void
  over: (event: DragEvent) => void
  leave: (event: DragEvent) => void
  drop: (event: DragEvent) => void
  end: () => void
  handleKey: (event: KeyboardEvent, key: number) => void
}

export const BUILDER: InjectionKey<Builder> = Symbol('definition-model-builder')
