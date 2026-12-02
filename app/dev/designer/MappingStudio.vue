<script setup lang="ts">
// Mapping Studio (Phase 4.5A, experimental): the Transform's Mapping in a view of its own, the way
// Definition Studio gives a Definition one. The Designer shows what happens; this shows how
// information changes. One editor in three segments, moved between freely:
//
//   General  top to bottom: the input the Mapping reads (read-only, beside what reaches the step),
//            what to create, and the output's structure; the Feature version in a line below
//   Mapping  the input contract and the output contract side by side, staying where they are; an
//            output property opens the editor for exactly that place, at any depth, in a floating
//            inspector beside them (Phase 4.5B): the objects it's inside as a breadcrumb, a built
//            object's own properties as rows that select them; the tree follows the selection. On narrow screens, one contract at a time, Output first. At any size:
//            nested objects and references start folded (a selected property opens the input it
//            reads); a large model can be searched by name or path; and the lines are calm until a
//            property is selected (its own lit, the rest quieter, none hidden; all on demand)
//   Preview  the example input and what the draft would make from it (not executed), beside the
//            applied Mapping's preview and what actually ran (evidence)
//
// The same draft, review, preview and Apply as the Designer's inspector: opening,
// leaving or moving between segments changes nothing. Apply and Cancel are always in view.
import type { DefinitionRef, DefinitionVersion, PropertyPath } from '#shared/features/definitions'
import type { Step } from '../features/experiment'
import StructureEditor from './StructureEditor.vue'
import StudioConnections from './StudioConnections.vue'
import StudioInspector from './StudioInspector.vue'
import StudioInputTree from './StudioInputTree.vue'
import StudioOutputTree from './StudioOutputTree.vue'
import StudioPreview from './StudioPreview.vue'
import StudioStatusBar from './StudioStatusBar.vue'
import UnsupportedNotice from './UnsupportedNotice.vue'
import { type ApplyAssessment, type Configuration, type Plan, type RunRecord, type TransformDraft, canApply, inputOf, labelOf } from './config'
import type { DraftReview, Example, OutputPreview } from './preview'
import { FLAT, READING } from './reading'
import DesignerIcon from './DesignerIcon.vue'
import { type AppliedPreview, type IncomingView, type StudioItem, type StudioOpening, ancestorsOf, connections, findInOutput, findInTree, findNode, inputTree, isWithin, outputTree, revealFor, studioStatus } from './studio'
import { fromPiece } from './parts'
import { describeSource } from './summary'

const props = defineProps<{
  draft: TransformDraft
  config: Configuration
  target: { definition: DefinitionVersion; label: string; isNew: boolean }
  plan: Plan
  structure: readonly string[]
  review: DraftReview
  output: OutputPreview
  example: Example
  input: DefinitionVersion
  canUndo: boolean
  boundary: readonly string[]
  /** Whether the draft may be applied, and why not: the authoritative assessment. */
  assessment: ApplyAssessment
  /** The exact Transform version the step invokes, in words. */
  feature: string
  applied: AppliedPreview | null
  step: Step
  stale: boolean
  runNumber: number
  runs: readonly RunRecord[]
  /** What reaches the Transform along its connections, beside what the Mapping reads (General). */
  incoming: IncomingView
  /** The Record whose data the examples come from (the Designer's selected Record), by name. */
  exampleRecord?: string
  /** Where it opens (the Designer's inspector asks for a segment, or a property's editor); Mapping otherwise. */
  start?: StudioOpening | null
}>()
const emit = defineEmits<{ 'update:draft': [TransformDraft]; apply: []; cancel: []; undo: []; back: []; configure: [] }>()

type Segment = StudioOpening['segment']
const SEGMENTS: Segment[] = ['general', 'mapping', 'preview']
const LABELS: Record<Segment, string> = { general: 'General', mapping: 'Mapping', preview: 'Preview' }
const segment = ref<Segment>(props.start?.segment ?? 'mapping')

