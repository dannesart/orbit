<!--
  What the Mapping reads: the input contract, one level of it, in Definition Studio's tree language.
  Local objects open (a solid line), references by their exact version and folded until opened (a
  dashed line), values by their type. What may be missing is said from the contract. Adapted from the
  approved experiment's StudioInputTree (d166c65).

  The values the selected output place uses are highlighted, and the objects holding them open. While
  a value is being chosen (a pick target), each value of the type it needs has "Use", so information
  already in view can be chosen right here.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import NameText from '~/definitions/NameText.vue'
import type { PickTarget } from './context'
import { absenceWords } from './context'
import ReadsTree from './ReadsTree.vue'
import { type InputNode, pathKey } from './trees'

const props = withDefaults(defineProps<{
  nodes: readonly InputNode[]
  label: (ref: DefinitionRef) => string
  highlight?: ReadonlySet<string>
  reveal?: ReadonlySet<string>
  openAll?: boolean
  target?: PickTarget | null
  level?: number
}>(), { highlight: () => new Set(), reveal: () => new Set(), openAll: false, target: null, level: 1 })

// Local objects start open, references folded; each opens and closes on its own.
const flipped = ref<ReadonlySet<string>>(new Set())
const isOpen = (n: InputNode) => props.openAll || ((n.type === 'object') !== flipped.value.has(n.name))
function flip(name: string) {
  const next = new Set(flipped.value)
  if (!next.delete(name)) next.add(name)
  flipped.value = next
}
// Revealing what the selected place reads: opened once, never closing anything.
watch(() => props.reveal, (reveal) => {
  for (const n of props.nodes) if (n.children.length && reveal.has(pathKey(n.path)) && !isOpen(n)) flip(n.name)
}, { immediate: true })
const lit = (n: InputNode) => props.highlight.has(pathKey(n.path))
const usable = (n: InputNode) => !!props.target && n.type !== 'object' && n.type !== 'reference' && (!props.target.need || props.target.need === n.type)
const typeWords: Record<string, string> = { string: 'Text', number: 'Number', boolean: 'Yes or no' }
const count = (n: number) => (n === 1 ? '1 property' : `${n} properties`)
</script>

<template>
  <ul class="flex flex-col" :data-reads-level="level">
    <li v-for="n in nodes" :key="n.name" :data-reads-node="n.path.join(' › ')">
      <div
        class="group flex min-h-9 items-start gap-x-2 rounded-lg py-1 pr-1 text-sm transition"
        :class="lit(n) ? 'bg-accent-50 ring-1 ring-accent-200' : usable(n) ? 'hover:bg-slate-50' : ''"
        :data-reads="lit(n) || undefined"
        :data-reads-row="n.path.join(' › ')"
      >
        <button
          v-if="n.children.length"
          type="button"
          :aria-expanded="isOpen(n)"
          :aria-label="`${isOpen(n) ? 'Hide' : 'Show'} what ${n.name} contains`"
          class="mt-0.5 grid size-5 shrink-0 place-items-center rounded text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          @click="flip(n.name)"
        >
          <DefinitionsIcon name="chevron" class="size-3 transition-transform" :class="{ 'rotate-90': isOpen(n) }" />
        </button>
        <span v-else class="w-5 shrink-0" aria-hidden="true" />
        <span class="grid size-6 shrink-0 place-items-center rounded-md" :class="n.type === 'object' || n.type === 'reference' ? 'bg-accent-50 text-accent-600' : 'bg-slate-100 text-slate-500'">
          <DefinitionsIcon :name="n.type" class="size-3.5" />
        </span>
        <span class="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
          <span class="max-w-full shrink-0 font-mono text-slate-900 [overflow-wrap:anywhere]"><NameText :name="n.name" /></span>
          <span class="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5 text-xs text-slate-500">
            <span v-if="n.type === 'reference' && n.unresolved" class="font-medium text-red-700">{{ label(n.definition!) }} can’t be found here</span>
            <span v-else-if="n.type === 'reference'" class="font-medium whitespace-nowrap text-slate-700">{{ label(n.definition!) }}</span>
            <span v-else-if="n.type === 'object'" class="whitespace-nowrap">Object<span class="max-sm:hidden"> · {{ count(n.children.length) }}</span></span>
            <span v-else class="whitespace-nowrap">{{ typeWords[n.type] }}</span>
            <span v-if="n.optional" class="rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-medium text-slate-500">Optional</span>
            <span v-else-if="n.absence.length" class="text-[11px] text-slate-400" :title="absenceWords(n.absence)" :aria-label="absenceWords(n.absence)">may be missing</span>
          </span>
        </span>
        <button
          v-if="usable(n)"
          type="button"
          class="shrink-0 rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-accent-700 ring-1 ring-accent-200 transition hover:bg-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          :aria-label="`Use ${n.path.join(' › ')} for ${target!.what}`"
          :data-use="n.path.join(' › ')"
          @click="target!.pick(n.path)"
        >Use</button>
      </div>
      <div v-if="n.children.length && isOpen(n)" class="ml-2.5 border-l-2 pl-2.5" :class="n.type === 'reference' ? 'border-dashed border-slate-200' : 'border-slate-100'">
        <ReadsTree :nodes="n.children" :label="label" :highlight="highlight" :reveal="reveal" :open-all="openAll" :target="target" :level="level + 1" />
      </div>
    </li>
  </ul>
</template>
