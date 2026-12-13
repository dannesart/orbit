<!--
  Choosing a value, value first: the input's values that fit here (at any depth, each by its path,
  with what may make it missing), fixed text, or (for text) values combined in order. Adapted from the
  approved experiment's ValuePicker (d166c65), without example values: Mission 8 shows structure,
  never data. On wide screens the values that fit are offered in the panel beside the output (it
  follows this picker); on narrow ones they're listed here, inline, for a thumb.

  Only what can be used is offered; when nothing in the input fits, it says so in terms of what the
  step's Feature version does, and offers what does work. All of the input is always a press away
  (the input browser), where a value that fits can be used too. What may be missing comes from the
  contract (and the presence of the objects built around this place), never from data.
-->
<script setup lang="ts">
import { type FieldType, type PropertyPath, refOf } from '#shared/features/definitions'
import { notGuaranteed, readablePaths } from '#shared/features/mappings'
import { GUARANTEED, STUDIO, absenceWords, addTarget, typeWords } from './context'
import { canCombine } from './operations'
import { type Piece, inputPiece } from './pieces'

const props = withDefaults(defineProps<{ need: FieldType | null; what: string; heading?: string; combine?: boolean; cancellable?: boolean; flat?: boolean }>(), { combine: true, cancellable: true, flat: false })
const emit = defineEmits<{ pick: [Piece]; cancel: [] }>()
const ctx = inject(STUDIO)!
const guaranteed = inject(GUARANTEED, ref<readonly PropertyPath[]>([]))

const all = computed(() => (ctx.input.value ? readablePaths(ctx.input.value, ctx.resolve) : []))
const values = computed(() => all.value
  .filter((r) => !props.need || r.type === props.need)
  .map((r) => ({ ...r, absence: absenceWords(notGuaranteed(r.optional, guaranteed.value)) })))
const inputName = computed(() => (ctx.input.value ? ctx.label(refOf(ctx.input.value)) : ''))
const query = ref('')
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? values.value.filter((v) => v.path.join(' › ').toLowerCase().includes(q) || v.path.join('.').toLowerCase().includes(q)) : values.value
})
const root = useTemplateRef<HTMLElement>('root')
onMounted(() => { if (!props.flat) root.value?.querySelector<HTMLElement>('input, button:not([disabled])')?.focus({ preventScroll: true }) })
const id = Symbol('picker')
let remove = () => {}
onMounted(() => { remove = addTarget(ctx.targets, { id, need: props.need, what: props.what, pick: (path) => emit('pick', inputPiece(path)), guaranteed }) })
onBeforeUnmount(() => remove())

const option = 'flex w-full min-w-0 items-center gap-3 rounded-xl px-3 py-2 text-left text-sm ring-1 ring-slate-200 transition hover:bg-accent-50 hover:ring-accent-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
const key = (p: PropertyPath) => JSON.stringify(p)
const needWords: Record<string, string> = { string: 'text', number: 'a number', boolean: 'a yes-or-no value' }
const text = computed(() => !props.need || props.need === 'string')
</script>

<template>
  <div ref="root" :class="flat ? '' : 'rounded-2xl bg-white p-3 ring-1 ring-accent-200 shadow-sm'" role="group" :aria-label="heading ?? `Choose a value for ${what}`" data-value-picker @keydown.escape.stop="cancellable && emit('cancel')">
    <p class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs font-medium text-slate-500" :class="{ 'lg:hidden': values.length && !heading }">
      <span>{{ heading ?? 'From the input' }}</span>
      <button v-if="ctx.input.value" type="button" class="link text-xs font-normal lg:hidden" data-picker-browse @click="ctx.browse()">All of {{ inputName }}</button>
    </p>
    <!-- Wide screens: the values that fit are in the panel beside the output, for exactly this -->
    <p v-if="values.length" class="mt-1.5 hidden items-center gap-1.5 text-sm text-slate-600 lg:flex" data-picker-panel-hint>
      {{ values.length === 1 ? 'One value fits: choose it on the right' : `${values.length} values fit: choose one on the right` }}
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="size-4 shrink-0 text-accent-500" aria-hidden="true"><path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" /></svg>
    </p>
    <input v-if="values.length > 8" v-model="query" type="search" class="field-sm mt-2 lg:hidden" placeholder="Find a value" :aria-label="`Find a value for ${what}`" autocomplete="off" spellcheck="false" data-picker-search>
    <ul v-if="values.length" class="mt-2 flex flex-col gap-1.5 overflow-y-auto p-0.5 lg:hidden" :class="flat ? 'max-h-[50dvh]' : 'max-h-72'" data-picker-values>
      <li v-for="v in shown" :key="key(v.path)">
        <button
          type="button"
          :class="option"
          :data-pick-value="v.path.join(' › ')"
          :aria-label="`${v.path.join(' › ')}, ${typeWords[v.type]}${v.absence ? `, ${v.absence}` : ''}`"
          @click="emit('pick', inputPiece(v.path))"
        >
          <span class="min-w-0 flex-1">
            <span class="flex flex-wrap items-baseline gap-x-1 font-mono font-medium text-slate-900 [overflow-wrap:anywhere]">
              <template v-for="(name, i) in v.path" :key="i"><span v-if="i" aria-hidden="true" class="text-slate-400">›</span><span>{{ name }}</span></template>
            </span>
            <span v-if="v.absence" class="block text-xs text-amber-700">{{ v.absence }}</span>
          </span>
          <span v-if="!need" class="shrink-0 text-xs text-slate-400">{{ typeWords[v.type] }}</span>
        </button>
      </li>
      <li v-if="!shown.length" class="px-1 text-sm text-slate-500">Nothing that fits by that name.</li>
    </ul>
    <p v-else-if="!ctx.input.value" class="mt-1.5 text-sm text-slate-500" data-picker-none>Choose what it reads to use its values here.</p>
    <p v-else-if="need" class="mt-1.5 text-sm text-slate-600" data-picker-none>
      Nothing in {{ inputName }} is {{ needWords[need] ?? typeWords[need] }}<template v-if="all.length">, and {{ ctx.feature }} uses values as they are, without converting them</template>.<template v-if="text"> Fixed text works here.</template>
    </p>
    <p v-else class="mt-1.5 text-sm text-slate-500" data-picker-none>{{ inputName }} has no values to read.</p>

    <template v-if="text">
      <p class="mt-3 text-xs font-medium text-slate-500">{{ values.length ? 'Or' : 'Use' }}</p>
      <div class="mt-1.5 grid gap-1.5" :class="combine && canCombine(ctx.operations) ? 'grid-cols-3' : 'grid-cols-2'">
        <button type="button" :class="[option, 'justify-center']" data-pick-text @click="emit('pick', { kind: 'text', value: '', steps: [] })">Fixed text</button>
        <button type="button" :class="[option, 'justify-center']" data-pick-space @click="emit('pick', { kind: 'text', value: ' ', steps: [] })">A space</button>
        <button v-if="combine && canCombine(ctx.operations)" type="button" :class="[option, 'justify-center']" data-pick-combine @click="emit('pick', { kind: 'combine', parts: [], separator: '', steps: [] })">Combine…</button>
      </div>
    </template>
    <button v-if="cancellable" type="button" class="link mt-2 text-sm" @click="emit('cancel')">Cancel</button>
  </div>
</template>
