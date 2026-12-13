<!--
  The steps applied to one value, in the order they run, and a quiet "Add a step" that offers only what
  the step's Transform version can do to a value of this type (operations.ts, from that version's own
  table). Steps can be moved, removed and repeated. Adapted from the approved experiment's
  OperationSteps (d166c65), without example values: Mission 8 shows structure, never data. Every
  change is new steps: the piece's nested calls (pieces.ts), never another format.
-->
<script setup lang="ts">
import type { FieldType } from '#shared/features/definitions'
import type { ExpressionPath } from '#shared/features/mappings'
import { sourceType } from '#shared/features/mappings'
import StepIcon from '~/workflows/StepIcon.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { STUDIO } from './context'
import { operationWords, stepsFor } from './operations'
import { type Located, type SteppedPiece, type Steps, fromPiece, move, removeAt, stepIssues } from './pieces'

const props = defineProps<{
  piece: SteppedPiece
  /** Where the piece is in its property's source, so each step's problems are shown on it. */
  at: ExpressionPath
  issues: readonly (Located & { words: string })[]
  /** For screen readers: "displayName, part 2". */
  label: string
  /** What the steps apply to: one value, a combination inside another, or the whole result. */
  scope: 'value' | 'group' | 'result'
  need?: FieldType | null
}>()
const emit = defineEmits<{ steps: [Steps] }>()
const ctx = inject(STUDIO)!
const steps = computed(() => props.piece.steps)
/** The type the steps start from, as the shared check types it (or what's needed here, while that's unclear). */
const type = computed(() => {
  const t = ctx.input.value ? sourceType(fromPiece({ ...props.piece, steps: [] }), ctx.input.value, { operations: ctx.operations, resolve: ctx.resolve }) : 'invalid'
  return t === 'invalid' ? props.need ?? null : t
})
const offered = computed(() => stepsFor(ctx.operations, type.value))
const problems = computed(() => stepIssues(props.piece, props.at, props.issues).map((list) => list.map((i) => i.words)))

const root = useTemplateRef<HTMLElement>('root')
const focus = (selector: string) => nextTick(() => root.value?.querySelector<HTMLElement>(selector)?.focus())
const choosing = ref(false)
function add(fn: string) {
  choosing.value = false
  emit('steps', [...steps.value, fn])
  focus(`[data-step="${steps.value.length}"] [data-step-action="remove"]`)
}
function shift(i: number, delta: -1 | 1) {
  emit('steps', move(steps.value, i, delta))
  focus(`[data-step="${i + delta}"] [data-step-action="${delta < 0 ? 'earlier' : 'later'}"]`)
}
function remove(i: number) {
  emit('steps', removeAt(steps.value, i))
  focus(steps.value.length > 1 ? `[data-step="${Math.min(i, steps.value.length - 2)}"] [data-step-action="remove"]` : '[data-add-step]')
}
const what = computed(() => (props.scope === 'result' ? 'the result' : props.scope === 'group' ? 'this combination' : 'this value'))
const name = (fn: string) => operationWords(fn).name
const icon = 'grid size-7 shrink-0 place-items-center rounded-md text-slate-500 transition hover:bg-white hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-30 disabled:hover:bg-transparent'
</script>

<template>
  <div v-if="steps.length || (offered.length && ctx.editable.value)" ref="root" class="min-w-0" :data-steps="scope">
    <ol v-if="steps.length" class="mt-2 flex flex-col gap-1" :aria-label="`${label}: steps applied to ${what}, in order`">
      <li v-for="(fn, i) in steps" :key="i" :data-step="i" class="min-w-0 rounded-lg bg-slate-50 py-0.5 pr-0.5 pl-2 ring-1 ring-slate-200/70">
        <div class="flex min-w-0 items-center gap-2">
          <span class="text-xs text-slate-400 tabular-nums" aria-hidden="true">{{ i + 1 }}</span>
          <span class="min-w-0 flex-1 text-sm font-medium text-slate-800" :title="operationWords(fn).description" :data-step-name="fn">{{ name(fn) }}</span>
          <template v-if="ctx.editable.value">
            <button type="button" data-step-action="earlier" :class="icon" :disabled="i === 0" :aria-label="`Move ${name(fn)} earlier`" title="Move earlier" @click="shift(i, -1)"><DefinitionsIcon name="up" class="size-3.5" /></button>
            <button type="button" data-step-action="later" :class="icon" :disabled="i === steps.length - 1" :aria-label="`Move ${name(fn)} later`" title="Move later" @click="shift(i, 1)"><DefinitionsIcon name="down" class="size-3.5" /></button>
            <button type="button" data-step-action="remove" :class="icon" :aria-label="`Remove ${name(fn)}`" title="Remove" @click="remove(i)"><StepIcon name="close" class="size-3.5" /></button>
          </template>
        </div>
        <ul v-if="problems[i]?.length" class="flex flex-col gap-0.5 pb-1 text-xs text-red-700" data-step-problems>
          <li v-for="p in problems[i]" :key="p">{{ p }}</li>
        </ul>
      </li>
    </ol>

    <div v-if="choosing" class="mt-1.5 rounded-xl bg-white p-2 shadow-sm ring-1 ring-slate-200" data-step-menu @keydown.escape.stop="choosing = false; focus('[data-add-step]')">
      <p class="px-1 text-xs font-medium text-slate-500">A step for {{ what }}</p>
      <ul class="mt-1 flex flex-col gap-0.5">
        <li v-for="fn in offered" :key="fn">
          <button type="button" class="flex w-full min-w-0 flex-col rounded-lg px-2 py-1.5 text-left transition hover:bg-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :data-operation="fn" @click="add(fn)">
            <span class="text-sm font-medium text-slate-900">{{ name(fn) }}</span>
            <span class="text-xs text-slate-500">{{ operationWords(fn).description }}</span>
          </button>
        </li>
      </ul>
      <button type="button" class="link mt-1 px-1 text-xs" @click="choosing = false; focus('[data-add-step]')">Cancel</button>
    </div>
    <button
      v-else-if="offered.length && ctx.editable.value"
      type="button"
      data-add-step
      class="mt-1.5 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
      :aria-label="`Add a step to ${label}${scope === 'result' ? ': the result' : ''}`"
      @click="choosing = true; focus('[data-step-menu] [data-operation]')"
    >
      <DefinitionsIcon name="plus" class="size-3.5" />{{ scope === 'result' ? 'Add a step to the result' : scope === 'group' ? 'Add a step to this combination' : 'Add a step' }}
    </button>
  </div>
</template>
