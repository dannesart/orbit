<!--
  How a number or yes-or-no property is made: a value of the same type from the input, or a fixed
  value. The step's Feature version uses values as they are (text never fills a number), so only values
  of this type are offered, and when the input has none, a fixed value is what's offered, said in
  those terms. Anything else already there (steps, a combination) is shown as it is. Adapted from the
  approved experiment's ScalarEditor (d166c65).
-->
<script setup lang="ts">
import type { PropertyPath } from '#shared/features/definitions'
import { type Expression, notGuaranteed, readablePaths } from '#shared/features/mappings'
import AdvancedSource from './AdvancedSource.vue'
import { GUARANTEED, STUDIO, absenceWords, addTarget } from './context'
import PieceEditor from './PieceEditor.vue'
import { type Located, type Piece, fromPiece, inputPiece, toPiece } from './pieces'
import ValuePicker from './ValuePicker.vue'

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
const fixed = () => set({ kind: 'literal', value: props.type === 'number' ? 0 : true })

const id = Symbol('scalar')
let remove = () => {}
onMounted(() => { if (ctx.editable.value) remove = addTarget(ctx.targets, { id, need: props.type, what: props.label, pick: (path) => set(inputPiece(path)), guaranteed }) })
onBeforeUnmount(() => remove())
</script>

<template>
  <div class="min-w-0" data-scalar-editor>
    <AdvancedSource v-if="piece?.kind === 'advanced'" :expression="piece.expression" :problems="issues.map((i) => i.words)" clearable @clear="emit('set', null)" />
    <PieceEditor v-else-if="mode === 'other' && piece" top :piece="piece" :at="[]" :issues="issues" :label="label" :need="type" @update="set" />
    <template v-else-if="!mode">
      <template v-if="ctx.editable.value">
        <ValuePicker flat :need="type" :what="label" :combine="false" :cancellable="false" @pick="set" />
        <button type="button" :class="compatible.length ? 'link mt-3 text-sm' : 'btn-secondary btn-compact mt-3'" data-scalar-mode="fixed" @click="fixed">{{ compatible.length ? 'Or use a fixed value' : 'Use a fixed value' }}</button>
      </template>
      <p v-else class="text-sm text-slate-500">Nothing makes it.</p>
    </template>
    <template v-else>
      <div v-if="mode === 'input' && piece?.kind === 'input'">
        <label class="text-xs font-medium text-slate-500" :for="`scalar-${label}`">From the input</label>
        <select :id="`scalar-${label}`" :value="chosen" :disabled="!ctx.editable.value" class="field-compact mt-1.5 w-full pr-8 font-mono" data-scalar-input @change="set(inputPiece(JSON.parse(($event.target as HTMLSelectElement).value)))">
          <option v-if="!compatible.some((c) => key(c.path) === chosen)" :value="chosen" disabled>{{ piece.path.join(' › ') }} (not a {{ words }} value here)</option>
          <option v-for="r in compatible" :key="key(r.path)" :value="key(r.path)">{{ r.path.join(' › ') }}{{ r.absence ? ` · ${r.absence}` : '' }}</option>
        </select>
        <button v-if="ctx.editable.value" type="button" class="link mt-2 text-sm" data-scalar-mode="fixed" @click="fixed">Use a fixed value instead</button>
      </div>
      <div v-else-if="mode === 'fixed' && piece?.kind === 'literal'">
        <p class="text-xs font-medium text-slate-500">A fixed value: the same every time</p>
        <div class="mt-1.5">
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
          <div v-else class="flex gap-1 rounded-full bg-slate-100 p-0.5 w-fit" role="radiogroup" :aria-label="`${label}: yes or no`">
            <button
              v-for="v in [true, false]"
              :key="String(v)"
              type="button"
              role="radio"
              :aria-checked="piece.value === v"
              :disabled="!ctx.editable.value"
              class="rounded-full px-3 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="piece.value === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
              :data-scalar-yes-no="v ? 'yes' : 'no'"
              @click="set({ kind: 'literal', value: v })"
            >{{ v ? 'Yes' : 'No' }}</button>
          </div>
        </div>
        <button v-if="ctx.editable.value && compatible.length" type="button" class="link mt-2 text-sm" data-scalar-mode="input" @click="set(inputPiece(compatible[0]!.path))">Use a value from the input instead</button>
      </div>
      <ul v-if="issues.length" class="mt-2 flex flex-col gap-0.5 text-sm text-red-700">
        <li v-for="p in issues" :key="p.words">{{ p.words }}</li>
      </ul>
    </template>
  </div>
</template>
