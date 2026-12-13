<!--
  What the Mapping builds: the output contract, the main surface of Mapping Studio. Every property reads
  the same way: a quiet state mark (with its words for screen readers), its name, its type (a reference
  by its exact version) and whether it's optional; below, how it's made, or that it needs a value.
  Pressing a property opens it right there, with how it's made beneath it (the `editor` slot: the
  existing editors, unchanged); pressing it again closes it. A built object's own properties follow it,
  indented, and fold away with their own control. States are the shared assessment's (trees.ts).
  Adapted from the approved experiment's StudioOutputTree (d166c65).
-->
<script setup lang="ts">
import type { DefinitionRef, PropertyPath } from '#shared/features/definitions'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import NameText from '~/definitions/NameText.vue'
import BuildsTree from './BuildsTree.vue'
import { typeWords } from './context'
import { PLACE_MARK } from './marks'
import { type OutputNode, pathKey, samePath } from './trees'

const props = withDefaults(defineProps<{
  nodes: readonly OutputNode[]
  label: (ref: DefinitionRef) => string
  selected?: PropertyPath | null
  /** Built objects shown open, by key. */
  expanded: ReadonlySet<string>
  openAll?: boolean
  level?: number
}>(), { selected: null, openAll: false, level: 1 })
const emit = defineEmits<{ open: [path: PropertyPath]; fold: [key: string] }>()
defineSlots<{ editor(props: { node: OutputNode }): unknown }>()
const isOpen = (n: OutputNode) => props.openAll || props.expanded.has(pathKey(n.path))
const isSelected = (n: OutputNode) => samePath(props.selected, n.path)
const howWords = (n: OutputNode) => (n.how.kind !== 'none' ? n.how.words : n.optional ? 'Left out' : 'Needs a value')
const howDetail = (n: OutputNode) => (n.how.kind === 'value' ? n.how.detail : howWords(n))
</script>

<template>
  <ul class="flex flex-col divide-y divide-slate-100" :data-builds-level="level">
    <li v-for="n in nodes" :key="n.name" class="py-1" :data-builds-node="n.path.join(' › ')" :data-state="n.state">
      <!-- The open property: an accent border, and the focus of the page -->
      <div class="rounded-2xl transition" :class="isSelected(n) ? 'relative z-[1] bg-white shadow-[0_10px_30px_-14px_rgb(219_39_119/0.35)] ring-2 ring-accent-400' : ''" :data-builds-open="isSelected(n) || undefined">
        <div class="flex items-start">
          <button
            v-if="n.children.length"
            type="button"
            class="mt-3.5 ml-1 grid size-6 shrink-0 place-items-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :aria-expanded="isOpen(n)"
            :aria-label="`${isOpen(n) ? 'Hide' : 'Show'} the properties built in ${n.name}`"
            data-builds-fold
            @click="emit('fold', pathKey(n.path))"
          >
            <DefinitionsIcon name="chevron" class="size-3 transition-transform" :class="{ 'rotate-90': isOpen(n) }" />
          </button>
          <span v-else class="w-7 shrink-0" aria-hidden="true" />
          <button
            type="button"
            class="group flex min-w-0 flex-1 items-start gap-3 rounded-2xl px-3 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset"
            :class="isSelected(n) ? '' : 'hover:bg-slate-50'"
            :aria-expanded="isSelected(n)"
            :aria-label="`${n.path.join(' › ')}, ${PLACE_MARK[n.state].words}: ${howDetail(n)}.${n.problems.length ? ` ${n.problems[0]}` : ''}`"
            :data-builds-row="n.path.join(' › ')"
            @click="emit('open', n.path)"
          >
            <span aria-hidden="true" class="mt-0.5 w-3 shrink-0 text-center text-sm font-semibold" :class="PLACE_MARK[n.state].tone">{{ PLACE_MARK[n.state].mark }}</span>
            <span class="min-w-0 flex-1">
              <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <span class="max-w-full shrink-0 font-mono text-[0.95rem] font-semibold [overflow-wrap:anywhere]" :class="isSelected(n) ? 'text-accent-700' : 'text-slate-900'"><NameText :name="n.name" /></span>
                <span v-if="n.type === 'reference'" class="flex min-w-0 items-center gap-1 text-xs text-slate-500"><DefinitionsIcon name="reference" class="size-3 shrink-0 text-accent-500" />{{ label(n.definition!) }}</span>
                <span v-else class="text-xs text-slate-400">{{ typeWords[n.type] }}</span>
                <span v-if="n.optional" class="shrink-0 rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-medium text-slate-500">Optional</span>
              </span>
              <span v-if="!isSelected(n)" class="mt-0.5 flex min-w-0 items-start gap-1.5 text-sm" :class="n.how.kind === 'none' ? 'text-slate-500' : 'text-slate-700'">
                <span v-if="n.how.kind === 'value'" aria-hidden="true" class="text-slate-400">←</span>
                <DefinitionsIcon v-else-if="n.how.kind === 'build'" name="object" class="mt-0.5 size-3.5 shrink-0 text-slate-400" />
                <DefinitionsIcon v-else-if="n.how.kind === 'copy'" name="reference" class="mt-0.5 size-3.5 shrink-0 text-slate-400" />
                <span class="line-clamp-2 min-w-0 [overflow-wrap:anywhere]" :title="howDetail(n)">{{ howWords(n) }}</span>
              </span>
              <span v-if="n.problems.length && !isSelected(n)" class="mt-1 block text-xs text-red-700">{{ n.problems[0] }}<template v-if="n.problems.length > 1"> (and {{ n.problems.length - 1 }} more)</template></span>
            </span>
            <DefinitionsIcon name="down" class="mt-1 size-3.5 shrink-0 text-slate-300 transition group-hover:text-slate-500" :class="{ 'rotate-180 text-accent-500': isSelected(n) }" />
          </button>
        </div>
        <!-- How it's made, right where it is -->
        <div v-if="isSelected(n)" class="pr-3 pb-1 pl-7 sm:pl-13" data-builds-editor>
          <slot name="editor" :node="n" />
        </div>
      </div>
      <div v-if="n.children.length && isOpen(n)" class="mt-1 ml-[1.1rem] border-l-2 pl-3" :class="n.type === 'reference' ? 'border-dashed border-slate-200' : 'border-slate-200/70'">
        <BuildsTree :nodes="n.children" :label="label" :selected="selected" :expanded="expanded" :open-all="openAll" :level="level + 1" @open="emit('open', $event)" @fold="emit('fold', $event)">
          <template #editor="s"><slot name="editor" v-bind="s" /></template>
        </BuildsTree>
      </div>
    </li>
  </ul>
</template>
