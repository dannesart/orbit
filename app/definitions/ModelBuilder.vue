<script setup lang="ts">
// Building a Definition's model: the properties themselves, as compact rows, with the toolbox of
// building blocks (PropertyToolbox) beside them. A block is added by clicking it or by dragging it to
// exactly where it should go; a new property is required, and its name field then has focus.
//
// Each property is a compact row (type, name, required or optional) that opens its own small editor,
// one at a time (PropertyTree.vue). Rows move with their handle (drag, or arrow keys), or with Move
// up/down. Dragging is never needed.
//
// Ported from the approved Orbit Studio experiment (d166c65, app/dev/definitions/ModelBuilder.vue)
// for the properties this Library makes: text, number and yes or no, at the top level. The draft is
// the only model (draft.ts): what Orbit accepts is decided by Orbit's own check of the resulting
// contract (draftProblems), never here.
import { type Block, type Builder, BUILDER } from './builder'
import { type Draft, type DraftField, addField, childrenOf, findField, matchesQuery, moveField, removeField } from './draft'
import PropertyToolbox from './PropertyToolbox.vue'
import PropertyTree from './PropertyTree.vue'

const props = defineProps<{ draft: Draft; idPrefix: string }>()
const emit = defineEmits<{ 'update:draft': [Draft] }>()

const ROW_MIME = 'application/x-orbit-property-row'
const BLOCK_MIME = 'application/x-orbit-building-block'

const draft = computed(() => props.draft)
const open = ref<number | null>(null)
/** From how many properties a model is large: it can then be searched. */
const LARGE = 12
const large = computed(() => props.draft.fields.length > LARGE)
const query = ref('')
const searching = computed(() => query.value.trim().length > 0)
const matches = (f: DraftField) => matchesQuery(f, query.value)
const dragging = ref<'block' | 'row' | null>(null)
const dropAt = ref<{ index: number } | null>(null)
const update = (next: Draft) => emit('update:draft', next)
const nameInput = (key: number) => document.getElementById(`${props.idPrefix}-name-${key}`) as HTMLInputElement | null

/** Adds a block at a place (the end by default), opens it and focuses its name. */
function add(block: Block, index?: number) {
  const added = addField(draft.value, block.type, { index })
  const key = added.nextKey - 1
  update(added)
  open.value = key
  nextTick(() => nameInput(key)?.select())
}
function remove(key: number) {
  const at = findField(draft.value, key)
  update(removeField(draft.value, key))
  open.value = null
  // Focus stays in the model: on the row that took its place, or the first block to add.
  nextTick(() => {
    const siblings = childrenOf(draft.value, null)
    const next = siblings[Math.min(at?.index ?? 0, siblings.length - 1)]?.key ?? null
    const row = next !== null ? document.querySelector<HTMLElement>(`[data-row="${next}"] [data-row-toggle]`) : null
    ;(row ?? document.querySelector<HTMLElement>('[data-add-type="string"]'))?.focus()
  })
}
function move(key: number, by: number, refocus: 'handle' | 'button' = 'button') {
  const at = findField(draft.value, key)
  if (!at) return
  const to = at.index + by
  if (to < 0 || to >= draft.value.fields.length) return
  update(moveField(draft.value, key, to))
  nextTick(() => document.querySelector<HTMLElement>(refocus === 'handle' ? `[data-row="${key}"] [data-handle]` : `[data-row="${key}"] [data-move="${by < 0 ? 'up' : 'down'}"]`)?.focus())
}

