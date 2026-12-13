<!--
  Choosing an exact Definition version, in one step: each of this workspace's Definitions as the
  Library shows it, with its versions beside it. The latest is the one offered first; earlier ones are
  right there too, so the exact version is chosen on purpose, never implied. One press chooses.
  Used by "What are you building?" and by changing a contract in the workbench (ContractChooser).
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'

const props = withDefaults(defineProps<{
  catalogue: Catalogue
  current?: DefinitionRef | null
  /** Marked as what arrives at the step, to help recognise it (never chosen for the person). */
  arriving?: DefinitionRef | null
  /** Words for the latest version's button, e.g. "Build" or "Use". */
  verb?: string
  idPrefix: string
}>(), { current: null, arriving: null, verb: 'Use' })
const emit = defineEmits<{ choose: [ref: DefinitionRef] }>()

const query = ref('')
const shown = computed(() => {
  const q = query.value.trim().toLowerCase()
  return q ? props.catalogue.blocks.filter((b) => b.name.toLowerCase().includes(q) || b.versions.some((v) => v.name.toLowerCase().includes(q))) : props.catalogue.blocks
})
/** Newest first; a long history keeps its four newest in view and the rest a choice away. */
const versionsOf = (id: string) => [...(props.catalogue.find(id)?.versions ?? [])].reverse()
const isCurrent = (id: string, version: number) => props.current?.id === id && props.current.version === version
const arrivesHere = (id: string) => props.arriving?.id === id
const chip = 'rounded-full px-2.5 py-1 text-xs font-medium ring-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <div class="min-w-0" data-definition-choice>
    <p v-if="!catalogue.blocks.length" class="text-sm text-slate-600" data-choice-empty>
      There are no Definitions in this workspace yet. Publish one in the Definition Library, then come back.
    </p>
    <template v-else>
      <input
        v-if="catalogue.blocks.length > 6"
        v-model="query"
        type="search"
        class="field-sm mb-2"
        placeholder="Find a Definition"
        aria-label="Find a Definition"
        autocomplete="off"
        spellcheck="false"
        data-choice-search
      >
      <ul class="flex flex-col gap-1" :aria-label="'Definitions'">
        <li
          v-for="b in shown"
          :key="b.id"
          class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl px-2.5 py-2 transition hover:bg-slate-50"
          :data-choice-definition="b.name"
        >
          <DefinitionTile :appearance="b.appearance" size="sm" />
          <span class="min-w-0 flex-1 basis-32">
            <span class="flex flex-wrap items-baseline gap-x-2">
              <span class="truncate text-sm font-medium text-slate-900">{{ b.name }}</span>
              <span v-if="arrivesHere(b.id)" class="text-xs text-slate-500" data-choice-arriving>arrives here</span>
            </span>
            <span v-if="b.description" class="block truncate text-xs text-slate-500">{{ b.description }}</span>
          </span>
          <span class="flex flex-wrap items-center gap-1.5" role="group" :aria-label="`${b.name}: versions`">
            <template v-for="(v, i) in versionsOf(b.id)" :key="v.version">
              <button
                v-if="i < 4"
                type="button"
                :class="[chip, isCurrent(b.id, v.version) ? 'bg-accent-600 text-white ring-accent-600' : i === 0 ? 'bg-white text-accent-700 ring-accent-200 hover:bg-accent-50' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-50 hover:text-slate-900']"
                :aria-pressed="isCurrent(b.id, v.version)"
                :aria-label="`${verb} ${catalogue.label({ id: b.id, version: v.version })}${i === 0 ? ', the latest' : ''}`"
                :title="v.name !== b.name ? `Published as ${v.name}` : undefined"
                :data-choice-version="`${b.name} v${v.version}`"
                @click="emit('choose', { id: b.id, version: v.version })"
              >v{{ v.version }}<span v-if="i === 0" class="font-normal opacity-75"> · latest</span></button>
            </template>
            <select
              v-if="versionsOf(b.id).length > 4"
              class="field-compact w-auto py-0.5 pr-7 text-xs"
              :aria-label="`${b.name}: an earlier version`"
              :id="`${idPrefix}-${b.id}-earlier`"
              @change="emit('choose', { id: b.id, version: Number(($event.target as HTMLSelectElement).value) })"
            >
              <option value="" selected disabled>Earlier…</option>
              <option v-for="v in versionsOf(b.id).slice(4)" :key="v.version" :value="v.version">v{{ v.version }}</option>
            </select>
          </span>
        </li>
        <li v-if="!shown.length" class="px-2.5 py-2 text-sm text-slate-500">No Definition by that name.</li>
      </ul>
    </template>
  </div>
</template>
