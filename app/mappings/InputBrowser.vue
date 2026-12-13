<!--
  All of what the Mapping reads, on demand: the input contract as a searchable tree (ReadsTree), opened
  from the property editor whenever the values offered there aren't enough. What the selected property
  uses is highlighted; while a value is being chosen, each value that fits has "Use".
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import StepIcon from '~/workflows/StepIcon.vue'
import type { PickTarget } from './context'
import ReadsTree from './ReadsTree.vue'
import { type InputNode, findInTree } from './trees'

const props = defineProps<{
  input: DefinitionRef | null
  found: boolean
  nodes: readonly InputNode[]
  label: (ref: DefinitionRef) => string
  highlight: ReadonlySet<string>
  reveal: ReadonlySet<string>
  target: PickTarget | null
}>()
const emit = defineEmits<{ close: [] }>()
const query = ref('')
const shown = computed(() => findInTree(props.nodes, query.value))
const search = useTemplateRef<HTMLInputElement>('search')
onMounted(() => search.value?.focus({ preventScroll: true }))
</script>

<template>
  <section class="flex h-full min-h-0 min-w-0 flex-col" aria-labelledby="studio-input" data-input-browser @keydown.escape.stop="emit('close')">
    <header class="flex items-start gap-2 px-4 pt-4 pb-2">
      <div class="min-w-0 flex-1">
        <h2 id="studio-input" class="text-sm font-semibold text-slate-900">What it reads</h2>
        <p class="truncate text-xs text-slate-500">{{ input ? label(input) : 'Nothing chosen yet' }}</p>
      </div>
      <button type="button" class="btn-icon btn-sm shrink-0 rounded-full" aria-label="Close what it reads" data-input-close @click="emit('close')">
        <StepIcon name="close" class="size-4" />
      </button>
    </header>
    <p v-if="target" class="mx-4 mb-2 text-xs text-slate-500" data-input-target>Choosing a value for <span class="font-mono font-medium text-slate-700">{{ target.what }}</span>.</p>
    <div class="px-4 pb-2">
      <input v-if="nodes.length" ref="search" v-model="query" type="search" class="field-sm" placeholder="Find in what it reads" aria-label="Find a property in what it reads" autocomplete="off" spellcheck="false" data-input-search>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      <ReadsTree :key="query ? 'found' : 'all'" :nodes="shown" :label="label" :highlight="highlight" :reveal="reveal" :open-all="!!query" :target="target" />
      <p v-if="query && !shown.length" class="px-2 text-sm text-slate-500">Nothing in the input by that name.</p>
      <p v-if="!input" class="px-2 py-1 text-sm text-slate-500">Choose what it reads first.</p>
      <p v-else-if="!found" class="px-2 py-1 text-sm text-red-700">{{ label(input) }} can’t be found here.</p>
      <p v-else-if="!nodes.length" class="px-2 py-1 text-sm text-slate-500">It has no properties.</p>
    </div>
  </section>
</template>
