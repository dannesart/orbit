<script setup lang="ts">
// One Definition, as it is: its name, a published version with every property (what it holds, and
// whether it's required; local objects with their own properties; references naming exactly the
// version they use, which unfold, read-only, to what it contains), and its other versions. The latest is shown unless another is asked for
// (?version=2); earlier versions are exactly as they were published, and say they're earlier.
// Versions never change, so nothing here edits one: the owner and stewards make the next version
// from the latest, as a draft (NextVersion), which is published only once the server has made it.
// A Definition that isn't in this workspace is simply not found; loading and failure are said as
// what they are.
import type { DefinitionCatalogue, DefinitionDetail } from '~~/server/utils/definitions'
import { definitionCatalogue } from '~/definitions/catalogue'
import ContractTree from '~/definitions/ContractTree.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import NextVersion from '~/definitions/NextVersion.vue'
import { askedVersion, catalogueKey, libraryKey, libraryPath, propertyCount, statusOf, versionPath } from '~/definitions/library'

const { workspace: ws } = useCurrentWorkspace()
const route = useRoute()
const account = useAccount()
const id = computed(() => String(route.params.definitionId))

const { data: definition, pending, error, refresh } = useFetch<DefinitionDetail>(() => `/api/workspaces/${ws.value.id}/definitions/${id.value}`, {
  key: () => `definition:${ws.value.id}:${id.value}`,
  lazy: true,
})
// The workspace's Definitions, every version: how references read here, and what a draft may reference.
const { data: catalogueAnswer, pending: cataloguePending, error: catalogueError, refresh: refreshCatalogue } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${ws.value.id}/definitions/catalogue`, {
  key: catalogueKey(ws.value.id),
  lazy: true,
})
const catalogue = computed(() => definitionCatalogue(ws.value.id, catalogueAnswer.value))
const versionHref = (ref: { id: string; version: number }) => versionPath(ws.value.id, ref.id, ref.version)
watch([error, catalogueError], ([definitionError, blocksError]) => {
  const e = definitionError ?? blocksError
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
const notFound = computed(() => statusOf(error.value) === 404)
const versions = computed(() => definition.value?.versions ?? [])
const latest = computed(() => versions.value.at(-1) ?? null)
const asked = computed(() => askedVersion(route.query.version))
/** The version shown: the one asked for, or the latest. Null when the one asked for doesn't exist. */
const shown = computed(() => (asked.value === null ? latest.value : versions.value.find((v) => v.version === asked.value) ?? null))
const isLatest = computed(() => !!shown.value && shown.value.version === latest.value?.version)
useHead({ title: () => `${definition.value?.name ?? 'Definition'} · ${ws.value.name} · Orbit` })

// Earlier versions, on demand: open from the start when an earlier one is shown.
const history = ref(false)
watch(isLatest, (latestShown) => { if (!latestShown) history.value = true }, { immediate: true })
const versionTo = (v: number) => ({ query: v === latest.value?.version ? {} : { version: String(v) } })

// --- The next version: one draft at a time, each its own (a new key) ---
const drafting = ref(false)
const draftKey = ref(0)
/** The version just made here, said once above it. */
const justSaved = ref<number | null>(null)
async function newVersion() {
  if (asked.value !== null) await navigateTo({ query: {} }, { replace: true }) // a draft starts from the latest
  justSaved.value = null
  draftKey.value++
  drafting.value = true
}
function onSaved(made: DefinitionDetail) {
  definition.value = made
  justSaved.value = made.versions.at(-1)!.version
  drafting.value = false
  history.value = false
  clearNuxtData(libraryKey(ws.value.id)) // the Library shows the latest version: fetched afresh
  refreshCatalogue() // and the new version is a building block too
}
async function onRestart() {
  await Promise.all([refresh(), refreshCatalogue()])
  draftKey.value++
}

const retrying = ref(false)
async function retry() {
  retrying.value = true
  await Promise.all([refresh(), refreshCatalogue()])
  retrying.value = false
}
</script>

<template>
  <main class="mx-auto px-4 pt-10 pb-20 sm:px-6 sm:pt-14" :class="drafting ? 'max-w-5xl' : 'max-w-2xl'">
    <NuxtLink :to="libraryPath(ws.id)" class="link text-sm">‹ Definitions</NuxtLink>

    <div v-if="(!definition && pending) || (!notFound && !catalogueAnswer && cataloguePending)" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner />
      Loading…
    </div>

    <section v-else-if="notFound" class="mt-6 rounded-3xl border border-slate-200/80 bg-white p-8 shadow-sm" aria-labelledby="not-found" data-definition-not-found>
      <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This Definition isn’t here</h1>
      <p class="mt-2 text-slate-500">It isn’t one of {{ ws.name }}’s Definitions.</p>
    </section>

    <div v-else-if="!definition || !latest || !catalogueAnswer" class="mt-6 rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-definition-failed>
      <p class="font-medium text-slate-900">We couldn’t load this Definition</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <template v-else>
      <div class="mt-6 flex items-start gap-3">
        <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-600">
          <DefinitionsIcon name="definition" class="size-5" />
        </span>
        <div class="min-w-0">
          <h1 id="definition-name" class="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] text-slate-900">{{ definition.name }}</h1>
          <p class="mt-1 text-sm text-slate-500" data-definition-latest>
            {{ versions.length === 1 ? 'Version 1' : `${versions.length} versions · latest is version ${latest.version}` }}
          </p>
        </div>
      </div>

      <NextVersion
        v-if="drafting"
        :key="draftKey"
        :workspace-id="ws.id"
        :definition-id="definition.id"
        :base="latest"
        :catalogue="catalogue"
        @saved="onSaved"
        @close="drafting = false"
        @stale="refresh(); refreshCatalogue()"
        @restart="onRestart"
      />

      <section v-else-if="!shown" class="mt-6 rounded-3xl border border-slate-200/80 bg-white p-8 shadow-sm" data-version-not-found>
        <h2 class="text-xl font-semibold tracking-tight text-slate-900">There’s no version {{ asked }}</h2>
        <p class="mt-2 text-slate-500">{{ definition.name }} has {{ versions.length === 1 ? 'one version' : `versions 1 to ${latest.version}` }}.</p>
        <NuxtLink :to="versionTo(latest.version)" class="link mt-3 inline-block text-sm">Show version {{ latest.version }}, the latest</NuxtLink>
      </section>

      <section v-else class="animate-rise mt-6 rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm sm:p-8" aria-labelledby="version-title" data-definition-detail>
        <p v-if="justSaved === shown.version" class="mb-5 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200" role="status" data-version-saved>
          Version {{ shown.version }} is saved.<template v-if="shown.version > 1"> Version {{ shown.version - 1 }} is exactly as it was.</template>
        </p>

        <div class="flex flex-wrap items-center gap-2">
          <h2 id="version-title" class="text-lg font-semibold tracking-tight text-slate-900" data-definition-version>Version {{ shown.version }}</h2>
          <span class="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600" data-published-badge>Published{{ isLatest ? ' · latest' : '' }}</span>
          <span class="text-sm text-slate-500">{{ propertyCount(shown.fields.length) }}</span>
        </div>

        <p v-if="!isLatest" class="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600 ring-1 ring-slate-200/70" data-earlier-version>
          This is an earlier version, exactly as it was published.
          <NuxtLink :to="versionTo(latest.version)" class="link">Show version {{ latest.version }}, the latest</NuxtLink>
        </p>

        <h3 class="mt-6 text-xs font-medium text-slate-500">Properties</h3>
        <!-- The whole contract: local objects open, references naming exactly the version they use, unfolding to it -->
        <div class="mt-2 rounded-2xl px-3 py-2 ring-1 ring-slate-200/80" data-definition-properties>
          <ContractTree :key="shown.version" :fields="shown.fields" :catalogue="catalogue" :version-href="versionHref" />
        </div>
        <p class="mt-4 text-sm text-pretty text-slate-500">A version never changes: whatever relies on version {{ shown.version }} can always rely on exactly this.</p>

        <div v-if="definition.mayCreateVersions" class="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
          <button type="button" class="rounded-full px-4 py-2 text-sm font-medium text-accent-700 ring-1 ring-accent-200 transition hover:bg-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" data-new-version @click="newVersion">
            New version
          </button>
          <span class="text-sm text-slate-500">Starts as a draft from version {{ latest.version }}, the latest.</span>
        </div>

        <section v-if="versions.length > 1" class="mt-6 border-t border-slate-100 pt-5">
          <button
            type="button"
            class="flex w-full items-center gap-2 rounded-lg text-left text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :aria-expanded="history"
            aria-controls="definition-versions"
            data-version-history
            @click="history = !history"
          >
            Version history <span class="text-xs font-normal text-slate-500">{{ versions.length }}</span>
            <DefinitionsIcon name="chevron" class="ml-auto size-4 text-slate-400 transition-transform" :class="{ 'rotate-90': history }" />
          </button>
          <nav v-show="history" id="definition-versions" class="mt-2" aria-label="Versions">
            <ul class="flex flex-col gap-1">
              <li v-for="v in [...versions].reverse()" :key="v.version">
                <NuxtLink
                  :to="versionTo(v.version)"
                  replace
                  :aria-current="v.version === shown.version ? 'page' : undefined"
                  class="flex items-center justify-between rounded-xl px-3 py-2 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="v.version === shown.version ? 'bg-accent-50 font-medium text-accent-800' : 'text-slate-700 hover:bg-slate-50'"
                  :data-version-link="v.version"
                >
                  <span>Version {{ v.version }}<template v-if="v.version === latest.version"> · latest</template></span>
                  <span class="text-xs text-slate-500">{{ propertyCount(v.fields.length) }}</span>
                </NuxtLink>
              </li>
            </ul>
          </nav>
        </section>
      </section>
    </template>
  </main>
</template>