const reading = inject(READING, ref(FLAT))
const label = (ref: DefinitionRef) => labelOf(props.config, ref)
const versionWords = (ref: DefinitionRef) => `${reading.value.resolve(ref)?.name ?? ref.id} · v${ref.version}`
const inputs = computed(() => inputTree(props.input, reading.value))
const outputs = computed(() => outputTree(props.target.definition, props.draft.properties, props.review, reading.value.resolve))
const mapped = computed(() => props.review.fields.filter((f) => f.state === 'set').length)
const needed = computed(() => props.review.fields.filter((f) => f.state !== 'left_out' && f.state !== 'unsupported').length)

// --- The selected output property, in the inspector ---
// The trees never change shape while a property is edited: the inspector floats beside them. Its
// editor is exactly the selected place's, at any depth, always as part of its top-level property.
// Opened at a property (from a row in the Designer's inspector): its editor is open from the start.
const startAt = props.start?.segment === 'mapping' ? props.start.property : undefined
const selected = ref<PropertyPath | null>(startAt && outputs.value.some((o) => o.name === startAt) ? [startAt] : null)

// --- Looking at a large model: folding, searching, and how loudly lines are drawn ---
// All presentation state, kept while properties are selected and edited: none of it is the draft.
/** The output's built objects shown open, by path (they start folded). */
const expandedOut = ref<ReadonlySet<string>>(new Set())
function foldOut(key: string) {
  const next = new Set(expandedOut.value)
  if (!next.delete(key)) next.add(key)
  expandedOut.value = next
}
/** Selecting a place inside a folded object opens what leads to it. */
watch(selected, (path) => {
  if (!path || path.length < 2) return
  const missing = ancestorsOf(path).filter((k) => !expandedOut.value.has(k))
  if (missing.length) expandedOut.value = new Set([...expandedOut.value, ...missing])
}, { immediate: true })
const query = ref('')
const searching = computed(() => query.value.trim().length > 0)
/** A model large enough to need finding things in. */
const large = computed(() => inputs.value.length > 12 || outputs.value.length > 12)
const shownInputs = computed(() => findInTree(inputs.value, query.value))
const shownOutputs = computed(() => findInOutput(outputs.value, query.value))
/** Every line at full strength, instead of calm (presentation only). */
const allLines = ref(false)
const editing = computed(() => selected.value?.[0] ?? null)
/** The top-level property the selected place is in, as the review has it. */
const field = computed(() => props.review.fields.find((f) => f.name === editing.value) ?? null)
/** The selected place itself, as the output tree has it. */
const node = computed(() => (selected.value ? findNode(outputs.value, selected.value) : null))
const samePath = (a: PropertyPath | null, b: PropertyPath) => !!a && a.join(' › ') === b.join(' › ')
/** Selecting a row: the inspector, at that place. Selecting it again closes it. */
function open(path: PropertyPath) {
  if (samePath(selected.value, path)) return close()
  selected.value = path
  nextTick(() => focusAt(path))
}
/** Moving to another place from within the inspector (a breadcrumb, a property's row): the same selection as the tree's. */
function select(path: PropertyPath) {
  if (samePath(selected.value, path)) return
  selected.value = path
  nextTick(() => {
    focusAt(path)
    // Beside the trees, the selected row is brought into view (on phones the editor covers them)
    if (window.matchMedia('(min-width: 64rem)').matches) document.querySelector<HTMLElement>(`[data-output-row="${CSS.escape(path.join(' › '))}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
}
/** The inspector's first control at a place: where editing it starts, from the top. */
function focusAt(_path: PropertyPath) {
  const body = document.querySelector<HTMLElement>('[data-studio-inspector] [data-inspector-body]')
  if (!body) return
  body.scrollTop = 0
  body.querySelector<HTMLElement>('button, select, input')?.focus({ preventScroll: true })
}
/** Closing the inspector: focus goes back to the row it was opened from. */
function close() {
  const at = selected.value
  selected.value = null
  if (at) nextTick(() => document.querySelector<HTMLElement>(`[data-output-row="${CSS.escape(at.join(' › '))}"]`)?.focus())
}
// A place that's no longer part of the output (the output changed in General, or the object it was
// in isn't built any more) gives way to the nearest object around it that still is, or closes.
watch(outputs, (nodes) => {
  const at = selected.value
  if (!at || findNode(nodes, at)) return
  let up = at.slice(0, -1)
  while (up.length && !findNode(nodes, up)) up = up.slice(0, -1)
  selected.value = up.length ? up : null
})

/** Every dependency the draft has; those of the selected property (and inside it) are lit. */
const links = computed(() => connections(outputs.value, inputs.value))
const lit = computed(() => (selected.value ? links.value.filter((c) => isWithin(c.to, selected.value!)) : []))
/** What the selected property reads, pointed out in the input, and the objects to open so it can be seen. */
const reads = computed(() => new Set(lit.value.map((c) => JSON.stringify(c.from))))
const reveal = computed(() => revealFor(lit.value))

// --- Narrow screens: one tree at a time, Output first (it's where editing happens) ---
type Pane = 'output' | 'input'
const pane = ref<Pane>('output')

// --- Where the draft stands: the domain's checks, in one word, and what to do on demand ---
const status = computed(() => studioStatus(props.assessment))
/** Going to something to do: its place in the output (opened in the inspector), or General. */
function go(item: StudioItem) {
  if (item.where === 'general') return (segment.value = 'general')
  segment.value = 'mapping'
  pane.value = 'output'
  if (item.at && !samePath(selected.value, item.at)) open(item.at)
}

// --- Moving between segments: arrow keys within the tab list ---
const tabs = ref<HTMLElement>()
function onTabKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  segment.value = SEGMENTS[(SEGMENTS.indexOf(segment.value) + step + SEGMENTS.length) % SEGMENTS.length]!
  nextTick(() => tabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}
const heading = ref<HTMLElement>()
// Opened at a property: its editor's first control has focus (as if the row had been selected). Otherwise the heading.
onMounted(() => (selected.value ? focusAt(selected.value) : heading.value?.focus()))
const tab = 'rounded-full px-4 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
const panel = 'rounded-3xl bg-white p-5 ring-1 ring-slate-200/80 sm:p-6'
</script>

<template>
  <section class="flex min-h-[calc(100dvh-3rem)] flex-col rounded-3xl border border-slate-200/80 bg-white shadow-sm sm:min-h-[calc(100dvh-3.5rem)] lg:min-h-[calc(100dvh-4rem)]" aria-labelledby="studio-heading" data-mapping-studio @keydown.escape="close">
    <!-- What's being edited: always in view -->
    <div class="flex flex-wrap items-center gap-x-3 gap-y-3 border-b border-slate-100 px-5 py-4 sm:px-6">
      <button type="button" class="link mr-1 text-sm" data-studio-back @click="emit('back')">‹ Designer</button>
      <div class="flex min-w-0 flex-1 basis-64 items-center gap-3">
        <span class="flex h-7 min-w-7 items-center justify-center rounded-full bg-accent-600 px-2 text-xs font-semibold text-white" aria-hidden="true">2</span>
        <div class="min-w-0">
          <h1 id="studio-heading" ref="heading" tabindex="-1" class="truncate text-base leading-tight font-semibold text-slate-900 outline-none">Mapping</h1>
          <p class="truncate text-xs text-slate-500" data-studio-contracts>{{ assessment.from.label }} → {{ target.label }}<template v-if="plan.changes"> · <span class="font-medium text-amber-700">unapplied changes</span></template></p>
          <!-- Where the examples come from: the Designer's Record (chosen there), or why there are none -->
          <p v-if="'data' in example" class="truncate text-xs text-slate-500" :title="`Examples come from ${exampleRecord ?? 'the selected Record'}. Choose another Record in the Designer.`" data-example-source>Examples from {{ exampleRecord ?? 'the selected Record' }}</p>
          <p v-else class="truncate text-xs text-slate-500" :title="example.problem" data-example-source="none">No example from {{ exampleRecord ?? 'the selected Record' }}<span class="sr-only">: {{ example.problem }}</span></p>
        </div>
      </div>
      <div ref="tabs" class="flex w-full rounded-full bg-slate-100 p-1 sm:w-auto" role="tablist" aria-label="What you’re looking at" @keydown="onTabKey">
        <button
          v-for="s in SEGMENTS"
          :id="`studio-segment-${s}`"
          :key="s"
          type="button"
          role="tab"
          :aria-selected="segment === s"
          aria-controls="studio-panel"
          :tabindex="segment === s ? 0 : -1"
          :data-studio-segment="s"
          :class="[tab, 'flex-1 sm:flex-none', segment === s ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
          @click="segment = s"
        >
          {{ LABELS[s] }}
        </button>
      </div>
    </div>

    <div id="studio-panel" role="tabpanel" :aria-labelledby="`studio-segment-${segment}`" class="flex-1 bg-slate-50/60 px-4 py-6 sm:px-6">
      <UnsupportedNotice v-if="review.unsupported" class="mb-5" :text="review.unsupported" />

      <!-- General: Input, then what to create and its structure; the Feature version and what's applied, in a line -->
      <div v-if="segment === 'general'" class="mx-auto flex max-w-3xl flex-col">
        <StructureEditor :draft="draft" :config="config" :target="target" :structure="structure" :review="review" :input="input" :incoming="incoming" :input-unresolved="assessment.from.kind === 'unresolved'" @update:draft="emit('update:draft', $event)" @configure="emit('configure')" />
        <p class="mt-4 flex flex-wrap justify-center gap-x-2 gap-y-1 text-xs text-slate-500" data-studio-feature>
          <span :title="'The exact version the Transform step pins. Any version that accepts the Mapping can invoke it.'">Invoked by {{ feature }}</span>
          <span aria-hidden="true">·</span>
          <span :class="review.unsupported || boundary.length ? 'text-red-700' : ''">
            <template v-if="review.unsupported">can’t take these contracts</template>
            <template v-else-if="boundary.length">wouldn’t accept this Mapping: {{ boundary[0] }}</template>
            <template v-else>takes these contracts</template>
          </span>
          <span aria-hidden="true">·</span>
          <span v-if="config.mapping && config.output">Applied: Mapping v{{ config.mapping.version }} · {{ label(config.output) }}</span>
          <span v-else data-not-configured>Nothing applied yet</span>
        </p>
      </div>

      <!-- Mapping: the input and the output, side by side, and the selected property beside them -->
      <div v-else-if="segment === 'mapping'" class="flex items-start gap-6">
        <div class="min-w-0 flex-1" data-studio-trees>
          <!-- A large model: find a property by name or path, in both contracts -->
          <label v-if="large" class="relative mb-4 block">
            <span class="sr-only">Find a property in the input or the output</span>
            <input v-model="query" type="search" autocomplete="off" spellcheck="false" placeholder="Find a property (name or path)" class="w-full rounded-2xl border border-slate-200 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 shadow-xs outline-none transition focus:border-accent-500 focus:ring-2 focus:ring-accent-100" data-mapping-search>
            <svg class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="7" cy="7" r="4.25" /><path d="m10.25 10.25 3 3" stroke-linecap="round" /></svg>
          </label>
          <!-- Narrow screens: one tree at a time, Output first -->
          <div class="mb-4 flex rounded-full bg-slate-200/60 p-1 lg:hidden" role="tablist" aria-label="Which contract" data-studio-pane-switch>
            <button
              v-for="p in (['output', 'input'] as const)"
              :key="p"
              type="button"
              role="tab"
              :aria-selected="pane === p"
              :data-studio-pane="p"
              :class="[tab, 'flex-1', pane === p ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600']"
              @click="pane = p"
            >
              {{ p === 'output' ? 'Output' : 'Input' }}
            </button>
          </div>
          <div class="relative grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(4rem,7rem)_minmax(0,1fr)] lg:gap-0" data-studio-workspace>
            <section :class="[panel, 'lg:col-start-1 lg:row-start-1', pane === 'input' ? '' : 'max-lg:hidden']" aria-labelledby="studio-input-heading" data-studio-input>
              <div class="mb-3 flex flex-wrap items-baseline gap-x-2" data-input-root>
                <h2 id="studio-input-heading" class="text-sm font-semibold text-slate-900">Input</h2>
                <span class="text-xs text-slate-500">{{ assessment.from.label }}</span>
              </div>
              <StudioInputTree :key="searching ? 'found' : 'all'" :nodes="shownInputs" :label="versionWords" :highlight="reads" collapsed :open-all="searching" :reveal="reveal" />
              <p v-if="searching && !shownInputs.length" class="text-sm text-slate-500">Nothing in the input by that name.</p>
              <p v-if="!inputs.length" class="text-sm text-slate-500" :data-input-empty="assessment.from.kind">{{ assessment.from.kind === 'none' ? 'Nothing known reaches the Transform yet. Connect a step into it.' : assessment.from.kind === 'unresolved' ? 'It can’t be found here.' : 'It has no properties.' }}</p>
            </section>

            <section :class="[panel, 'lg:col-start-3 lg:row-start-1', pane === 'output' ? '' : 'max-lg:hidden']" aria-labelledby="studio-output-heading" data-studio-output>
              <div class="mb-2 flex flex-wrap items-baseline gap-x-2">
                <h2 id="studio-output-heading" class="text-sm font-semibold text-slate-900">Output</h2>
                <span class="text-xs text-slate-500">{{ target.label }}</span>
                <span class="ml-auto shrink-0 text-xs text-slate-500" :aria-label="`${mapped} of ${needed} mapped`">{{ mapped }}/{{ needed }}</span>
              </div>
              <StudioOutputTree :nodes="shownOutputs" :label="versionWords" :selected="selected" :expanded="expandedOut" :open-all="searching" class="-mx-2" @open="open" @fold="foldOut" />
              <p v-if="searching && !shownOutputs.length" class="text-sm text-slate-500">Nothing in the output by that name.</p>
              <p v-if="!outputs.length" class="text-sm text-slate-500" :data-output-empty="assessment.target.kind">
                <template v-if="assessment.target.kind === 'none'">Nothing to map yet: choose what it creates in <button type="button" class="link" data-go-general @click="segment = 'general'">General</button>.</template>
                <template v-else>{{ assessment.target.kind === 'unresolved' ? 'The output Definition version can’t be found here.' : 'The output has no properties yet. Add some in General.' }}</template>
              </p>
          <div v-if="review.extras.length" class="mt-4 rounded-2xl bg-amber-50/70 p-3 text-sm ring-1 ring-amber-200" data-studio-extras>
            <p class="font-medium text-slate-900">{{ review.extras.length === 1 ? 'One mapping has' : `${review.extras.length} mappings have` }} no property to fill</p>
            <ul class="mt-1 flex flex-col gap-1">
              <li v-for="x in review.extras" :key="x.index" class="text-xs text-amber-800"><span class="font-mono">{{ draft.properties[x.index]!.name || 'Unnamed' }}</span>: {{ x.reason }}</li>
            </ul>
            <button type="button" class="link mt-2 text-xs" @click="segment = 'general'">Review in General</button>
          </div>
          <details v-if="draft.aside?.length" class="mt-3 text-xs text-slate-500">
            <summary class="cursor-pointer">{{ draft.aside.length === 1 ? 'One earlier mapping is' : `${draft.aside.length} earlier mappings are` }} set aside</summary>
            <p class="mt-1">They don’t fit {{ target.label }}, so they aren’t part of this draft. They come back if you choose a Definition they fit again.</p>
            <ul class="mt-1"><li v-for="(p, i) in draft.aside" :key="i" class="font-mono">{{ p.name || 'Unnamed' }} ← {{ describeSource(fromPiece(p.piece)) }}</li></ul>
          </details>
            </section>
            <StudioConnections :connections="links" :selected="selected" :all="allLines" />
          </div>
          <!-- What the lines mean: only where they're drawn -->
          <p v-if="links.length" class="mt-3 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-xs text-slate-400 max-lg:hidden" data-connections-legend>
            <span class="flex items-center gap-1.5"><svg width="22" height="6" aria-hidden="true"><path d="M1 3h20" stroke="currentColor" stroke-width="1.5" /></svg>Value</span>
            <span class="flex items-center gap-1.5"><svg width="22" height="6" aria-hidden="true"><path d="M1 3h20" stroke="currentColor" stroke-width="3" stroke-linecap="round" /></svg>Copied whole</span>
            <span class="flex items-center gap-1.5"><svg width="22" height="6" aria-hidden="true"><path d="M1 3h20" stroke="currentColor" stroke-width="1.5" stroke-dasharray="5 4" /></svg>Built when present</span>
            <!-- Many lines: calm until a property is selected; every line at full strength on demand -->
            <button
              v-if="links.length > 12"
              type="button"
              class="grid size-7 place-items-center rounded-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="allLines ? 'bg-accent-50 text-accent-700' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'"
              :aria-pressed="allLines"
              :aria-label="`Show all ${links.length} connections at full strength`"
              :title="`Show all ${links.length} connections`"
              data-all-connections
              @click="allLines = !allLines"
            >
              <DesignerIcon name="eye" class="size-4" />
            </button>
          </p>
        </div>

        <!-- The selected property: docked beside the trees on very wide screens, floating over the output below that, a sheet on phones -->
        <StudioInspector
          v-if="node && field"
          class="fixed inset-0 z-50 animate-rise lg:inset-auto lg:top-4 lg:right-4 lg:bottom-auto lg:max-h-[calc(100dvh-8rem)] lg:w-[26rem] lg:rounded-3xl lg:border lg:border-slate-200/80 lg:shadow-xl lg:shadow-slate-900/10 xl:sticky xl:top-4 xl:right-auto xl:z-20 xl:max-h-[calc(100dvh-14rem)] xl:shrink-0"
          data-floating-surface
          :node="node"
          :field="field"
          :draft="draft"
          :review="review"
          :input="input"
          :example="example"
          :output="target.definition"
          :label="versionWords"
          @update:draft="emit('update:draft', $event)"
          @close="close"
          @select="select"
        />
        <p v-else class="sticky top-4 hidden w-[26rem] shrink-0 rounded-3xl border border-dashed border-slate-200 p-6 text-center text-sm text-slate-500 xl:block" data-inspector-placeholder>Select an output property to choose how it’s made.</p>
      </div>

      <!-- Preview: the example, and what would be made from it -->
      <StudioPreview
        v-else
        :draft="draft"
        :config="config"
        :target="target"
        :review="review"
        :output="output"
        :example="example"
        :input="input"
        :input-label="assessment.from.label"
        :applied="applied"
        :step="step"
        :stale="stale"
        :run-number="runNumber"
        :runs="runs"
      />
    </div>

    <!-- Where the draft stands, with Apply and Cancel, in every segment -->
    <div class="sticky bottom-0 z-30 rounded-b-3xl border-t border-slate-100 bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
      <StudioStatusBar :status="status" :plan="plan" :config="config" :draft="draft" :can-undo="canUndo" :applicable="canApply(assessment)" @apply="emit('apply')" @cancel="emit('cancel')" @undo="emit('undo')" @go="go" />
    </div>
  </section>
</template>
