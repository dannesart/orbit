<!--
  Choosing the Definition an Example data step works with: one of this workspace's own Definitions
  (never another's: the catalogue only ever has this workspace's), shown as the Library shows it (its
  tile, name and versions), and one exact version of it. The latest is where the choice starts, but
  what's chosen is that version, pinned: publishing a newer one later changes nothing here. Earlier
  versions stay choosable. Nothing is chosen until "Use" is pressed.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'

const props = defineProps<{ catalogue: Catalogue; current?: DefinitionRef | null; idPrefix: string }>()
const emit = defineEmits<{ choose: [ref: DefinitionRef]; cancel: [] }>()

const chosen = ref<string | null>(props.current?.id ?? null)
const block = computed(() => (chosen.value ? props.catalogue.find(chosen.value) : null))
const version = ref<number | null>(props.current?.version ?? null)
watch(chosen, (id, before) => {
  if (id === before) return
  const b = props.catalogue.find(id ?? '')
  version.value = b ? b.versions.at(-1)!.version : null // the latest, to start with; any can be chosen
})
const choice = computed<DefinitionRef | null>(() => (chosen.value && version.value ? { id: chosen.value, version: version.value } : null))
const same = computed(() => !!choice.value && !!props.current && choice.value.id === props.current.id && choice.value.version === props.current.version)
</script>

<template>
  <div data-definition-picker>
    <p v-if="!catalogue.blocks.length" class="text-sm text-slate-600" data-picker-empty>
      There are no Definitions in this workspace yet. A Definition describes the information Example data holds.
    </p>
    <template v-else>
      <fieldset>
        <legend class="text-xs font-medium text-slate-500">Definition</legend>
        <div class="mt-1.5 flex max-h-56 flex-col gap-1 overflow-y-auto">
          <label
            v-for="b in catalogue.blocks"
            :key="b.id"
            class="flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 ring-1 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500"
            :class="chosen === b.id ? 'bg-accent-50/60 ring-accent-300' : 'ring-slate-200/80 hover:bg-slate-50'"
            :data-pick-definition="b.name"
          >
            <input v-model="chosen" type="radio" class="sr-only" :name="`${idPrefix}-definition`" :value="b.id">
            <DefinitionTile :appearance="b.appearance" size="sm" />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium text-slate-900">{{ b.name }}</span>
              <span class="block text-xs text-slate-500">Latest v{{ b.versions.at(-1)!.version }}</span>
            </span>
          </label>
        </div>
      </fieldset>
      <div v-if="block" class="mt-3 flex flex-wrap items-center gap-2">
        <label :for="`${idPrefix}-version`" class="text-xs font-medium text-slate-500">Version</label>
        <select :id="`${idPrefix}-version`" v-model.number="version" class="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-100" data-pick-version>
          <option v-for="v in [...block.versions].reverse()" :key="v.version" :value="v.version">
            v{{ v.version }}{{ v.version === block.versions.at(-1)!.version ? ' · latest' : '' }}{{ v.name !== block.name ? ` · ${v.name}` : '' }}
          </option>
        </select>
      </div>
      <div class="mt-3 flex items-center gap-3">
        <button type="button" class="btn-primary w-auto rounded-full px-4 py-2 text-sm" :disabled="!choice || same" data-pick-use @click="choice && emit('choose', choice)">
          {{ choice ? `Use ${catalogue.label(choice)}` : 'Choose a Definition' }}
        </button>
        <button v-if="current" type="button" class="link text-sm" data-pick-cancel @click="emit('cancel')">Cancel</button>
      </div>
    </template>
  </div>
</template>
