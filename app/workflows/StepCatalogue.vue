<!--
  Add step: a small menu of what a step can be (steps.ts STEP_CHOICES). A capability selector, not a
  Feature Library. Each choice says what it is in a few words; one that can't be added now says why
  instead (a second Example data step). Opens from the toolbar or the empty canvas; Escape closes it
  and returns focus to where it was opened from.
-->
<script setup lang="ts">
import type { WorkflowGraph } from '#shared/features/workflowGraph'
import StepIcon from './StepIcon.vue'
import { STEP_CHOICES, type StepChoice, unavailable } from './steps'

defineProps<{ graph: WorkflowGraph }>()
const emit = defineEmits<{ choose: [choice: StepChoice]; close: [] }>()
const menu = useTemplateRef<HTMLElement>('menu')
onMounted(() => menu.value?.querySelector<HTMLElement>('[role=menuitem]:not([aria-disabled=true])')?.focus())

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.stopPropagation()
    return emit('close')
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
  event.preventDefault()
  const items = [...(menu.value?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])]
  const at = items.indexOf(document.activeElement as HTMLElement)
  items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
}
</script>

<template>
  <div ref="menu" role="menu" aria-label="Add a step" class="w-72 animate-rise rounded-2xl border border-slate-200/80 bg-white p-1.5 shadow-lg shadow-slate-900/10" data-step-catalogue @keydown="onKey">
    <button
      v-for="choice in STEP_CHOICES"
      :key="choice.key"
      type="button"
      role="menuitem"
      class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-accent-50 focus-visible:bg-accent-50 focus-visible:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-transparent"
      :aria-disabled="!!unavailable(graph, choice) || undefined"
      :data-add-step="choice.key"
      @click="unavailable(graph, choice) || emit('choose', choice)"
    >
      <span class="grid size-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600" aria-hidden="true"><StepIcon :name="choice.key" class="size-4" /></span>
      <span class="min-w-0">
        <span class="block text-sm font-medium text-slate-900">{{ choice.title }}</span>
        <span class="block text-xs text-slate-500">{{ unavailable(graph, choice) ?? choice.text }}</span>
      </span>
    </button>
  </div>
</template>
