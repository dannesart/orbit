<!--
  The canvas tools, floating at the bottom centre in Orbit's glass: Add step (pink, the one thing to
  do; only for those who may edit), then the view: zoom in, zoom out, fit. Workflow management (the
  way back, draft status, Details, Revert, Save draft) stays in the top-left toolbar.

  The view buttons are the canvas library's own zoom and fit (WorkflowCanvas), never draft content.
  Add step opens the step catalogue above the toolbar; Escape closes it and returns focus to Add step.
-->
<script setup lang="ts">
import type { WorkflowGraph } from '#shared/features/workflowGraph'
import StepCatalogue from './StepCatalogue.vue'
import StepIcon from './StepIcon.vue'
import type { StepChoice } from './steps'

defineProps<{ graph: WorkflowGraph; editable: boolean; open: boolean }>()
const emit = defineEmits<{ toggle: [event: Event]; choose: [choice: StepChoice]; close: []; zoomIn: []; zoomOut: []; fit: [] }>()
const view = 'grid size-10 place-items-center rounded-full text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <div role="toolbar" aria-label="Canvas" class="relative flex animate-pill-in items-center gap-1 rounded-full border border-white/80 bg-white/75 p-1.5 shadow-lg shadow-slate-900/[0.06] ring-1 ring-slate-900/5 backdrop-blur-md" data-canvas-toolbar>
    <template v-if="editable">
      <button type="button" class="btn-primary w-auto shrink-0 rounded-full px-4 py-2 text-sm" aria-haspopup="menu" :aria-expanded="open" data-canvas-add-step @click="emit('toggle', $event)">
        <StepIcon name="plus" class="size-4" />
        Add step
      </button>
      <span class="mx-1 h-6 w-px bg-slate-200" aria-hidden="true" />
      <StepCatalogue v-if="open" :graph="graph" class="absolute bottom-full left-0 z-40 mb-2" @choose="emit('choose', $event)" @close="emit('close')" />
    </template>
    <button type="button" :class="view" aria-label="Zoom in" title="Zoom in" data-zoom-in @click="emit('zoomIn')"><StepIcon name="plus" class="size-4" /></button>
    <button type="button" :class="view" aria-label="Zoom out" title="Zoom out" data-zoom-out @click="emit('zoomOut')"><StepIcon name="minus" class="size-4" /></button>
    <button type="button" :class="view" aria-label="Fit view" title="Fit view" data-fit-view @click="emit('fit')"><StepIcon name="fit" class="size-4" /></button>
  </div>
</template>
