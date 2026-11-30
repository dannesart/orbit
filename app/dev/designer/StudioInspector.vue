<script setup lang="ts">
// Mapping Studio (Phase 4.5B): the selected output place, in a focused floating inspector beside the
// trees, so the input and the output stay where they are while it's edited. The Output tree is for
// finding a place; this is for editing exactly that one, at any depth: the objects it's inside as a
// quiet breadcrumb (each selects that object), its own name as the title, then its editor
// (PropertyEditor), whose object properties are rows that select them in turn. Inside an object, a
// back arrow goes up to that object (the parent, not where you came from). The footer keeps what the
// whole value makes from the example in view beside Done while its parts are scrolled (result.ts):
// an example, never evidence of a run. The same width at
// any depth: nothing is indented for the objects around it. The draft is the Designer's, so opening,
// closing or moving between places never changes it. Where it floats is the Studio's choice.
import type { DefinitionRef, DefinitionVersion, PropertyPath } from '#shared/features/definitions'
import DefinitionsIcon from '../definitions/DefinitionsIcon.vue'
import DesignerIcon from './DesignerIcon.vue'
import NameText from './NameText.vue'
import PropertyEditor from './PropertyEditor.vue'
import ShownText from './ShownText.vue'
import { FLAT, READING } from './reading'
import { placeResult } from './result'
import { scopeAt } from './scope'
import type { TransformDraft } from './config'
import type { DraftReview, Example, FieldReview } from './preview'
import type { OutputNode } from './studio'

const props = defineProps<{
  /** The selected place, as the output tree has it. */
  node: OutputNode
  /** The top-level property it's in, as the review has it. */
  field: FieldReview
  draft: TransformDraft
  review: DraftReview
  input: DefinitionVersion
  example: Example
  output: DefinitionVersion
  label: (ref: DefinitionRef) => string
}>()
const emit = defineEmits<{ 'update:draft': [TransformDraft]; close: []; select: [path: PropertyPath] }>()
const typeWords: Record<string, string> = { string: 'Text', number: 'Number', boolean: 'Yes or no', object: 'Object' }
/** The objects the place is inside, outermost first, each by its own path. */
const crumbs = computed(() => props.node.path.slice(0, -1).map((name, i) => ({ name, path: props.node.path.slice(0, i + 1) })))
const where = computed(() => props.node.path.join(' › '))
/** The object the place is directly inside: where the back arrow goes. None at the top level. */
const parent = computed(() => crumbs.value.at(-1) ?? null)
const backButton = ref<HTMLButtonElement>()

// What the whole value makes from the example: for a value, not an object (whose properties are its rows).
const reading = inject(READING, ref(FLAT))
const result = computed(() => {
  if (props.field.state === 'unsupported' || props.node.type === 'object' || props.node.type === 'reference') return null
  const target = props.output.fields.find((f) => f.name === props.field.name)
  if (!target) return null
  const top = props.field.index >= 0 ? props.draft.properties[props.field.index]!.piece : null
  const scope = scopeAt(top, target, props.node.path.slice(1), reading.value.resolve)
  if (!scope.ok) return null
  return placeResult(scope.piece, props.node.path, props.review, props.input, props.example, reading.value)
})
/** Up to the parent. The arrow keeps focus while there's further up to go, so it can be pressed again. */
function back() {
  if (!parent.value) return
  emit('select', parent.value.path)
  nextTick(() => nextTick(() => backButton.value?.focus({ preventScroll: true })))
}
</script>

