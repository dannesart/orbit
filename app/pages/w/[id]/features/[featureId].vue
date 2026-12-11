<script setup lang="ts">
// One Feature, read-only: its identity always in view, then one exact version's specification (the
// latest unless ?version=N asks for another), as Orbit's Feature catalogue has it
// (shared/features/featureCatalogue.ts). Two columns from lg up:
//
//   main   the specification, in four parts moved between freely (the Definition Studio's tab
//          pattern): Overview (purpose, effects), Contracts (its kind of contract, what it takes and
//          hands on, what it accepts, its configuration), Behaviour (behaviour, operations, failure
//          conditions) and Examples (illustrations, never runs).
//   beside it, whatever tab is open: what Orbit can do with this version today (specified,
//          selectable, configurable, executable: each its own fact, availabilityOf), and which
//          version this is (the Studio's version menu), with its exact identity and origin.
//
// A specification is not evidence that anything has run, and nothing here says so. The way back is
// the rail's on wide screens and the top left below lg (workspaceBack), as on every page below a place.
import { featureById, featureKey, originWords } from '#shared/features/featureCatalogue'
import { askedVersion } from '~/definitions/library'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import VersionMenu from '~/definitions/VersionMenu.vue'
import FeatureTile from '~/features/FeatureTile.vue'
import { SPEC_PARTS, type SpecPart, availabilityOf, contractKindWords, dataText, featurePath } from '~/features/library'

const { workspace: ws } = useCurrentWorkspace()
const route = useRoute()
const back = computed(() => workspaceBack(route.path, ws.value.id))

const feature = computed(() => featureById(String(route.params.featureId)))
const latest = computed(() => feature.value?.versions.at(-1) ?? null)
const asked = computed(() => askedVersion(route.query.version))
/** The version shown: the one asked for, or the latest. Null when the one asked for doesn't exist. */
const shown = computed(() => (asked.value === null ? latest.value : feature.value?.versions.find((v) => v.version === asked.value) ?? null))
const versionTo = (v: number) => ({ query: v === latest.value?.version ? {} : { version: String(v) } })
const availability = computed(() => (shown.value ? availabilityOf(shown.value) : []))
const kind = computed(() => (shown.value ? contractKindWords(shown.value.contract) : null))
const before = computed(() => shown.value?.failures.filter((f) => f.when === 'before') ?? [])
const during = computed(() => shown.value?.failures.filter((f) => f.when === 'during') ?? [])
useHead({ title: () => `${feature.value?.name ?? 'Feature'} · ${ws.value.name} · Orbit` })

// --- Overview, Contracts, Behaviour, Examples: moved between freely ---
const part = ref<SpecPart>('overview')
const tabs = useTemplateRef<HTMLElement>('tabs')
function onTabKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  const i = (SPEC_PARTS.findIndex((p) => p.key === part.value) + step + SPEC_PARTS.length) % SPEC_PARTS.length
  part.value = SPEC_PARTS[i]!.key
  nextTick(() => tabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}
// Four parts, so a little tighter than the Studio's three on a phone: they fit a 360px screen.
const tab = 'inline-flex h-10 flex-1 items-center justify-center rounded-full px-2 text-sm sm:px-4 font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 sm:flex-none'