// --- Dragging: a block from the toolbox, or a row by its handle ---
const dragged = ref<number | null>(null)
function startBlock(event: DragEvent, block: Block) {
  event.dataTransfer?.setData(BLOCK_MIME, JSON.stringify(block))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy'
  dragging.value = 'block'
}
function startRow(event: DragEvent, key: number) {
  if (searching.value) return event.preventDefault()
  event.dataTransfer?.setData(ROW_MIME, String(key))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
  const card = (event.target as HTMLElement).closest('[data-row]')?.querySelector('[data-row-card]')
  if (card && event.dataTransfer) event.dataTransfer.setDragImage(card, 24, 20)
  dragging.value = 'row'
  dragged.value = key
  open.value = null
}
const ours = (event: DragEvent) => !!event.dataTransfer && [BLOCK_MIME, ROW_MIME].some((t) => event.dataTransfer!.types.includes(t))
/** Where a drop would land: before the first row whose middle is below the pointer. */
function indexAt(event: DragEvent) {
  const level = event.currentTarget as HTMLElement
  const rows = [...level.querySelectorAll<HTMLElement>(':scope > ul > li[data-row] > [data-row-card]')]
  const i = rows.findIndex((r) => {
    const box = r.getBoundingClientRect()
    return event.clientY < box.top + Math.min(box.height, 52) / 2
  })
  return i < 0 ? rows.length : i
}
function over(event: DragEvent) {
  // While searching, only some rows are shown: where a drop would land isn't what it looks like.
  if (searching.value || !ours(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = dragging.value === 'row' ? 'move' : 'copy'
  dropAt.value = { index: indexAt(event) }
}
function leave(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) dropAt.value = null
}
function drop(event: DragEvent) {
  if (searching.value || !ours(event)) return
  event.preventDefault()
  const index = indexAt(event)
  const block = event.dataTransfer?.getData(BLOCK_MIME)
  const row = event.dataTransfer?.getData(ROW_MIME)
  if (block) add(JSON.parse(block) as Block, index)
  else if (row) {
    const key = Number(row)
    const from = findField(draft.value, key)
    if (from) update(moveField(draft.value, key, index > from.index ? index - 1 : index))
  }
  end()
}
function end() {
  dragging.value = null
  dropAt.value = null
  dragged.value = null
}
function handleKey(event: KeyboardEvent, key: number) {
  if (searching.value) return
  if (event.key === 'ArrowUp') { event.preventDefault(); move(key, -1, 'handle') }
  if (event.key === 'ArrowDown') { event.preventDefault(); move(key, 1, 'handle') }
}

const builder: Builder = {
  draft, idPrefix: props.idPrefix, open, dragging, dropAt, query, searching, matches, update,
  // Opening a row is to edit it, so its name has focus.
  toggle: (key) => {
    open.value = open.value === key ? null : key
    if (open.value === key) nextTick(() => nameInput(key)?.focus())
  },
  remove, move, startRow, over, leave, drop, end, handleKey,
}
provide(BUILDER, builder)
</script>

<template>
  <div class="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_14rem] lg:gap-6">
    <!-- The toolbox: right of the model on wide screens (in view while it scrolls), a strip above it otherwise -->
    <PropertyToolbox class="min-w-0 self-start lg:sticky lg:top-6 lg:order-last" @add="add($event)" @drag="startBlock" @dragend="end" />

    <!-- The model -->
    <section aria-labelledby="model-heading" class="min-w-0">
      <div class="flex items-baseline gap-2">
        <h2 id="model-heading" class="text-xs font-medium text-slate-500">Properties</h2>
        <span class="text-xs text-slate-400">{{ draft.fields.length }}</span>
      </div>
      <!-- A large model: find a property by name -->
      <label v-if="large" class="relative mt-2 block">
        <span class="sr-only">Find a property</span>
        <input v-model="query" type="search" autocomplete="off" spellcheck="false" placeholder="Find a property" class="w-full rounded-xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 outline-none transition focus:border-accent-500 focus:ring-2 focus:ring-accent-100" data-model-search>
        <svg class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.25" /><path d="m10.25 10.25 3 3" stroke-linecap="round" /></svg>
      </label>
      <p v-if="searching && !draft.fields.some(matches)" class="mt-3 text-sm text-slate-500" aria-live="polite">No property called “{{ query.trim() }}”.</p>
      <PropertyTree class="mt-2" data-model-drop :fields="draft.fields" />
    </section>
  </div>
</template>
