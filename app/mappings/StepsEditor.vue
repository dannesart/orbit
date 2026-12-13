<!--
  The modifiers applied to one value, in the order they run, and a quiet "Add a modifier" that offers
  only what
  the step's Transform version can do to a value of this type (operations.ts, from that version's own
  table). Steps can be moved, removed and repeated. Adapted from the approved experiment's
  OperationSteps (d166c65). In the editor they're modifiers (a Workflow has steps); in the domain they're
  still the version's operations, applied as nested calls (pieces.ts), never another format. Each is
  offered with its icon, a few words and a small fixed example (operations.ts): an illustration written
  in advance, never a value worked out (Mission 8 runs nothing).
-->
<script setup lang="ts">
import type { FieldType } from '#shared/features/definitions'
import type { ExpressionPath } from '#shared/features/mappings'
import { sourceType } from '#shared/features/mappings'
import StepIcon from '~/workflows/StepIcon.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { STUDIO } from './context'
import ModifierIcon from './ModifierIcon.vue'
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
/** An example's text, with each space shown (a space is otherwise invisible, and some examples are about spaces). */
const shown = (text: string) => text.split(/( +)/).filter(Boolean).map((run) => ({ space: run.startsWith(' '), text: run.startsWith(' ') ? '·'.repeat(run.length) : run }))
const icon = 'grid size-7 shrink-0 place-items-center rounded-md text-slate-500 transition hover:bg-white hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-30 disabled:hover:bg-transparent'
</script>

<template>
  <div v-if="steps.length || (offered.length && ctx.editable.value)" ref="root" class="min-w-0" :data-steps="scope">
    <ol v-if="steps.length" class="mt-2 flex flex-col gap-1" :aria-label="`${label}: modifiers applied to ${what}, in order`">
      <li v-for="(fn, i) in steps" :key="i" :data-step="i" class="min-w-0 rounded-lg bg-slate-50 py-0.5 pr-0.5 pl-2 ring-1 ring-slate-200/70">
        <div class="flex min-w-0 items-center gap-2">
          <span class="text-xs text-slate-400 tabular-nums" aria-hidden="true">{{ i + 1 }}</span>
          <ModifierIcon :name="operationWords(fn).icon" class="size-4 shrink-0 text-accent-600" />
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

    <div v-if="choosing" class="mt-1.5 rounded-2xl bg-white p-2 shadow-sm ring-1 ring-slate-200" data-step-menu @keydown.escape.stop="choosing = false; focus('[data-add-step]')">
      <p class="px-1 text-xs font-medium text-slate-500">A modifier for {{ what }}</p>
      <ul class="mt-1.5 grid gap-1.5 sm:grid-cols-2">
        <li v-for="fn in offered" :key="fn">
          <button type="button" class="flex h-full w-full min-w-0 items-start gap-2.5 rounded-xl px-2.5 py-2 text-left ring-1 ring-slate-200/80 transition hover:bg-accent-50 hover:ring-accent-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :data-operation="fn" @click="add(fn)">
            <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-50 text-accent-600" aria-hidden="true"><ModifierIcon :name="operationWords(fn).icon" class="size-4" /></span>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium text-slate-900">{{ name(fn) }}</span>
              <span class="block text-xs text-slate-500">{{ operationWords(fn).description }}</span>
              <span v-if="operationWords(fn).example" class="mt-1 flex flex-wrap items-center gap-1 font-mono text-xs text-slate-600" :aria-label="`For example, “${operationWords(fn).example!.before}” becomes “${operationWords(fn).example!.after}”`" data-modifier-example>
                <span class="rounded bg-slate-100 px-1" aria-hidden="true"><template v-for="(r, k) in shown(operationWords(fn).example!.before)" :key="k"><span :class="r.space ? 'text-slate-300' : ''">{{ r.text }}</span></template></span>
                <span class="text-slate-400" aria-hidden="true">→</span>
                <span class="rounded bg-slate-100 px-1" aria-hidden="true"><template v-for="(r, k) in shown(operationWords(fn).example!.after)" :key="k"><span :class="r.space ? 'text-slate-300' : ''">{{ r.text }}</span></template></span>
              </span>
            </span>
          </button>
        </li>
      </ul>
      <p class="mt-1.5 px-1 text-[11px] text-slate-400">Examples show what each does, not your data.</p>
      <button type="button" class="link mt-1 px-1 text-xs" @click="choosing = false; focus('[data-add-step]')">Cancel</button>
    </div>
    <button
      v-else-if="offered.length && ctx.editable.value"
      type="button"
      data-add-step
      class="mt-1.5 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
      :aria-label="`Add a modifier to ${label}${scope === 'result' ? ': the result' : ''}`"
      @click="choosing = true; focus('[data-step-menu] [data-operation]')"
    >
      <DefinitionsIcon name="plus" class="size-3.5" />{{ scope === 'result' ? 'Add a modifier to the result' : scope === 'group' ? 'Add a modifier to this combination' : 'Add a modifier' }}
    </button>
  </div>
</template>
