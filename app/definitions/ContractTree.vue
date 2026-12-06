<script setup lang="ts">
// A published contract, read-only: its properties as a quiet tree, local objects open, references
// showing exactly the version they name and unfolding on demand to what that version contains. Used
// wherever a version is inspected rather than edited: a Definition's own page (any version), and
// inside a reference in the model builder.
//
// References resolve through the workspace's catalogue (catalogue.ts): Orbit's exact resolution, only
// this workspace's versions. One that doesn't resolve is said so plainly, never left out. Going
// deeper stops at Orbit's depth limit, so even a contract that shouldn't exist can't run away.
// Ported from the approved Orbit Studio experiment (d166c65, app/dev/definitions/ContractTree.vue).
import { type DefinitionRef, type Field, MAX_OBJECT_LEVELS, type PropertyPath, propertyPathWords } from '#shared/features/definitions'
import type { Catalogue } from './catalogue'
import { typeWords } from './draft'
import ContractTree from './ContractTree.vue'
import DefinitionTile from './DefinitionTile.vue'
import DefinitionsIcon from './DefinitionsIcon.vue'
import NameText from './NameText.vue'

const props = withDefaults(defineProps<{
  fields: readonly Field[]
  catalogue: Catalogue
  level?: number
  path?: PropertyPath
  /** Where a referenced version can be looked at; none: no link. */
  versionHref?: (ref: DefinitionRef) => string
}>(), { level: 1, path: () => [], versionHref: undefined })

const open = ref<ReadonlySet<string>>(new Set())
const flip = (name: string) => {
  const next = new Set(open.value)
  if (!next.delete(name)) next.add(name)
  open.value = next
}
const resolved = (f: Field) => (f.type === 'reference' ? props.catalogue.resolve(f.definition) : null)
const count = (n: number) => (n === 1 ? '1 property' : `${n} properties`)
const deeper = computed(() => props.level < MAX_OBJECT_LEVELS)
/** What a property holds, in words: its type, an object's size, or exactly the version it references. */
function holds(f: Field): string {
  if (f.type === 'object') return `Object · ${count(f.fields.length)}`
  if (f.type !== 'reference') return typeWords[f.type]
  const label = props.catalogue.label(f.definition)
  return resolved(f) ? label : `${label} can’t be found here`
}
</script>

<template>
  <ul class="flex flex-col" :data-contract-level="level">
    <li v-for="f in fields" :key="f.name" :data-contract-property="propertyPathWords([...path, f.name])" :data-contract-type="f.type">
      <div class="flex min-h-9 items-center gap-2.5 py-1 text-sm">
        <button
          v-if="f.type === 'reference' && resolved(f) && deeper"
          type="button"
          :aria-expanded="open.has(f.name)"
          :aria-label="`${open.has(f.name) ? 'Hide' : 'Show'} what ${f.name} contains`"
          class="grid size-5 shrink-0 place-items-center rounded text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          data-contract-unfold
          @click="flip(f.name)"
        >
          <DefinitionsIcon name="chevron" class="size-3 transition-transform" :class="{ 'rotate-90': open.has(f.name) }" />
        </button>
        <span v-else class="w-5 shrink-0" aria-hidden="true" />
        <DefinitionTile v-if="f.type === 'reference'" :appearance="catalogue.find(f.definition.id)?.appearance" size="xs" />
        <span v-else class="grid size-6 shrink-0 place-items-center rounded-md" :class="f.type === 'object' ? 'bg-white text-slate-700 ring-1 ring-slate-300' : 'bg-slate-100 text-slate-500'">
          <DefinitionsIcon :name="f.type" class="size-3.5" />
        </span>
        <!-- The name, and on phones what it holds underneath (beside it, there'd be no room for the name) -->
        <span class="min-w-0 flex-1">
          <span class="block font-mono [overflow-wrap:anywhere] text-slate-900"><NameText :name="f.name" /></span>
          <span class="block truncate text-[11px] sm:hidden" :class="f.type === 'reference' && !resolved(f) ? 'font-medium text-red-700' : 'text-slate-500'" data-contract-small>{{ holds(f) }}</span>
        </span>
        <span class="ml-auto flex min-w-0 shrink-0 items-center gap-1.5 text-xs text-slate-500">
          <template v-if="f.type === 'reference'">
            <span v-if="resolved(f)" class="hidden min-w-0 items-center gap-1 sm:flex" data-contract-reference>
              <DefinitionsIcon name="reference" class="size-3 shrink-0 text-slate-400" />
              <NuxtLink v-if="versionHref" :to="versionHref(f.definition)" class="link truncate">{{ catalogue.label(f.definition) }}</NuxtLink>
              <span v-else class="truncate">{{ catalogue.label(f.definition) }}</span>
            </span>
            <span v-else class="hidden font-medium text-red-700 sm:inline" data-unresolved>{{ holds(f) }}</span>
          </template>
          <span v-else class="hidden sm:inline">{{ holds(f) }}</span>
          <span class="rounded-full px-1.5 py-px text-[10px] font-medium" :class="f.optional ? 'bg-slate-100 text-slate-500' : 'bg-accent-50 text-accent-700'">{{ f.optional ? 'Optional' : 'Required' }}</span>
        </span>
      </div>
      <div v-if="f.type === 'object' && f.fields.length && deeper" class="ml-2.5 border-l-2 border-slate-200 pl-3">
        <ContractTree :fields="f.fields" :catalogue="catalogue" :level="level + 1" :path="[...path, f.name]" :version-href="versionHref" />
      </div>
      <div v-else-if="f.type === 'reference' && open.has(f.name) && resolved(f) && deeper" class="ml-2.5 border-l-2 border-dashed border-slate-200 pl-3" data-contract-reference-contents>
        <p class="flex items-center gap-1 pt-1 text-[11px] text-slate-400"><DefinitionsIcon name="lock" class="size-3" /> {{ catalogue.label(f.definition) }}, as published · read-only</p>
        <ContractTree :fields="resolved(f)!.fields" :catalogue="catalogue" :level="level + 1" :path="[...path, f.name]" :version-href="versionHref" />
      </div>
    </li>
  </ul>
</template>