<template>
  <aside id="studio-inspector" :aria-label="`${where}: how it’s made`" class="flex min-w-0 flex-col overflow-hidden bg-white" data-studio-inspector @keydown.escape.stop="emit('close')">
    <header class="flex items-start gap-3 border-b border-slate-100 px-5 py-4">
      <button v-if="parent" ref="backButton" type="button" class="-ml-2 grid size-8 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :aria-label="`Back to ${parent.name}`" :title="`Back to ${parent.name}`" :data-inspector-back="parent.path.join(' › ')" @click="back">
        <DesignerIcon name="back" class="size-4" />
      </button>
      <div class="min-w-0 flex-1">
        <!-- Where it is: the objects it's inside, each one selectable -->
        <nav v-if="crumbs.length" aria-label="Where it is" class="mb-1">
          <ol class="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-slate-500" data-inspector-breadcrumb>
            <li v-for="c in crumbs" :key="c.path.join(' › ')" class="flex min-w-0 items-center gap-1">
              <button type="button" class="max-w-full rounded font-mono [overflow-wrap:anywhere] text-left hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :aria-label="`Go to ${c.path.join(' › ')}`" :data-crumb="c.path.join(' › ')" @click="emit('select', c.path)"><NameText :name="c.name" /></button>
              <span aria-hidden="true" class="text-slate-300">›</span>
            </li>
          </ol>
        </nav>
        <h2 class="font-mono text-base font-semibold [overflow-wrap:anywhere] text-slate-900" data-inspector-title><NameText :name="node.name" /></h2>
        <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
          <span v-if="node.type === 'reference'" class="flex items-center gap-1"><DefinitionsIcon name="reference" class="size-3 text-accent-500" />{{ label(node.definition!) }}</span>
          <span v-else>{{ typeWords[node.type] }}</span>
          <span>{{ node.optional ? 'Optional' : 'Required' }}</span>
        </p>
      </div>
      <button type="button" class="grid size-8 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" aria-label="Close" data-inspector-close @click="emit('close')">
        <DesignerIcon name="close" class="size-4" />
      </button>
    </header>
    <div class="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-4" data-inspector-body>
      <p v-if="field.state === 'unsupported'" class="text-sm text-slate-600" data-unsupported-property>This Transform version can’t make {{ field.name }}.</p>
      <PropertyEditor v-else :key="where" :output="output" :draft="draft" :field="field" :review="review" :input="input" :example="example" :path="node.path" :node="node" @update:draft="emit('update:draft', $event)" @select="emit('select', $event)" />
    </div>
    <footer class="flex items-center gap-3 border-t border-slate-100 px-5 py-3">
      <!-- The whole value, from the example: in view while its parts scroll. An example, not a run. -->
      <div v-if="result" class="flex min-w-0 flex-1 flex-col gap-0.5" role="status" aria-live="polite" :data-inspector-result="result.kind" title="What the draft makes from the example. Nothing is run.">
        <span class="text-xs text-slate-500">Example result</span>
        <span v-if="result.kind === 'value' && result.value === ''" class="text-sm text-slate-700">Empty text</span>
        <span v-else-if="result.kind === 'value'" class="block max-h-14 min-w-0 overflow-y-auto" data-result-value><ShownText :value="result.value" wrap /></span>
        <span v-else-if="result.kind === 'absent'" class="line-clamp-2 text-sm [overflow-wrap:anywhere] text-slate-600" :title="`The example has no ${result.what.join(', ')}, so it’s left out.`">Absent: the example has no {{ result.what.join(', ') }}</span>
        <span v-else-if="result.kind === 'no_example'" class="line-clamp-2 text-sm [overflow-wrap:anywhere] text-slate-600" :title="result.why">No example to show{{ result.why ? `: ${result.why}` : '' }}</span>
        <span v-else-if="result.kind === 'invalid'" class="line-clamp-2 text-sm [overflow-wrap:anywhere] text-red-700" :title="result.why">None: {{ result.why || 'the expression has a problem' }}</span>
        <span v-else-if="result.kind === 'not_set'" class="text-sm text-slate-600">None yet: nothing makes it</span>
        <span v-else class="text-sm text-slate-600">An object</span>
      </div>
      <button type="button" class="ml-auto shrink-0 rounded-full px-4 py-1.5 text-sm font-medium text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" data-editor-done @click="emit('close')">Done</button>
    </footer>
  </aside>
</template>
