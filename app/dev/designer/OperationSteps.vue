<script setup lang="ts">
// The operations applied to one value, in the order they run, each with what it makes from the
// example; and a quiet Adjust that offers only what the step's Transform version can do to a value of
// this type (operations.ts, from that version's own table). Steps are removed and moved here; a
// step can be repeated. Every change emits new steps: the Piece's nested calls (parts.ts), never
// another format. Shown under a value (a field, a nested value, text), a group, or the result.
import type { DefinitionVersion, FieldType } from '#shared/features/definitions'
import { type Path, functionIn } from '#shared/features/mappings'
import { describeMappingIssue } from '../features/experiment'
import DesignerIcon from './DesignerIcon.vue'
import ShownText from './ShownText.vue'
import { operationWords, operationsFor } from './operations'
import { type SteppedPiece, type Steps, fromPiece, move, removeAt, stepIssues } from './parts'
import { type Example, friendlyIssue, previewSource } from './preview'
import { FLAT, READING, type ReviewIssue, featureOf, typeWith } from './reading'

const props = defineProps<{
  piece: SteppedPiece
  path: Path
  issues: readonly ReviewIssue[]
  input: DefinitionVersion
  example: Example
  /** For screen readers: "initials, part 1". */
  label: string
  /** What the steps apply to: one value, a group inside a group, or a group that is the whole result. */
  scope: 'value' | 'group' | 'result'
  /** The type the value must have where it is (text inside a group). */
  need?: FieldType
  /** Whether to offer Adjust when there are no steps yet (not for fixed text, where it adds nothing). */
  offer?: boolean
}>()
const emit = defineEmits<{ 'update:steps': [Steps] }>()

const reading = inject(READING, ref(FLAT))
const feature = computed(() => featureOf(reading.value))
const steps = computed(() => props.piece.steps)
const upTo = (n: number, extra: Steps = []) => fromPiece({ ...props.piece, steps: [...steps.value.slice(0, n), ...extra] } as SteppedPiece)
/** The type of the value the steps start from, as the version checks it (or the type needed here). */
const type = computed(() => (typeWith(reading.value, upTo(0), props.input) as FieldType | null) ?? props.need ?? null)
/** What this version can do to it: from its own table, never a list of the editor's. */
const offered = computed(() => operationsFor(feature.value, type.value))
/** What each step makes from the example, in order. */
const stages = computed(() => steps.value.map((_, i) => previewSource(upTo(i + 1), props.input, props.example, reading.value)))
// Each step's problems, as the version's check locates them. The check stops at the outermost call it
// can't make, so a step inside it that this version doesn't have either is said from the same
// authority, the version's own table: never a step shown without a value and without a reason.
const problems = computed(() => stepIssues(props.piece, props.path, props.issues).map((list, i) => {
  const words = list.map((issue) => friendlyIssue(issue, feature.value))
  const fn = steps.value[i]!
  return words.length || functionIn(feature.value.functions, fn) ? words : [describeMappingIssue({ problem: 'unknown_function', path: [], fn }, feature.value)]
}))
const preview = (fn: string) => previewSource(upTo(steps.value.length, [fn]), props.input, props.example, reading.value)

const root = ref<HTMLElement>()
const focus = (selector: string) => nextTick(() => root.value?.querySelector<HTMLElement>(selector)?.focus())
const choosing = ref(false)
watch(() => props.label, () => { choosing.value = false })
function add(fn: string) {
  choosing.value = false
  emit('update:steps', [...steps.value, fn])
  focus(`[data-step="${steps.value.length}"] [data-step-action="remove"]`)
}
function shift(i: number, delta: -1 | 1) {
  emit('update:steps', move(steps.value, i, delta))
  const j = i + delta
  const edge = j === 0 || j === steps.value.length - 1
  focus(`[data-step="${j}"] [data-step-action="${edge ? (delta < 0 ? 'later' : 'earlier') : delta < 0 ? 'earlier' : 'later'}"]`)
}
function remove(i: number) {
  emit('update:steps', removeAt(steps.value, i))
  focus(steps.value.length > 1 ? `[data-step="${Math.min(i, steps.value.length - 2)}"] [data-step-action="remove"]` : '[data-adjust]')
}
function cancel() {
  choosing.value = false
  focus('[data-adjust]')
}

