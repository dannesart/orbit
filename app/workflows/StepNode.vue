<!--
  One step on the canvas, compact (the approved experiment's StepNode, #54): its place on the path,
  what it is and its title, and quietly its exact identity. Example data also shows the Definition
  version it's pinned to (its tile and name, as the Library shows it) and how it stands: quiet when
  unconfigured, noticeable when something needs fixing, reassuring when ready. Never a form, never a
  run, and nothing invented: a Feature step says it isn't set up yet.

  Its dots are where connections start and end (as in the experiment): shown when relevant, never
  where nothing can connect. A connection starts only from the right-hand dot of a step that doesn't
  hand on yet; the left-hand dot only ever receives, and a start step has none. View-only: the dots
  stay (the canvas draws each arrow between two dots) but can't be used, and are never shown.
-->
<script setup lang="ts">
import { Handle, Position } from '@xyflow/vue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import StepIcon from './StepIcon.vue'
import type { StepCardView } from './steps'

defineProps<{ view: StepCardView; selected: boolean; start: boolean; handsOn: boolean; editable: boolean }>()
</script>

<template>
  <div
    class="w-56 rounded-2xl border bg-white p-3.5 text-left shadow-sm transition"
    :class="selected ? 'border-accent-400 shadow-lg shadow-accent-500/10 ring-4 ring-accent-100' : 'border-slate-200/80 shadow-slate-900/[0.04] hover:border-slate-300 hover:shadow-md'"
    data-step-card
  >
    <Handle v-if="!start" type="target" :position="Position.Left" :connectable="editable" :is-connectable-start="false" :class="{ 'step-dot--fixed': !editable }" />
    <div class="flex items-center gap-2">
      <span
        class="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-semibold"
        :class="view.badge === '–' ? 'border border-dashed border-slate-300 bg-white text-slate-400' : selected ? 'bg-accent-600 text-white' : 'bg-slate-800 text-white'"
        data-step-badge
      >{{ view.badge }}</span>
      <span class="grid size-6 shrink-0 place-items-center rounded-md bg-slate-100 text-slate-600" aria-hidden="true">
        <StepIcon :name="view.icon" class="size-3.5" />
      </span>
      <p class="min-w-0 truncate text-sm leading-tight font-semibold text-slate-900" data-step-title>{{ view.title }}</p>
    </div>
    <p v-if="view.contract" class="mt-2 flex min-w-0 items-center gap-1.5 text-xs text-slate-700" data-step-contract>
      <DefinitionTile :appearance="view.contract.appearance" size="xs" />
      <span class="min-w-0 truncate font-medium">{{ view.contract.label }}</span>
    </p>
    <p
      class="mt-1.5 flex items-center gap-1 text-xs"
      :class="view.tone === 'problem' ? 'font-medium text-amber-700' : view.tone === 'ready' ? 'font-medium text-emerald-700' : 'text-slate-500'"
      :data-step-note="view.tone"
    >
      <svg v-if="view.tone === 'ready'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="size-3.5 shrink-0" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" /></svg>
      <svg v-else-if="view.tone === 'problem'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" class="size-3.5 shrink-0" aria-hidden="true"><circle cx="8" cy="8" r="5.75" /><path d="M8 5v3.5M8 10.75v.01" /></svg>
      <span class="min-w-0 truncate">{{ view.note }}</span>
    </p>
    <p v-if="view.detail" class="mt-0.5 truncate text-[11px] text-slate-500" data-step-detail>{{ view.detail }}</p>
    <div class="mt-2.5 flex items-center gap-2 border-t border-slate-100 pt-2">
      <span class="min-w-0 flex-1 truncate text-[11px] leading-tight text-slate-400" data-step-meta>{{ view.identity ? `${view.kind} · ${view.identity}` : view.kind }}</span>
    </div>
    <Handle type="source" :position="Position.Right" :connectable="editable" :is-connectable-start="editable && !handsOn" :class="{ 'step-dot--fixed': !editable }" />
  </div>
</template>
