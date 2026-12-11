<script setup lang="ts">
// The workspace's Feature Library: the Features a Workflow's steps can use, read-only, in the
// Definitions and Workflows Libraries' language: a compact header (the count, a search by name and
// purpose, grid or list), then the Features themselves, each a whole card or row that opens it at its
// latest version. Every one is Orbit's own Feature catalogue (shared/features/featureCatalogue.ts),
// the same one the Designer and the draft parser use: nothing is fetched, and nothing here can be
// made or changed, so there's no loading, failure or empty state, and no New button.
import { FEATURES, latestVersion, originWords } from '#shared/features/featureCatalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import FeatureTile from '~/features/FeatureTile.vue'
import { FEATURES_VIEW_KEY, type FeaturesView, featurePath, featuresViewOf, searchFeatures, versionRange } from '~/features/library'

const { workspace: ws } = useCurrentWorkspace()
useHead({ title: () => `Features · ${ws.value.name} · Orbit` })

const query = ref('')
const found = computed(() => searchFeatures(FEATURES, query.value))

// Grid or list: remembered in this browser only (a convenience; never needed).
const view = ref<FeaturesView>('grid')
onMounted(() => {
  try { view.value = featuresViewOf(localStorage.getItem(FEATURES_VIEW_KEY)) } catch { /* storage unavailable: the default it is */ }
})
function show(next: FeaturesView) {
  view.value = next
  try { localStorage.setItem(FEATURES_VIEW_KEY, next) } catch { /* not remembered: fine */ }
}

const toggle = 'grid size-10 place-items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12">
    <!-- Header: compact, one line on wide screens -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <h1 id="features" class="page-title">
        Features
        <span class="ml-1 text-base font-normal text-slate-400" data-library-count>{{ FEATURES.length }}</span>
      </h1>
      <div class="ml-auto flex w-full items-center gap-2 sm:w-auto">
        <label class="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
          <span class="sr-only">Search Features</span>
          <DefinitionsIcon name="search" class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input
            v-model="query"
            type="search"
            autocomplete="off"
            placeholder="Search"
            class="field mt-0 pr-3 pl-10 text-sm"
            data-library-search
          >
        </label>
        <div class="flex shrink-0 rounded-full bg-slate-100 p-1" role="group" aria-label="Show as">
          <button type="button" :class="[toggle, view === 'grid' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']" :aria-pressed="view === 'grid'" aria-label="Grid" title="Grid" data-view="grid" @click="show('grid')">
            <DefinitionsIcon name="grid" class="size-4" />
          </button>
          <button type="button" :class="[toggle, view === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']" :aria-pressed="view === 'list'" aria-label="List" title="List" data-view="list" @click="show('list')">
            <DefinitionsIcon name="list" class="size-4" />
          </button>
        </div>
      </div>
    </div>

    <!-- Nothing matches the search -->
    <div v-if="!found.length" class="mt-8 text-sm text-slate-500" role="status" data-library-no-match>
      No Features match “{{ query.trim() }}”.
      <button type="button" class="link ml-1" @click="query = ''">Clear the search</button>
    </div>

    <!-- Grid: for recognition. Each card is one link: its icon, name and purpose, and what it is in a footer. -->
    <ul v-else-if="view === 'grid'" class="mt-6 grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(17.5rem,1fr))]" data-library-grid>
      <li v-for="f in found" :key="f.id">
        <NuxtLink :to="featurePath(ws.id, f.id)" class="card card-link flex h-full flex-col p-5 sm:p-6" :data-feature="f.id">
          <span class="flex-1">
            <FeatureTile :glyph="f.glyph" size="lg" />
            <span class="mt-4 block truncate text-lg leading-snug font-semibold tracking-tight text-slate-900">{{ f.name }}</span>
            <span class="mt-1.5 line-clamp-2 text-sm text-pretty text-slate-500" data-feature-summary>{{ latestVersion(f).purpose }}</span>
          </span>
          <span class="mt-5 flex items-center gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500" data-feature-meta>
            <span class="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">{{ versionRange(f) }}</span>
            <span>By {{ originWords(f.origin) }}</span>
          </span>
        </NuxtLink>
      </li>
    </ul>

    <!-- List: compact rows -->
    <ul v-else class="mt-6 flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200/80 bg-white" data-library-list>
      <li v-for="f in found" :key="f.id">
        <NuxtLink
          :to="featurePath(ws.id, f.id)"
          class="flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset"
          :data-feature="f.id"
        >
          <FeatureTile :glyph="f.glyph" size="sm" />
          <span class="min-w-0 flex-1">
            <span class="block truncate font-semibold text-slate-900">{{ f.name }}</span>
            <span class="block truncate text-sm text-slate-500" data-feature-summary>{{ latestVersion(f).purpose }}</span>
          </span>
          <span class="shrink-0 text-xs text-slate-500" data-feature-meta>{{ versionRange(f) }} · By {{ originWords(f.origin) }}</span>
        </NuxtLink>
      </li>
    </ul>
  </main>
</template>