const what = computed(() => (props.scope === 'result' ? 'the result' : props.scope === 'group' ? 'this group' : 'this value'))
const name = (fn: string) => operationWords(fn).name
const icon = 'flex size-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-white hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-30 disabled:hover:bg-transparent'
</script>

<template>
  <div v-if="steps.length || (offer !== false && offered.length)" ref="root" class="min-w-0" :data-operation-steps="scope">
    <ol v-if="steps.length" class="mt-1.5 flex flex-col gap-1" :aria-label="`${label}: adjustments to ${what}, in order`" data-steps>
      <li v-for="(fn, i) in steps" :key="i" :data-step="i" class="min-w-0 rounded-lg bg-slate-50 py-0.5 pr-0.5 pl-2 ring-1 ring-slate-200/70">
        <div class="flex min-w-0 items-center gap-2">
          <span class="text-xs text-slate-400 tabular-nums" aria-hidden="true">{{ i + 1 }}</span>
          <span class="min-w-0 flex-1">
            <span class="text-sm font-medium text-slate-800" :data-step-name="fn">{{ name(fn) }}</span>
            <span v-if="stages[i] && 'value' in stages[i]!" class="ml-1.5 inline-flex max-w-full items-center gap-1 align-middle text-xs text-slate-500" data-step-result>
              <span aria-hidden="true">→</span><span class="sr-only">makes</span><ShownText wrap :value="(stages[i] as { value: string }).value" />
            </span>
          </span>
          <button type="button" data-step-action="earlier" :class="icon" :disabled="i === 0" :aria-label="`Move ${name(fn)} earlier`" title="Move earlier" @click="shift(i, -1)"><DesignerIcon name="up" class="size-3.5" /></button>
          <button type="button" data-step-action="later" :class="icon" :disabled="i === steps.length - 1" :aria-label="`Move ${name(fn)} later`" title="Move later" @click="shift(i, 1)"><DesignerIcon name="down" class="size-3.5" /></button>
          <button type="button" data-step-action="remove" :class="icon" :aria-label="`Remove ${name(fn)}`" title="Remove" @click="remove(i)"><DesignerIcon name="close" class="size-3.5" /></button>
        </div>
        <ul v-if="problems[i]?.length" class="flex flex-col gap-0.5 pb-1 text-xs text-red-700" data-step-problems>
          <li v-for="p in problems[i]" :key="p">{{ p }}</li>
        </ul>
      </li>
    </ol>

    <div v-if="choosing" class="mt-1.5 rounded-xl bg-white p-2 shadow-sm ring-1 ring-slate-200" data-operation-menu @keydown.esc.stop="cancel">
      <p class="px-1 text-xs font-medium text-slate-500">Adjust {{ what }}</p>
      <ul class="mt-1 flex flex-col gap-0.5" role="list">
        <li v-for="fn in offered" :key="fn">
          <button type="button" class="flex w-full min-w-0 items-start gap-2 rounded-lg px-2 py-1.5 text-left transition hover:bg-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :data-operation="fn" @click="add(fn)">
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-medium text-slate-900">{{ name(fn) }}</span>
              <span class="block text-xs text-slate-500">{{ operationWords(fn).description }}</span>
            </span>
            <span v-if="'value' in preview(fn)" class="mt-0.5 inline-flex max-w-[45%] min-w-0 shrink-0 items-start justify-end gap-1 text-xs text-slate-500">
              <span aria-hidden="true" class="mt-0.5">→</span><span class="sr-only">would make</span><ShownText wrap :value="(preview(fn) as { value: string }).value" />
            </span>
          </button>
        </li>
      </ul>
      <button type="button" class="link mt-1 px-1 text-xs" @click="cancel">Cancel</button>
    </div>
    <button
      v-else-if="offered.length"
      type="button"
      data-adjust
      class="mt-1 inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
      :aria-label="`Adjust ${label}${scope === 'result' ? ': the result' : ''}`"
      @click="choosing = true; focus('[data-operation-menu] [data-operation]')"
    >
      <DesignerIcon name="adjust" class="size-3.5" />{{ scope === 'result' ? 'Adjust the result' : scope === 'group' ? 'Adjust this group' : 'Adjust' }}
    </button>
  </div>
</template>
