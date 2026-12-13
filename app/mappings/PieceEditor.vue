<!--
  One value in the editor: a value of the input, fixed text, values combined in order, or (for a source
  the pieces can't show exactly) the source kept as it is. What it starts as comes first, then the steps
  applied to it, in order (StepsEditor). Adapted from the approved experiment's PieceEditor (d166c65),
  without example values or expression editing. Every change emits a new Piece; the Studio turns it
  straight back into exactly its source (pieces.ts). Each problem is shown where it is: on a part, on a
  step, or on the value itself.
-->
<script setup lang="ts">
import type { FieldType } from '#shared/features/definitions'
import type { ExpressionPath } from '#shared/features/mappings'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import StepIcon from '~/workflows/StepIcon.vue'
import AdvancedSource from './AdvancedSource.vue'
import { STUDIO } from './context'
import PieceEditor from './PieceEditor.vue'
import { type Located, type Piece, type Steps, fromPiece, hasSteps, insertAt, move, ownIssues, partPaths, removeAt, replaceAt, replaceValue } from './pieces'
import StepsEditor from './StepsEditor.vue'
import { literalWords } from './summary'
import ValuePicker from './ValuePicker.vue'

const props = defineProps<{
  piece: Piece
  /** Where this value is in its property's source. */
  at: ExpressionPath
  issues: readonly (Located & { words: string })[]
  /** For screen readers: "displayName, part 2". */
  label: string
  /** The property's value itself, rather than a part. */
  top?: boolean
  need?: FieldType | null
}>()
const emit = defineEmits<{ update: [piece: Piece, typing?: boolean]; remove: [] }>()
const ctx = inject(STUDIO)!
const update = (piece: Piece, typing = false) => emit('update', piece, typing)
const root = useTemplateRef<HTMLElement>('root')
const focus = (selector: string) => nextTick(() => root.value?.querySelector<HTMLElement>(selector)?.focus())
const own = computed(() => ownIssues(props.piece, props.at, props.issues).map((i) => i.words))

// Changing which value this is (its steps stay).
const changing = ref(false)
function change(next: Piece) {
  changing.value = false
  update(replaceValue(props.piece, next))
  focus('[data-main]')
}
const setSteps = (steps: Steps) => hasSteps(props.piece) && update({ ...props.piece, steps })

// Text: whitespace is invisible in a box, so a space is named until it's edited.
const editingText = ref(false)
const whitespace = computed(() => props.piece.kind === 'text' && props.piece.value !== '' && !props.piece.value.trim() && !editingText.value)
function editText() {
  editingText.value = true
  focus('input[data-main]')
}

// A combination's parts.
const parts = computed(() => (props.piece.kind === 'combine' ? props.piece.parts : []))
const paths = computed(() => partPaths(props.piece, props.at))
const picking = ref<number | null>(null)
const showSeparator = ref(false)
const setParts = (next: Piece[]) => props.piece.kind === 'combine' && update({ ...props.piece, parts: next })
function insert(i: number, part: Piece) {
  picking.value = null
  setParts(insertAt(parts.value, i, part))
  focus(`[data-part="${i}"] [data-main]`)
}
function shift(i: number, delta: -1 | 1) {
  setParts(move(parts.value, i, delta))
  focus(`[data-part="${i + delta}"] [data-part-action="${delta < 0 ? 'up' : 'down'}"]`)
}
function removePart(i: number) {
  setParts(removeAt(parts.value, i))
  focus(parts.value.length > 1 ? `[data-part="${Math.min(i, parts.value.length - 2)}"] [data-part-action="remove"]` : '[data-add-part]')
}
const updatePart = (i: number, part: Piece, typing?: boolean) => props.piece.kind === 'combine' && update({ ...props.piece, parts: replaceAt(parts.value, i, part) }, typing)
const setSeparator = (separator: string) => props.piece.kind === 'combine' && update({ ...props.piece, separator }, true)
const stacked = (part: Piece) => part.kind === 'combine' || part.kind === 'advanced' || part.kind === 'construct' || part.kind === 'copy' || (hasSteps(part) && part.steps.length > 0)
const icon = 'grid size-8 shrink-0 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-30 disabled:hover:bg-transparent'
const spaceWords = (value: string) => (value === ' ' ? 'A space' : `${value.length} spaces`)
</script>

<template>
  <div ref="root" class="min-w-0">
    <!-- A value of the input, by its path -->
    <div v-if="piece.kind === 'input'" class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <button
        type="button"
        data-main
        class="inline-flex max-w-full items-center gap-1 rounded-lg bg-white px-2 py-1 font-mono text-sm font-semibold text-slate-900 ring-1 ring-slate-200 transition hover:bg-slate-50 hover:ring-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:hover:bg-white"
        :disabled="!ctx.editable.value"
        :aria-label="`${label}: ${piece.path.join(' › ')} from the input. Change`"
        :aria-expanded="changing"
        :data-input-value="piece.path.join(' › ')"
        @click="changing = !changing"
      >
        <span class="min-w-0 [overflow-wrap:anywhere]"><template v-for="(name, i) in piece.path" :key="i"><span v-if="i" aria-hidden="true" class="font-normal text-slate-400"> › </span>{{ name }}</template></span>
        <DefinitionsIcon v-if="ctx.editable.value" name="down" class="size-3 shrink-0 text-slate-400" />
      </button>
      <span class="text-xs text-slate-500">from the input</span>
    </div>

    <!-- Fixed text -->
    <div v-else-if="piece.kind === 'text'" class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <button
        v-if="whitespace"
        type="button"
        data-main
        class="inline-flex items-center gap-1.5 rounded-lg bg-accent-50 px-2 py-1 text-sm font-medium text-accent-800 ring-1 ring-accent-200 transition hover:bg-accent-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        :disabled="!ctx.editable.value"
        :aria-label="`${label}: ${spaceWords(piece.value)}. Edit the text`"
        @click="editText"
      >
        <span aria-hidden="true" class="font-mono text-accent-500">{{ '·'.repeat(Math.min(piece.value.length, 5)) }}</span>{{ spaceWords(piece.value) }}
      </button>
      <input
        v-else
        data-main
        :value="piece.value"
        type="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="Type the text"
        :readonly="!ctx.editable.value"
        :aria-label="`${label}: fixed text`"
        class="field-sm w-48 max-w-full font-mono"
        @input="update({ ...piece, value: ($event.target as HTMLInputElement).value }, true)"
        @blur="editingText = false"
      >
      <button v-if="ctx.editable.value" type="button" class="link text-xs" :aria-expanded="changing" @click="changing = !changing">Use something else</button>
      <p v-if="piece.value === ''" class="w-full text-xs text-amber-700">Empty, so it adds nothing yet.</p>
      <p v-else-if="top" class="w-full text-xs text-slate-500">Fixed text: the same every time.</p>
    </div>

    <!-- A fixed number, or yes or no (as a part of text, the problem below says why it can't be) -->
    <div v-else-if="piece.kind === 'literal'" class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span class="text-xs text-slate-500">Fixed value</span>
      <span class="font-mono text-sm text-slate-800">{{ literalWords(piece.value) }}</span>
      <button v-if="ctx.editable.value" type="button" data-main class="link text-xs" :aria-expanded="changing" @click="changing = !changing">Change</button>
    </div>

    <!-- Values combined, in order -->
    <template v-else-if="piece.kind === 'combine'">
      <p class="text-xs font-medium text-slate-500">{{ top ? 'Combine, in order' : 'A combination, in order' }}</p>
      <ol class="mt-2 flex flex-col gap-3" :aria-label="`${label}: parts, in order`">
        <template v-for="(part, i) in parts" :key="i">
          <li v-if="picking === i">
            <ValuePicker need="string" :what="`${label}, part ${i + 1}`" :heading="`Insert before part ${i + 1}`" @pick="insert(i, $event)" @cancel="picking = null" />
          </li>
          <li :data-part="i" class="relative rounded-xl border border-slate-200 bg-white p-2.5">
            <button
              v-if="i > 0 && picking === null && ctx.editable.value"
              type="button"
              class="absolute -top-3.5 left-1/2 z-10 flex h-6 -translate-x-1/2 items-center rounded-full bg-white px-2 text-xs font-medium text-slate-500 ring-1 ring-slate-200 transition hover:bg-accent-50 hover:text-accent-700 hover:ring-accent-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :aria-label="`Insert a part between part ${i} and part ${i + 1}`"
              @click="picking = i"
            >+ Insert</button>
            <div :class="stacked(part) ? 'flex flex-col gap-2' : 'flex items-start gap-2'">
              <div class="flex shrink-0 items-center gap-1.5" :class="stacked(part) ? 'w-full' : 'mt-1'">
                <span class="grid size-6 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600" aria-hidden="true">{{ i + 1 }}</span>
                <template v-if="stacked(part) && ctx.editable.value">
                  <span class="mr-auto" />
                  <button type="button" data-part-action="up" :class="icon" :disabled="i === 0" :aria-label="`Move part ${i + 1} up`" title="Move up" @click="shift(i, -1)"><DefinitionsIcon name="up" class="size-3.5" /></button>
                  <button type="button" data-part-action="down" :class="icon" :disabled="i === parts.length - 1" :aria-label="`Move part ${i + 1} down`" title="Move down" @click="shift(i, 1)"><DefinitionsIcon name="down" class="size-3.5" /></button>
                  <button type="button" data-part-action="remove" :class="icon" :aria-label="`Remove part ${i + 1}`" title="Remove" @click="removePart(i)"><StepIcon name="close" class="size-3.5" /></button>
                </template>
              </div>
              <PieceEditor class="min-w-0 flex-1" :piece="part" :at="paths[i]!" :issues="issues" :label="`${label}, part ${i + 1}`" need="string" @update="(p, typing) => updatePart(i, p, typing)" @remove="removePart(i)" />
              <div v-if="!stacked(part) && ctx.editable.value" class="flex shrink-0 items-center">
                <button type="button" data-part-action="up" :class="icon" :disabled="i === 0" :aria-label="`Move part ${i + 1} up`" title="Move up" @click="shift(i, -1)"><DefinitionsIcon name="up" class="size-3.5" /></button>
                <button type="button" data-part-action="down" :class="icon" :disabled="i === parts.length - 1" :aria-label="`Move part ${i + 1} down`" title="Move down" @click="shift(i, 1)"><DefinitionsIcon name="down" class="size-3.5" /></button>
                <button type="button" data-part-action="remove" :class="icon" :aria-label="`Remove part ${i + 1}`" title="Remove" @click="removePart(i)"><StepIcon name="close" class="size-3.5" /></button>
              </div>
            </div>
          </li>
        </template>
        <li v-if="picking === parts.length">
          <ValuePicker need="string" :what="`${label}, a new part`" heading="Add a part at the end" @pick="insert(parts.length, $event)" @cancel="picking = null" />
        </li>
      </ol>
      <p v-if="!parts.length && picking === null" class="mt-1 text-xs text-amber-700">No parts yet, so it makes empty text.</p>
      <div v-if="piece.separator !== '' || showSeparator" class="mt-3 flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600">
        <label class="flex items-center gap-2">
          Between each two parts
          <input :value="piece.separator" type="text" autocomplete="off" spellcheck="false" placeholder="Nothing" :readonly="!ctx.editable.value" class="field-sm w-24 font-mono" data-separator @input="setSeparator(($event.target as HTMLInputElement).value)">
        </label>
        <span v-if="piece.separator && !piece.separator.trim()" class="font-normal text-slate-500">{{ spaceWords(piece.separator) }}</span>
        <button v-if="ctx.editable.value" type="button" class="link" @click="update({ ...piece, separator: '' }); showSeparator = false">Remove</button>
      </div>
      <div v-if="ctx.editable.value" class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        <button v-if="picking === null" type="button" data-add-part class="link text-sm" @click="picking = parts.length">Add a part</button>
        <button v-if="piece.separator === '' && !showSeparator" type="button" class="link text-xs text-slate-500" data-add-separator @click="showSeparator = true">Put something between each two parts</button>
      </div>
    </template>

    <!-- Anything else: kept exactly as it is -->
    <AdvancedSource v-else :expression="fromPiece(piece)" :clearable="!top" @clear="emit('remove')" />

    <StepsEditor
      v-if="hasSteps(piece)"
      :piece="piece"
      :at="at"
      :issues="issues"
      :label="label"
      :scope="piece.kind === 'combine' ? (top ? 'result' : 'group') : 'value'"
      :need="need"
      @steps="setSteps"
    />

    <ul v-if="own.length" class="mt-1.5 flex flex-col gap-0.5 text-sm text-red-700" data-piece-problems>
      <li v-for="p in own" :key="p">{{ p }}</li>
    </ul>

    <ValuePicker v-if="changing" class="mt-2" :need="need ?? null" :what="label" :heading="`Instead of this, use`" @pick="change" @cancel="changing = false; focus('[data-main]')" />
  </div>
</template>
