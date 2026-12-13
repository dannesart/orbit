<!--
  What the Mapping builds from: the supporting panel beside the output. It follows what's being edited.
  While a value is being chosen (a pick target), the input's values that fit it come first, each a
  press away; what the selected property already uses is highlighted. Below, always: all of what it
  reads, searchable, in Definition Studio's tree language (ReadsTree), with "Use" on values that fit.
  What it reads, and what arrives at the step, are at its top (the `header` slot). The values that fit
  sit under the open property's name, on a quiet tint; all of the input is folded while they're
  offered (a press opens it).
-->
<script setup lang="ts">
import { type DefinitionRef, refOf } from '#shared/features/definitions'
import { notGuaranteed, readablePaths } from '#shared/features/mappings'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import StepIcon from '~/workflows/StepIcon.vue'
import { STUDIO, absenceWords, typeWords } from './context'
import type { PickTarget } from './context'
import ReadsTree from './ReadsTree.vue'
import { type InputNode, findInTree } from './trees'

const props = defineProps<{
  nodes: readonly InputNode[]
  label: (ref: DefinitionRef) => string
  highlight: ReadonlySet<string>
  reveal: ReadonlySet<string>
  target: PickTarget | null
  /** What the selected property is, in words, while one is selected. */
  selected: string | null
  /** Shown over the output on narrow screens: it can be closed there. */
  closable?: boolean
}>()
const emit = defineEmits<{ close: [] }>()
const ctx = inject(STUDIO)!

const inputName = computed(() => (ctx.input.value ? ctx.label(refOf(ctx.input.value)) : ''))
const fitting = computed(() => {
  const t = props.target
  if (!t || !ctx.input.value) return []
  return readablePaths(ctx.input.value, ctx.resolve)
    .filter((r) => !t.need || r.type === t.need)
    .map((r) => ({ ...r, absence: absenceWords(notGuaranteed(r.optional, t.guaranteed?.value ?? [])) }))
})
const needWords: Record<string, string> = { string: 'text', number: 'numbers', boolean: 'yes-or-no values' }
const query = ref('')
const shown = computed(() => findInTree(props.nodes, query.value))
const option = 'group flex w-full min-w-0 items-center gap-2 rounded-xl bg-white px-3 py-2 text-left text-sm ring-1 ring-slate-200/70 transition hover:ring-accent-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
/**
 * All of what it reads: folded while the values that fit are offered above (they're usually enough),
 * open otherwise; opening or closing it is the person's, and stays so.
 */
const treeChoice = ref<boolean | null>(null)
const treeOpen = computed(() => treeChoice.value ?? !(props.target && fitting.value.length))

const key = (p: readonly string[]) => JSON.stringify(p)
</script>

<template>
  <section class="flex h-full min-h-0 min-w-0 flex-col" aria-labelledby="studio-source" data-source-panel @keydown.escape.stop="closable && emit('close')">
    <header class="flex items-start gap-2 border-b border-slate-100 px-4 pt-4 pb-3">
      <div class="min-w-0 flex-1">
        <h2 id="studio-source" class="text-xs font-medium text-slate-500">Built from</h2>
        <slot name="header" />
      </div>
      <button v-if="closable" type="button" class="btn-icon btn-sm shrink-0 rounded-full lg:hidden" aria-label="Close what it reads" data-source-close @click="emit('close')">
        <StepIcon name="close" class="size-4" />
      </button>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <!-- For what's being chosen now: the values that fit, first -->
      <!-- For the open property: its name, then what fits it (a quiet tint: the open property stays the focus) -->
      <div v-if="target && ctx.input.value" class="m-3 rounded-2xl bg-accent-50/50 p-2" data-source-for>
        <p class="flex flex-wrap items-baseline gap-x-1.5 px-1.5 pt-0.5 text-xs text-slate-500">
          <span class="font-mono text-sm font-semibold text-accent-700">{{ target.what }}</span>
          <span v-if="target.need">{{ typeWords[target.need] }}</span>
        </p>
        <ul v-if="fitting.length" class="mt-2 flex flex-col gap-1" data-source-fitting>
          <li v-for="v in fitting" :key="key(v.path)">
            <button type="button" :class="option" :data-source-value="v.path.join(' › ')" :aria-label="`Use ${v.path.join(' › ')} for ${target.what}${v.absence ? `, ${v.absence}` : ''}`" @click="target.pick(v.path)">
              <span class="min-w-0 flex-1">
                <span class="flex flex-wrap items-baseline gap-x-1 font-mono font-medium text-slate-900 [overflow-wrap:anywhere]">
                  <template v-for="(name, i) in v.path" :key="i"><span v-if="i" aria-hidden="true" class="text-slate-400">›</span><span>{{ name }}</span></template>
                </span>
                <span v-if="v.absence" class="block text-xs text-amber-700">{{ v.absence }}</span>
              </span>
              <span class="shrink-0 text-xs font-medium text-accent-700 opacity-60 transition group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true">Use</span>
            </button>
          </li>
        </ul>
        <p v-else class="mt-1.5 px-1.5 pb-1 text-sm text-slate-600" data-source-none>
          Nothing in {{ inputName }} is {{ target.need ? needWords[target.need] ?? typeWords[target.need] : 'a value' }}, and {{ ctx.feature }} uses values as they are, without converting them.
        </p>
      </div>
      <p v-else-if="selected && highlight.size" class="px-4 pt-3 text-xs text-slate-500" data-source-selected>
        What <span class="font-mono text-accent-700">{{ selected }}</span> uses is highlighted.
      </p>

      <!-- All of what it reads -->
      <div class="px-2 pt-2 pb-4">
        <button type="button" class="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-slate-500 transition hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :aria-expanded="treeOpen" data-source-all @click="treeChoice = !treeOpen">
          <DefinitionsIcon name="chevron" class="size-3 transition-transform" :class="{ 'rotate-90': treeOpen }" />
          All of {{ inputName || 'what it reads' }}
        </button>
        <template v-if="treeOpen">
        <input v-if="nodes.length > 6" v-model="query" type="search" class="field-sm mx-2 mt-2 w-[calc(100%-1rem)]" placeholder="Find in what it reads" aria-label="Find a property in what it reads" autocomplete="off" spellcheck="false" data-source-search>
        <div class="mt-1">
          <ReadsTree :key="query ? 'found' : 'all'" :nodes="shown" :label="label" :highlight="highlight" :reveal="reveal" :open-all="!!query" :target="target" />
        </div>
        <p v-if="query && !shown.length" class="px-2 text-sm text-slate-500">Nothing in the input by that name.</p>
        <p v-if="!ctx.input.value" class="px-2 py-1 text-sm text-slate-500">Choose what it reads, above.</p>
        <p v-else-if="!nodes.length" class="px-2 py-1 text-sm text-slate-500">It has no properties.</p>
        </template>
      </div>
    </div>
  </section>
</template>