const dots = { yes: 'bg-emerald-500', no: 'bg-amber-500', none: 'bg-slate-300' } as const
const heading = 'text-base font-semibold tracking-tight text-slate-900'
const section = 'mt-8 border-t border-slate-100 pt-6 first:mt-0 first:border-t-0 first:pt-0'
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-7xl lg:px-0 lg:pb-12">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />

    <section v-if="!feature || !latest" class="mt-6 max-w-xl card p-8" aria-labelledby="not-found" data-feature-not-found>
      <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This Feature isn’t here</h1>
      <p class="mt-2 text-slate-500">It isn’t one of the Features Orbit has.</p>
    </section>

    <template v-else>
      <!-- Its identity, always in view -->
      <header class="flex min-w-0 items-center gap-3" data-feature-header>
        <FeatureTile :glyph="feature.glyph" size="lg" />
        <div class="min-w-0">
          <h1 id="feature-name" class="page-title [overflow-wrap:anywhere]">{{ feature.name }}</h1>
          <p class="truncate text-sm text-slate-500">{{ feature.summary }} · By {{ originWords(feature.origin) }}</p>
        </div>
      </header>

      <section v-if="!shown" class="mt-6 max-w-xl card p-8" data-version-not-found>
        <h2 class="text-xl font-semibold tracking-tight text-slate-900">There’s no version {{ asked }}</h2>
        <NuxtLink :to="featurePath(ws.id, feature.id)" class="link mt-3 inline-block text-sm">Show version {{ latest.version }}, the latest</NuxtLink>
      </section>

      <div v-else class="mt-6 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]" :data-feature-version="featureKey(shown)">
        <!-- Beside the specification, whatever tab is open: which version, and what Orbit can do with it today -->
        <aside class="grid gap-4 lg:sticky lg:top-6 lg:col-start-2 lg:row-start-1" aria-label="This version">
          <section class="card p-4 sm:p-5" aria-labelledby="version-title" data-feature-identity>
            <div class="flex flex-wrap items-center gap-x-2 gap-y-2">
              <VersionMenu heading-id="version-title" :versions="feature.versions" :shown="shown.version" :latest="latest.version" :to="versionTo" :detail="(v) => featureKey({ id: feature!.id, version: v })" />
              <span class="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600" data-published-badge>
                <DefinitionsIcon name="lock" class="mr-0.5 inline size-3 -translate-y-px" />Published
              </span>
            </div>
            <p v-if="shown.version !== latest.version" class="mt-2 text-sm text-slate-500" data-earlier-version>
              An earlier version, exactly as published. <NuxtLink :to="versionTo(latest.version)" class="link">Show the latest</NuxtLink>
            </p>
            <dl class="mt-3 grid gap-1.5 text-sm">
              <div class="flex items-baseline justify-between gap-3"><dt class="text-slate-500">Identity</dt><dd><code class="font-mono text-[13px] text-slate-900" data-feature-key>{{ featureKey(shown) }}</code></dd></div>
              <div class="flex items-baseline justify-between gap-3"><dt class="text-slate-500">Origin</dt><dd class="text-slate-900" data-feature-origin>{{ originWords(feature.origin) }}</dd></div>
              <div v-if="shown.name !== feature.name" class="flex items-baseline justify-between gap-3"><dt class="text-slate-500">Published as</dt><dd class="text-slate-900">{{ shown.name }}</dd></div>
            </dl>
            <p class="mt-3 text-xs text-slate-500">A step uses one exact version. Nothing moves it to another by itself.</p>
          </section>

          <section class="card p-4 sm:p-5" aria-labelledby="today" data-feature-availability>
            <h2 id="today" class="text-sm font-semibold text-slate-900">In Orbit today</h2>
            <dl class="mt-3 grid grid-cols-2 gap-x-3 gap-y-2.5 text-sm">
              <div v-for="a in availability" :key="a.key" :title="a.text" :data-availability="a.key" :data-state="a.state">
                <dt class="text-xs text-slate-500">{{ a.label }}</dt>
                <dd class="mt-0.5 flex items-center gap-1.5 font-medium text-slate-900">
                  <span class="size-1.5 shrink-0 rounded-full" :class="dots[a.state]" aria-hidden="true" />
                  {{ a.short }}<span class="sr-only">: {{ a.text }}</span>
                </dd>
              </div>
            </dl>
            <p v-if="shown.implementation.execution !== 'available'" class="mt-3 text-xs text-slate-500" data-not-run>This is what it’s specified to do. Nothing here is the result of a run.</p>
          </section>
        </aside>

        <!-- The specification, in four parts -->
        <div class="min-w-0 lg:col-start-1 lg:row-start-1">
          <div ref="tabs" class="flex w-full rounded-full bg-slate-100 p-1 sm:w-fit" role="tablist" aria-label="Specification" @keydown="onTabKey">
            <button
              v-for="p in SPEC_PARTS"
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
              {{ p.label }}
            </button>
          </div>

          <!-- Overview -->
          <section v-show="part === 'overview'" id="panel-overview" role="tabpanel" aria-labelledby="part-overview" class="mt-4 card p-4 sm:p-8" data-feature-overview>
            <section :class="section" aria-labelledby="purpose">
              <h3 id="purpose" :class="heading">Purpose</h3>
              <p class="mt-2 text-pretty text-slate-700" data-feature-purpose>{{ shown.purpose }}</p>
              <p class="mt-3 text-sm text-slate-600">
                <span class="mr-1.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700">{{ kind!.label }}</span>
                {{ kind!.text }}
              </p>
            </section>
            <section :class="section" aria-labelledby="effects" data-feature-effects>
              <h3 id="effects" :class="heading">Effects</h3>
              <ul class="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                <li v-for="e in shown.effects" :key="e">{{ e }}</li>
              </ul>
            </section>
          </section>

          <!-- Contracts -->
          <section v-show="part === 'contracts'" id="panel-contracts" role="tabpanel" aria-labelledby="part-contracts" class="mt-4 card p-4 sm:p-8" data-feature-contract>
            <section :class="section" aria-labelledby="contract">
              <h3 id="contract" :class="heading">Contract</h3>
              <p class="mt-2 text-sm text-slate-600">
                <span class="mr-1.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700" data-contract-kind>{{ kind!.label }}</span>
                {{ kind!.text }}
              </p>
              <dl class="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div class="rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70">
                  <dt class="text-xs font-medium text-slate-500">Takes</dt>
                  <dd class="mt-1 text-slate-900">{{ shown.contract.input }}</dd>
                </div>
                <div class="rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70">
                  <dt class="text-xs font-medium text-slate-500">Hands on</dt>
                  <dd class="mt-1 text-slate-900">{{ shown.contract.output }}</dd>
                </div>
              </dl>
              <ul class="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-600">
                <li v-for="a in shown.accepts" :key="a">{{ a }}</li>
              </ul>
            </section>
            <section :class="section" aria-labelledby="configuration" data-feature-configuration>
              <h3 id="configuration" :class="heading">Configuration</h3>
              <p v-if="!shown.configuration" class="mt-2 text-sm text-slate-600">Nothing to configure.</p>
              <template v-else>
                <p class="mt-2 text-sm text-slate-600">{{ shown.configuration.name }}, which says:</p>
                <ul class="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                  <li v-for="r in shown.configuration.requirements" :key="r">{{ r }}</li>
                </ul>
              </template>
            </section>
          </section>

          <!-- Behaviour -->
          <section v-show="part === 'behaviour'" id="panel-behaviour" role="tabpanel" aria-labelledby="part-behaviour" class="mt-4 card p-4 sm:p-8" data-feature-behaviour>
            <section :class="section" aria-labelledby="behaviour">
              <h3 id="behaviour" :class="heading">Behaviour</h3>
              <ul class="mt-2 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
                <li v-for="b in shown.behaviour" :key="b">{{ b }}</li>
              </ul>
            </section>

            <!-- Operations: only a version that owns some -->
            <section v-if="shown.operations.length" :class="section" aria-labelledby="operations" data-feature-operations>
              <h3 id="operations" :class="heading">Operations</h3>
              <p class="mt-2 text-sm text-slate-600">The operations this version owns, and the only ones it runs. They can be combined freely where their types allow.</p>
              <dl class="mt-3 divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200/80">
                <div v-for="o in shown.operations" :key="o.name" class="grid gap-1 px-3 py-2.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3">
                  <dt>
                    <code class="font-mono text-[13px] font-medium text-slate-900">{{ o.name }}</code>
                    <span class="block text-xs text-slate-500">{{ o.signature }}</span>
                  </dt>
                  <dd class="text-slate-700">{{ o.text }}</dd>
                </div>
              </dl>
            </section>

            <section :class="section" aria-labelledby="failures" data-feature-failures>
              <h3 id="failures" :class="heading">Failure conditions</h3>
              <h4 class="mt-3 text-xs font-semibold tracking-wide text-slate-500 uppercase">Refused before it runs</h4>
              <dl class="mt-2 grid gap-2 text-sm">
                <div v-for="f in before" :key="f.code" class="grid gap-1 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3" data-failure="before">
                  <dt><code class="font-mono text-[13px] text-slate-900">{{ f.code }}</code></dt>
                  <dd class="text-slate-700">{{ f.text }}</dd>
                </div>
              </dl>
              <h4 class="mt-5 text-xs font-semibold tracking-wide text-slate-500 uppercase">While it runs</h4>
              <dl class="mt-2 grid gap-2 text-sm">
                <div v-for="f in during" :key="f.code" class="grid gap-1 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-3" data-failure="during">
                  <dt><code class="font-mono text-[13px] text-slate-900">{{ f.code }}</code></dt>
                  <dd class="text-slate-700">{{ f.text }}</dd>
                </div>
              </dl>
            </section>
          </section>

          <!-- Examples: illustrations, never runs -->
          <section v-show="part === 'examples'" id="panel-examples" role="tabpanel" aria-labelledby="part-examples" class="mt-4 card p-4 sm:p-8" data-feature-examples>
            <p class="text-sm text-slate-500">Worked by hand from this specification, to illustrate it. They aren’t the results of a run.</p>
            <figure v-for="x in shown.examples" :key="x.title" class="mt-4 rounded-2xl p-3 ring-1 ring-slate-200/80 sm:p-4" data-feature-example>
              <figcaption class="text-sm font-medium text-slate-900">{{ x.title }}</figcaption>
              <!-- Its configuration across the top, when it has one; then what it receives beside what it hands on -->
              <div class="mt-3 grid gap-3 sm:grid-cols-2">
                <div class="min-w-0">
                  <p class="text-xs font-medium text-slate-500">Receives · {{ x.input.definition }}</p>
                  <pre class="mt-1 overflow-x-auto rounded-xl bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 ring-1 ring-slate-200/70">{{ dataText(x.input.data) }}</pre>
                </div>
                <div v-if="x.configuration" class="min-w-0 sm:col-span-2 sm:-order-1">
                  <p class="text-xs font-medium text-slate-500">Configured with</p>
                  <pre class="mt-1 rounded-xl bg-slate-50 px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap text-slate-800 ring-1 ring-slate-200/70">{{ x.configuration.join('\n') }}</pre>
                </div>
                <div class="min-w-0">
                  <p class="text-xs font-medium text-slate-500">Hands on · {{ x.output.definition }}</p>
                  <pre class="mt-1 overflow-x-auto rounded-xl bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 ring-1 ring-slate-200/70">{{ dataText(x.output.data) }}</pre>
                </div>
              </div>
              <p v-if="x.note" class="mt-2 text-xs text-slate-500">{{ x.note }}</p>
            </figure>
          </section>
        </div>
      </div>
    </template>
  </main>
</template>
