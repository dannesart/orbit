<script setup lang="ts">
// One Definition's Studio, adapted from the approved experiment's editor (d166c65, DefinitionEditor.vue)
// for persistent Definitions: its identity always in view (icon, colour, name, description), and three
// parts moved between freely, each keeping its state:
//
//   General  its current name, description and appearance (DefinitionGeneral): metadata, with its own
//            Save; never a version.
//   Model    a published version, read-only (the latest unless ?version=N asks for an earlier one),
//            with every version beside it; or a draft of the next version from the latest
//            (NextVersion), published only once the server has made it.
//   Preview  an example of the version shown, or of the draft: illustrative only, never sent or kept,
//            never needed to publish anything (LivePreview).
//
// Metadata and versions are separate operations: there's no Save that changes both. A Definition that
// isn't in this workspace is simply not found; loading and failure are said as what they are.
import type { DefinitionCatalogue, DefinitionDetail } from '~~/server/utils/definitions'
import { definitionCatalogue } from '~/definitions/catalogue'
import ContractTree from '~/definitions/ContractTree.vue'
import DefinitionGeneral from '~/definitions/DefinitionGeneral.vue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { type Draft, draftFrom } from '~/definitions/draft'
import { askedVersion, catalogueKey, libraryKey, libraryPath, propertyCount, statusOf, versionPath } from '~/definitions/library'
import LivePreview from '~/definitions/LivePreview.vue'
import NextVersion from '~/definitions/NextVersion.vue'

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
const otherNames = computed(() => catalogue.value.blocks.filter((b) => b.id !== id.value).map((b) => b.name))
useHead({ title: () => `${definition.value?.name ?? 'Definition'} · ${ws.value.name} · Orbit` })
const versionTo = (v: number) => ({ query: v === latest.value?.version ? {} : { version: String(v) } })

// --- General, Model, Preview: moved between freely, each keeping its state ---
type Part = 'general' | 'model' | 'preview'
const PARTS: { key: Part; label: string }[] = [{ key: 'general', label: 'General' }, { key: 'model', label: 'Model' }, { key: 'preview', label: 'Preview' }]
const part = ref<Part>('model')
/** Preview is made the first time it's opened, then kept. */
const previewed = ref(false)
watch(part, (now) => { if (now === 'preview') previewed.value = true })
const tabs = useTemplateRef<HTMLElement>('tabs')
function onTabKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  const i = (PARTS.findIndex((p) => p.key === part.value) + step + PARTS.length) % PARTS.length
  part.value = PARTS[i]!.key
  nextTick(() => tabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}

// --- The next version: one draft at a time, each its own (a new key) ---
const drafting = ref(false)
const draftKey = ref(0)
const draft = ref<Draft | null>(null)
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
  clearNuxtData(libraryKey(ws.value.id)) // the Library shows the latest version: fetched afresh
  refreshCatalogue() // and the new version is a building block too
}
async function onRestart() {
  await Promise.all([refresh(), refreshCatalogue()])
  draftKey.value++
}
// Metadata saved: the identity shows it at once; the Library and the catalogue fetch it afresh.
function onGeneralSaved(made: DefinitionDetail) {
  definition.value = made
  clearNuxtData(libraryKey(ws.value.id))
  refreshCatalogue()
}

// What the Preview tries: the draft while there is one, otherwise the version shown.
const previewFields = computed(() => (drafting.value && draft.value ? draft.value.fields : shown.value ? draftFrom(shown.value).fields : []))
const previewSubject = computed(() => (drafting.value && latest.value ? `Draft of version ${latest.value.version + 1}` : shown.value ? `Version ${shown.value.version}` : ''))
const previewKey = computed(() => (drafting.value ? `draft-${draftKey.value}` : `version-${shown.value?.version}`))

