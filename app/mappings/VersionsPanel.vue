<!--
  The step's Mappings and every version applied, newest first: one Mapping per pair of exact contracts,
  each version immutable, with who applied it and when, and which one the step uses now. Any version
  can be brought into the draft ("Use in draft": its contracts and properties, as one change Undo
  takes back); nothing here changes what's applied. Applying is always the draft's, from the toolbar.
-->
<script setup lang="ts">
import type { MappingVersionView, MappingView, TransformConfigurationView } from '~~/server/utils/mappings'
import StepIcon from '~/workflows/StepIcon.vue'
import { STUDIO } from './context'

defineProps<{ mappings: readonly MappingView[]; applied: TransformConfigurationView['applied'] }>()
const emit = defineEmits<{ use: [mapping: MappingView, version: MappingVersionView]; close: [] }>()
const ctx = inject(STUDIO)!
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const by = (v: MappingVersionView) => (v.appliedBy.you ? 'you' : v.appliedBy.name ?? 'someone no longer here')
const count = (n: number) => (n === 1 ? '1 property' : `${n} properties`)
</script>

<template>
  <aside class="flex h-full min-h-0 flex-col" aria-labelledby="mapping-versions-title" data-versions-panel @keydown.escape.stop="emit('close')">
    <header class="flex items-center gap-3 border-b border-slate-100 px-5 py-4">
      <h2 id="mapping-versions-title" class="min-w-0 flex-1 text-sm font-semibold text-slate-900">Applied versions</h2>
      <button type="button" class="btn-icon btn-sm shrink-0 rounded-full" aria-label="Close versions" data-versions-close @click="emit('close')"><StepIcon name="close" class="size-4" /></button>
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      <p v-if="!mappings.length" class="text-sm text-slate-500" data-versions-empty>Nothing has been applied yet. Each Apply that changes something keeps a version here, exactly as applied.</p>
      <section v-for="m in [...mappings].reverse()" :key="m.id" class="mb-5 last:mb-0" :data-versions-mapping="m.id">
        <h3 class="flex flex-wrap items-center gap-x-2 text-sm font-medium text-slate-900">
          <span class="min-w-0 [overflow-wrap:anywhere]">{{ ctx.label(m.input) }} → {{ ctx.label(m.output) }}</span>
        </h3>
        <ol class="mt-2 flex flex-col gap-2">
          <li v-for="v in [...m.versions].reverse()" :key="v.version" class="rounded-2xl px-3 py-2.5 ring-1" :class="applied?.mappingId === m.id && applied.version === v.version ? 'bg-emerald-50/50 ring-emerald-200' : 'ring-slate-200/80'" :data-version="v.version">
            <div class="flex items-center gap-2">
              <span class="text-sm font-semibold text-slate-900">Mapping v{{ v.version }}</span>
              <span v-if="applied?.mappingId === m.id && applied.version === v.version" class="rounded-full bg-emerald-100 px-2 py-px text-[11px] font-medium text-emerald-800" data-version-in-use>In use</span>
              <button v-if="ctx.editable.value" type="button" class="link ml-auto shrink-0 text-xs" :data-use-version="v.version" @click="emit('use', m, v)">Use in draft</button>
            </div>
            <p class="mt-0.5 text-xs text-slate-500">{{ count(v.properties.length) }} · applied by {{ by(v) }}, {{ when(v.appliedAt) }}</p>
          </li>
        </ol>
      </section>
    </div>
  </aside>
</template>
