<!--
  Choosing a value, value first: one of the input's values (at any depth, each by its path, with its
  type and what may make it missing), fixed text, or (for text) values combined in order. Adapted from
  the approved experiment's ValuePicker (d166c65), without example values: Mission 8 shows structure,
  never data. An inline list rather than a floating menu, so it works the same with a mouse, a
  keyboard, a screen reader and a thumb. While it's open, a value can be chosen from the Reads tree
  too. What may be missing comes from the contract (and the presence of the objects built around this
  place), never from data; a value of another type is shown, and can't be chosen.
-->
<script setup lang="ts">
import type { FieldType, PropertyPath } from '#shared/features/definitions'
import { notGuaranteed, readablePaths } from '#shared/features/mappings'
import { GUARANTEED, STUDIO, absenceWords, addTarget, typeWords } from './context'
import { canCombine } from './operations'
import { type Piece, inputPiece } from './pieces'

const props = withDefaults(defineProps<{ need: FieldType | null; what: string; heading?: string; combine?: boolean; cancellable?: boolean }>(), { combine: true, cancellable: true })
const emit = defineEmits<{ pick: [Piece]; cancel: [] }>()
const ctx = inject(STUDIO)!
const guaranteed = inject(GUARANTEED, ref<readonly PropertyPath[]>([]))

const values = computed(() => (ctx.input.value ? readablePaths(ctx.input.value, ctx.resolve) : []).map((r) => ({
  ...r,
  fits: !props.need || r.type === props.need,
  absence: absenceWords(notGuaranteed(r.optional, guaranteed.value)),
})))
const query = ref('')
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? values.value.filter((v) => v.path.join(' › ').toLowerCase().includes(q) || v.path.join('.').toLowerCase().includes(q)) : values.value
})
const root = useTemplateRef<HTMLElement>('root')
onMounted(() => root.value?.querySelector<HTMLElement>('input, button:not([disabled])')?.focus({ preventScroll: true }))
const id = Symbol('picker')
let remove = () => {}
onMounted(() => { remove = addTarget(ctx.targets, { id, need: props.need, what: props.what, pick: (path) => emit('pick', inputPiece(path)) }) })
onBeforeUnmount(() => remove())

const option = 'flex w-full min-w-0 items-center gap-3 rounded-xl px-3 py-2 text-left text-sm ring-1 ring-slate-200 transition hover:bg-accent-50 hover:ring-accent-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:ring-slate-200'
const key = (p: PropertyPath) => JSON.stringify(p)
</script>

<template>
  <div ref="root" class="rounded-2xl bg-white p-3 ring-1 ring-accent-200 shadow-sm" role="group" :aria-label="heading ?? `Choose a value for ${what}`" data-value-picker @keydown.escape.stop="cancellable && emit('cancel')">
    <p class="flex items-baseline justify-between gap-2 text-xs font-medium text-slate-500">
      <span>{{ heading ?? 'From the input' }}</span>
      <span class="hidden font-normal lg:inline">or choose one in Reads</span>
    </p>
    <input v-if="values.length > 8" v-model="query" type="search" class="field-sm mt-2" placeholder="Find a value" :aria-label="`Find a value for ${what}`" autocomplete="off" spellcheck="false" data-picker-search>
    <ul v-if="values.length" class="mt-2 flex max-h-72 flex-col gap-1.5 overflow-y-auto p-0.5" data-picker-values>
      <li v-for="v in shown" :key="key(v.path)">
        <button
          type="button"
          :class="option"
          :disabled="!v.fits"
          :data-pick-value="v.path.join(' › ')"
          :aria-label="`${v.path.join(' › ')}, ${typeWords[v.type]}${v.fits ? '' : ', can’t be used here'}${v.absence ? `, ${v.absence}` : ''}`"
          @click="emit('pick', inputPiece(v.path))"
        >
          <span class="min-w-0 flex-1">
            <span class="flex flex-wrap items-baseline gap-x-1 font-mono font-medium text-slate-900 [overflow-wrap:anywhere]">
              <template v-for="(name, i) in v.path" :key="i"><span v-if="i" aria-hidden="true" class="text-slate-400">›</span><span>{{ name }}</span></template>
            </span>
            <span class="block text-xs text-slate-500">
              {{ typeWords[v.type] }}<template v-if="!v.fits">, can’t be used here</template>
              <span v-if="v.absence" class="text-amber-700"> · {{ v.absence }}</span>
            </span>
          </span>
        </button>
      </li>
      <li v-if="!shown.length" class="px-1 text-sm text-slate-500">Nothing in the input by that name.</li>
    </ul>
    <p v-else class="mt-1.5 text-sm text-slate-500">{{ ctx.input.value ? 'The input has no values to read.' : 'Choose what it reads first.' }}</p>

    <template v-if="!need || need === 'string'">
      <p class="mt-3 text-xs font-medium text-slate-500">Or</p>
      <div class="mt-1.5 grid gap-1.5" :class="combine && canCombine(ctx.operations) ? 'grid-cols-3' : 'grid-cols-2'">
        <button type="button" :class="[option, 'justify-center']" data-pick-text @click="emit('pick', { kind: 'text', value: '', steps: [] })">Fixed text</button>
        <button type="button" :class="[option, 'justify-center']" data-pick-space @click="emit('pick', { kind: 'text', value: ' ', steps: [] })">A space</button>
        <button v-if="combine && canCombine(ctx.operations)" type="button" :class="[option, 'justify-center']" data-pick-combine @click="emit('pick', { kind: 'combine', parts: [], separator: '', steps: [] })">Combine…</button>
      </div>
    </template>
    <button v-if="cancellable" type="button" class="link mt-2 text-sm" @click="emit('cancel')">Cancel</button>
  </div>
</template>
