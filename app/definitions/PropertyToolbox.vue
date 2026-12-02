<script setup lang="ts">
// The toolbox beside the model: the kinds of property a Definition can have here, text, number and
// yes or no. Each is added by clicking it or by dragging it into the model (the same result). It
// only offers: where a property goes is the model's business (ModelBuilder). On wide screens it
// stands to the right of the model, in view while the model scrolls; on smaller ones it's a compact
// strip above it.
//
// Ported from the approved Orbit Studio experiment (d166c65, app/dev/definitions/PropertyToolbox.vue),
// with its basic types only: objects and reusable Definitions aren't made in this Library yet.
import type { Block } from './builder'
import { typeWords } from './draft'
import DefinitionsIcon from './DefinitionsIcon.vue'

const emit = defineEmits<{ add: [Block]; drag: [DragEvent, Block]; dragend: [] }>()
const BASIC: Block['type'][] = ['string', 'number', 'boolean']
const block = 'flex w-full cursor-grab items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-sm font-medium whitespace-nowrap text-slate-700 transition hover:border-accent-300 hover:bg-accent-50/60 hover:text-accent-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 active:cursor-grabbing'
</script>

<template>
  <section aria-labelledby="toolbox-heading" class="rounded-2xl bg-slate-50/80 p-3 ring-1 ring-slate-200/70" data-toolbox>
    <h2 id="toolbox-heading" class="text-xs font-medium text-slate-500">Add a property</h2>
    <ul class="mt-2 flex gap-1.5 overflow-x-auto lg:flex-col lg:overflow-visible">
      <li v-for="t in BASIC" :key="t" class="shrink-0 lg:shrink">
        <button
          type="button"
          draggable="true"
          :data-add-type="t"
          :aria-label="`Add a ${typeWords[t].toLowerCase()} property`"
          :class="block"
          @click="emit('add', { type: t })"
          @dragstart="emit('drag', $event, { type: t })"
          @dragend="emit('dragend')"
        >
          <span class="grid size-6 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">
            <DefinitionsIcon :name="t" class="size-3.5" />
          </span>
          {{ typeWords[t] }}
          <DefinitionsIcon name="plus" class="ml-auto hidden size-3.5 text-slate-400 lg:block" />
        </button>
      </li>
    </ul>
  </section>
</template>
