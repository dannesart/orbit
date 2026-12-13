<!--
  How a text property is made: chosen value first (a value of the input, fixed text, or values combined
  in order), then steps. Nothing made yet: the choices are shown at once. While this is open, choosing a
  value in the panel beside the output uses it here: as the value (its steps kept), or as the next part of a
  combination. Adapted from the approved experiment's ValueSlot (d166c65).
-->
<script setup lang="ts">
import type { PropertyPath } from '#shared/features/definitions'
import type { Expression } from '#shared/features/mappings'
import AdvancedSource from './AdvancedSource.vue'
import { GUARANTEED, STUDIO, addTarget } from './context'
import PieceEditor from './PieceEditor.vue'
import { type Located, type Piece, combineWith, fromPiece, inputPiece, replaceValue, toPiece } from './pieces'
import ValuePicker from './ValuePicker.vue'

const props = defineProps<{ source: Expression | null; label: string; issues: readonly (Located & { words: string })[] }>()
const emit = defineEmits<{ set: [next: Expression | null, typing?: boolean] }>()
const ctx = inject(STUDIO)!
const guaranteed = inject(GUARANTEED, ref<readonly PropertyPath[]>([]))
const piece = computed(() => (props.source ? toPiece(props.source, ctx.operations) : null))
const set = (next: Piece, typing = false) => emit('set', fromPiece(next), typing)
const single = computed(() => piece.value?.kind === 'input' || piece.value?.kind === 'text')
const adding = ref(false)
watch(() => props.label, () => { adding.value = false })
function addPart(next: Piece) {
  adding.value = false
  if (piece.value) set(combineWith(piece.value, next))
}

// Choosing in the panel beside the output while nothing else is choosing: the value (its steps kept), or the next part.
const id = Symbol('text')
let remove = () => {}
function register() {
  remove()
  remove = addTarget(ctx.targets, {
    id,
    need: 'string',
    what: props.label,
    guaranteed,
    pick: (path: PropertyPath) => {
      const p = piece.value
      if (p?.kind === 'combine') set({ ...p, parts: [...p.parts, inputPiece(path)] })
      else set(replaceValue(p && p.kind !== 'advanced' ? p : null, inputPiece(path)))
    },
  })
}
onMounted(() => { if (ctx.editable.value) register() })
watch(() => props.label, () => { if (ctx.editable.value) register() })
onBeforeUnmount(() => remove())
</script>

<template>
  <div class="min-w-0" data-text-editor>
    <template v-if="!piece">
      <ValuePicker v-if="ctx.editable.value" flat need="string" :what="label" :cancellable="false" @pick="set" />
      <p v-else class="text-sm text-slate-500">Nothing makes it.</p>
    </template>
    <AdvancedSource v-else-if="piece.kind === 'advanced'" :expression="piece.expression" :problems="issues.map((i) => i.words)" clearable @clear="emit('set', null)" />
    <template v-else>
      <PieceEditor top :piece="piece" :at="[]" :issues="issues" :label="label" need="string" @update="set" />
      <template v-if="single && ctx.editable.value">
        <ValuePicker v-if="adding" class="mt-3" need="string" :what="`${label}, another part`" heading="Add another part" @pick="addPart" @cancel="adding = false" />
        <button v-else type="button" class="link mt-3 text-sm" data-add-another-part @click="adding = true">Add another part</button>
      </template>
    </template>
  </div>
</template>