const retrying = ref(false)
async function retry() {
  retrying.value = true
  await Promise.all([refresh(), refreshCatalogue()])
  retrying.value = false
}
const tab = 'flex-1 rounded-full px-4 py-1.5 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 sm:flex-none'
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12">
    <NuxtLink :to="libraryPath(ws.id)" class="link text-sm">‹ Definitions</NuxtLink>

    <div v-if="(!definition && pending) || (!notFound && !catalogueAnswer && cataloguePending)" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner />
      Loading…
    </div>

    <section v-else-if="notFound" class="mt-6 max-w-xl rounded-3xl border border-slate-200/80 bg-white p-8 shadow-sm" aria-labelledby="not-found" data-definition-not-found>
      <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This Definition isn’t here</h1>
      <p class="mt-2 text-slate-500">It isn’t one of {{ ws.name }}’s Definitions.</p>
    </section>

    <div v-else-if="!definition || !latest || !catalogueAnswer" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-definition-failed>
      <p class="font-medium text-slate-900">We couldn’t load this Definition</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <template v-else>
      <!-- Its identity, always in view -->
      <header class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-4" data-studio-header>
        <div class="flex min-w-0 flex-1 basis-72 items-center gap-3">
          <DefinitionTile :appearance="definition" size="lg" />
          <div class="min-w-0">
            <h1 id="definition-name" class="text-2xl leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] text-slate-900">{{ definition.name }}</h1>
            <p class="truncate text-sm text-slate-500" data-definition-latest>
              <template v-if="definition.description">{{ definition.description }} · </template>v{{ latest.version }}
            </p>
          </div>
        </div>
        <div ref="tabs" class="flex w-full rounded-full bg-slate-100 p-1 sm:w-auto" role="tablist" aria-label="Definition" @keydown="onTabKey">
          <button
            v-for="p in PARTS"
            :id="`part-${p.key}`"
            :key="p.key"
            type="button"
            role="tab"
            :aria-selected="part === p.key"
            :aria-controls="`panel-${p.key}`"
            :tabindex="part === p.key ? 0 : -1"
            :class="[tab, part === p.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
            :data-part="p.key"
            @click="part = p.key"
          >
            {{ p.label }}<span v-if="p.key === 'model' && drafting" class="ml-1.5 inline-block size-1.5 rounded-full bg-amber-500 align-middle" aria-label="(a draft is open)" />
          </button>
        </div>
      </header>

      <!-- General -->
      <section v-show="part === 'general'" id="panel-general" role="tabpanel" aria-labelledby="part-general" class="mt-6 rounded-3xl border border-slate-200/80 bg-white p-4 sm:p-8">
        <DefinitionGeneral :definition="definition" :workspace-id="ws.id" :workspace-name="ws.name" :other-names="otherNames" @saved="onGeneralSaved" />
      </section>

      <!-- Model -->
      <section v-show="part === 'model'" id="panel-model" role="tabpanel" aria-labelledby="part-model" class="mt-6">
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
          @draft="draft = $event"
        />

        <section v-else-if="!shown" class="max-w-xl rounded-3xl border border-slate-200/80 bg-white p-8" data-version-not-found>
          <h2 class="text-xl font-semibold tracking-tight text-slate-900">There’s no version {{ asked }}</h2>
          <NuxtLink :to="versionTo(latest.version)" class="link mt-3 inline-block text-sm">Show version {{ latest.version }}, the latest</NuxtLink>
        </section>

        <div v-else class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_15rem]">
          <section class="min-w-0 rounded-3xl border border-slate-200/80 bg-white p-4 sm:p-8" aria-labelledby="version-title" data-definition-detail>
            <p v-if="justSaved === shown.version" class="mb-5 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800 ring-1 ring-emerald-200" role="status" data-version-saved>
              Version {{ shown.version }} is saved.<template v-if="shown.version > 1"> Version {{ shown.version - 1 }} is exactly as it was.</template>
            </p>
            <div class="flex flex-wrap items-center gap-x-2 gap-y-2">
              <h2 id="version-title" class="text-lg font-semibold tracking-tight text-slate-900" data-definition-version>Version {{ shown.version }}</h2>
              <span class="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600" data-published-badge>
                <DefinitionsIcon name="lock" class="mr-0.5 inline size-3 -translate-y-px" />Published{{ isLatest ? ' · latest' : '' }}
              </span>
              <span class="text-sm text-slate-500">{{ propertyCount(shown.fields.length) }}</span>
              <span v-if="shown.name !== definition.name" class="text-sm text-slate-500" data-published-as>· published as {{ shown.name }}</span>
              <button v-if="definition.mayCreateVersions" type="button" class="ml-auto rounded-full px-4 py-1.5 text-sm font-medium text-accent-700 ring-1 ring-accent-200 transition hover:bg-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :title="`A draft from version ${latest.version}, the latest`" data-new-version @click="newVersion">
                New version
              </button>
            </div>
            <p v-if="!isLatest" class="mt-3 text-sm text-slate-500" data-earlier-version>
              An earlier version, exactly as published. <NuxtLink :to="versionTo(latest.version)" class="link">Show the latest</NuxtLink>
            </p>
            <!-- The whole contract: local objects open, references naming exactly the version they use, unfolding to it -->
            <div class="mt-5 rounded-2xl px-3 py-2 ring-1 ring-slate-200/80" data-definition-properties>
              <ContractTree :key="shown.version" :fields="shown.fields" :catalogue="catalogue" :version-href="versionHref" />
            </div>
          </section>

          <!-- Every version: always in view on wide screens -->
          <nav class="self-start" aria-label="Versions" data-version-history>
            <h2 class="px-1 text-xs font-medium text-slate-500">Versions <span class="text-slate-400">{{ versions.length }}</span></h2>
            <ul class="mt-2 flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
              <li v-for="v in [...versions].reverse()" :key="v.version" class="shrink-0">
                <NuxtLink
                  :to="versionTo(v.version)"
                  replace
                  :aria-current="v.version === shown.version ? 'page' : undefined"
                  class="flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="v.version === shown.version ? 'bg-accent-50 font-medium text-accent-800' : 'text-slate-700 hover:bg-white'"
                  :data-version-link="v.version"
                >
                  <span>Version {{ v.version }}<template v-if="v.version === latest.version"> · latest</template></span>
                  <span class="hidden text-xs text-slate-500 lg:inline">{{ propertyCount(v.fields.length) }}</span>
                </NuxtLink>
              </li>
            </ul>
          </nav>
        </div>
      </section>

      <!-- Preview -->
      <section v-if="previewed" v-show="part === 'preview'" id="panel-preview" role="tabpanel" aria-labelledby="part-preview" class="mt-6 rounded-3xl border border-slate-200/80 bg-white p-4 sm:p-8">
        <LivePreview :key="previewKey" :fields="previewFields" :subject="previewSubject" :name="definition.name" :appearance="definition" id-prefix="preview" :catalogue="catalogue" />
      </section>
    </template>
  </main>
</template>
