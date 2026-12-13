<!--
  How a number or yes-or-no property is made: a value of the same type from the input, or a fixed
  value. Nothing is ever converted: text can't fill a number, so it isn't offered. Anything else
  already there (steps, a combination) is shown as it is. Adapted from the approved experiment's
  ScalarEditor (d166c65). While this is open, choosing a value of this type in the Reads tree uses it.
-->
<script setup lang="ts">
import type { PropertyPath } from '#shared/features/definitions'
import { type Expression, notGuaranteed, readablePaths } from '#shared/features/mappings'
import AdvancedSource from './AdvancedSource.vue'
import { GUARANTEED, STUDIO, absenceWords, addTarget } from './context'
import PieceEditor from './PieceEditor.vue'
import { type Located, type Piece, fromPiece, inputPiece, toPiece } from './pieces'

const props = defineProps<{ source: Expression | null; type: 'number' | 'boolean'; label: string; issues: readonly (Located & { words: string })[] }>()
const emit = defineEmits<{ set: [next: Expression | null, typing?: boolean] }>()
const ctx = inject(STUDIO)!
const guaranteed = inject(GUARANTEED, ref<readonly PropertyPath[]>([]))
const piece = computed(() => (props.source ? toPiece(props.source, ctx.operations) : null))
const set = (next: Piece, typing = false) => emit('set', fromPiece(next), typing)
const compatible = computed(() => (ctx.input.value ? readablePaths(ctx.input.value, ctx.resolve) : [])
  .filter((r) => r.type === props.type)
  .map((r) => ({ ...r, absence: absenceWords(notGuaranteed(r.optional, guaranteed.value)) })))
const mode = computed(() => {
  const p = piece.value
  if (!p) return null
  if (p.kind === 'input' && !p.steps.length) return 'input'
  if (p.kind === 'literal' && typeof p.value === (props.type === 'number' ? 'number' : 'boolean')) return 'fixed'
  return 'other'
})
const key = (path: readonly string[]) => JSON.stringify(path)
const chosen = computed(() => (piece.value?.kind === 'input' ? key(piece.value.path) : ''))
// A number being typed: kept as typed until it's a number (an empty or partial box changes nothing).
const typed = ref<string | null>(null)
watch(() => props.source, () => { typed.value = null })
function typeNumber(text: string) {
  typed.value = text
  const n = Number(text)
  if (text.trim() !== '' && Number.isFinite(n)) set({ kind: 'literal', value: n }, true)
}
const words = computed(() => (props.type === 'number' ? 'number' : 'yes-or-no'))

const id = Symbol('scalar')
let remove = () => {}
onMounted(() => { if (ctx.editable.value) remove = addTarget(ctx.targets, { id, need: props.type, what: props.label, pick: (path) => set(inputPiece(path)) }) })
onBeforeUnmount(() => remove())
const choice = 'rounded-xl px-3 py-1.5 text-sm font-medium ring-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-40'
</script>

<template>
  <div class="min-w-0" data-scalar-editor>
    <AdvancedSource v-if="piece?.kind === 'advanced'" :expression="piece.expression" :problems="issues.map((i) => i.words)" clearable @clear="emit('set', null)" />
    <PieceEditor v-else-if="mode === 'other' && piece" top :piece="piece" :at="[]" :issues="issues" :label="label" :need="type" @update="set" />
    <template v-else>
      <div v-if="ctx.editable.value" class="flex flex-wrap gap-2" role="group" :aria-label="`${label}: where its value comes from`">
        <button type="button" :class="[choice, mode === 'input' ? 'bg-accent-50 text-accent-800 ring-accent-300' : 'text-slate-700 ring-slate-200 hover:bg-slate-50']" :aria-pressed="mode === 'input'" :disabled="!compatible.length" data-scalar-mode="input" @click="mode !== 'input' && set(inputPiece(compatible[0]!.path))">From the input</button>
        <button type="button" :class="[choice, mode === 'fixed' ? 'bg-accent-50 text-accent-800 ring-accent-300' : 'text-slate-700 ring-slate-200 hover:bg-slate-50']" :aria-pressed="mode === 'fixed'" data-scalar-mode="fixed" @click="mode !== 'fixed' && set({ kind: 'literal', value: type === 'number' ? 0 : true })">A fixed value</button>
      </div>
      <p v-if="!compatible.length && ctx.input.value" class="mt-2 text-xs text-slate-500">The input has no {{ words }} values, and Orbit never turns text into a {{ words }} value, so this needs a fixed value.</p>
      <p v-else-if="!mode && ctx.editable.value" class="mt-2 text-xs text-slate-500">Or choose a {{ words }} value in Reads.</p>

      <div v-if="mode === 'input' && piece?.kind === 'input'" class="mt-3">
        <select :value="chosen" :disabled="!ctx.editable.value" :aria-label="`${label}: from the input`" class="field-compact w-full pr-8 font-mono" data-scalar-input @change="set(inputPiece(JSON.parse(($event.target as HTMLSelectElement).value)))">
          <option v-if="!compatible.some((c) => key(c.path) === chosen)" :value="chosen" disabled>{{ piece.path.join(' › ') }} (not a {{ words }} value here)</option>
          <option v-for="r in compatible" :key="key(r.path)" :value="key(r.path)">{{ r.path.join(' › ') }}{{ r.absence ? ` · ${r.absence}` : '' }}</option>
        </select>
      </div>
      <div v-else-if="mode === 'fixed' && piece?.kind === 'literal'" class="mt-3 flex flex-wrap items-center gap-3">
        <input
          v-if="type === 'number'"
          :value="typed ?? String(piece.value)"
          type="text"
          inputmode="decimal"
          :readonly="!ctx.editable.value"
          :aria-label="`${label}: number`"
          class="field-sm w-32 font-mono"
          data-scalar-number
          @input="typeNumber(($event.target as HTMLInputElement).value)"
          @blur="typed = null"
        >
        <div v-else class="flex gap-3" role="radiogroup" :aria-label="`${label}: yes or no`">
          <label v-for="v in [true, false]" :key="String(v)" class="flex items-center gap-1.5 text-sm text-slate-800">
            <input type="radio" class="accent-accent-600" :name="`${label}-yes-no`" :checked="piece.value === v" :disabled="!ctx.editable.value" @change="set({ kind: 'literal', value: v })">
            {{ v ? 'Yes' : 'No' }}
          </label>
        </div>
        <span class="text-xs text-slate-500">The same every time.</span>
      </div>
      <ul v-if="issues.length && mode !== 'other'" class="mt-2 flex flex-col gap-0.5 text-sm text-red-700">
        <li v-for="p in issues" :key="p.words">{{ p.words }}</li>
      </ul>
    </template>
  </div>
</template>
