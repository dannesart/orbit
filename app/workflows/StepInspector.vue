<!--
  The selected step, minimally: what it is (its exact identity), how it's set up, and its
  connections, with only what can be done today.

  Example data: the Definition version it's pinned to (as the Library shows it) and how its example
  stands, with the way to its information (ExamplePanel) and, for those who may edit, to choose or
  change its Definition (DefinitionPicker). A Feature step: what its exact version needs set up, as
  Orbit's Feature catalogue specifies it, and a link to that version's specification in the Feature
  Library (in a new tab, so nothing here, unsaved work included, is left); and what it would receive,
  by intention, from what connects to it (never that anything has run or arrived).
 Those who may edit can connect it onward (the
  keyboard's way to connect, besides dragging), disconnect, and remove it. Removing a connected step
  says first which connections go with it. Floating beside the canvas; a sheet on phones.
-->
<script setup lang="ts">
import { type WorkflowGraph, checkConnection, stepLabel } from '#shared/features/workflowGraph'
import type { DefinitionRef } from '#shared/features/definitions'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DefinitionPicker from './DefinitionPicker.vue'
import { incomingContract } from './exampleEditor'
import StepIcon from './StepIcon.vue'
import { type StepLook, configuredByMapping, featureSpecPath, iconOf, specOf, stepCard, stepLinks } from './steps'
import type { MappingStanding } from '~/mappings/standing'

const props = defineProps<{
  graph: WorkflowGraph
  id: string
  editable: boolean
  workspaceId: string
  /** The workspace's Definitions; null while loading, or when they couldn't be loaded (`catalogueFailed`). */
  catalogue: Catalogue | null
  catalogueFailed?: boolean
  look?: StepLook
  /** How its Mapping stands, for a step configured by one (null while loading or unknown). */
  mapping?: MappingStanding | null
  /** Whether the step is in the Workflow's saved draft (Mapping Studio works with the saved Workflow). */
  saved?: boolean
  /** What a Transform step applied builds, by step: what it hands on. */
  applied?: (stepId: string) => DefinitionRef | null
}>()
const emit = defineEmits<{ close: []; connect: [target: string]; disconnect: [key: string]; remove: []; choose: [ref: DefinitionRef]; editExample: []; openMapping: [] }>()

const step = computed(() => props.graph.steps.find((s) => s.id === props.id)!)
const card = computed(() => stepCard(props.graph, step.value, props.look))
const example = computed(() => (step.value.kind === 'example' ? step.value.example : undefined))
const picking = ref(false)
watch(() => props.id, () => { picking.value = false })
const incoming = computed(() => (step.value.kind === 'feature' ? incomingContract(props.graph, props.id, props.applied) : null))
const mapped = computed(() => configuredByMapping(step.value))
const spec = computed(() => specOf(step.value))
const specHref = computed(() => (step.value.kind === 'feature' ? featureSpecPath(props.workspaceId, step.value.feature) : null))
const label = (ref: DefinitionRef) => props.catalogue?.label(ref) ?? `v${ref.version}`
const appearanceOf = (ref: DefinitionRef) => props.catalogue?.find(ref.id)?.appearance ?? null
function choose(ref: DefinitionRef) {
  picking.value = false
  emit('choose', ref)
}
const links = computed(() => stepLinks(props.graph, props.id))
/** Where it may hand on to now, by Orbit's rules (none while it already hands on). */
const targets = computed(() => props.graph.steps
  .filter((s) => checkConnection(props.graph, { source: props.id, target: s.id }).ok)
  .map((s) => ({ id: s.id, label: stepLabel(props.graph, s.id) })))
const choice = ref('')
function connectChosen() {
  if (!choice.value) return
  emit('connect', choice.value)
  choice.value = ''
}
</script>

<template>
  <aside
    :aria-label="`${card.title}: inspector`"
    class="fixed inset-x-0 bottom-0 z-20 flex max-h-[60dvh] animate-rise flex-col overflow-y-auto rounded-t-3xl border border-slate-200/80 bg-white shadow-overlay lg:absolute lg:inset-x-auto lg:top-4 lg:right-4 lg:bottom-auto lg:max-h-[calc(100%-2rem)] lg:w-[22rem] lg:rounded-3xl lg:shadow-float"
    data-step-inspector
    @keydown.escape="emit('close')"
  >
    <div class="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-200 lg:hidden" aria-hidden="true" />
    <div class="flex items-start gap-3 px-5 pt-3 lg:pt-4">
      <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600" aria-hidden="true"><StepIcon :name="iconOf(step)" class="size-4" /></span>
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-semibold text-slate-900" data-inspector-title>{{ card.title }}</h2>
        <p class="truncate text-xs text-slate-500" data-inspector-identity>{{ card.identity ? `${card.kind} · ${card.identity}` : card.kind }}</p>
      </div>
      <button type="button" class="btn-icon btn-sm" aria-label="Close" data-close-inspector @click="emit('close')">
        <StepIcon name="close" class="size-4" />
      </button>
    </div>

    <div class="px-5 pt-3 pb-5 text-sm">
      <!-- Example data: its Definition, pinned, and how its example stands -->
      <section v-if="step.kind === 'example'" aria-label="Its example" data-inspector-example>
        <p v-if="catalogueFailed" class="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200">This workspace’s Definitions couldn’t be loaded. Nothing was changed.</p>
        <p v-else-if="!catalogue" class="text-xs text-slate-500">Loading this workspace’s Definitions…</p>
        <template v-else-if="example && !picking">
          <div class="flex items-center gap-2.5 rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70" data-inspector-contract>
            <DefinitionTile :appearance="appearanceOf(example.definition)" size="sm" />
            <span class="min-w-0 flex-1">
              <span class="block truncate font-medium text-slate-900">{{ label(example.definition) }}</span>
              <span class="block text-xs text-slate-500">This exact version, whatever is published later</span>
            </span>
          </div>
          <p
            class="mt-2.5 flex items-center gap-1.5 text-xs font-medium"
            :class="card.tone === 'problem' ? 'text-amber-800' : card.tone === 'ready' ? 'text-emerald-700' : 'text-slate-500'"
            :data-inspector-standing="card.tone"
          >{{ card.note }}</p>
          <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="button" class="btn-primary btn-compact" data-edit-example @click="emit('editExample')">
              {{ editable ? 'Edit example information' : 'View example information' }}
            </button>
            <button v-if="editable" type="button" class="link text-sm" data-change-definition @click="picking = true">Change Definition</button>
          </div>
        </template>
        <template v-else-if="editable">
          <p v-if="!example" class="mb-3 text-slate-600">Choose the Definition its example information follows.</p>
          <DefinitionPicker :catalogue="catalogue" :current="example?.definition ?? null" id-prefix="inspector" @choose="choose" @cancel="picking = false" />
        </template>
        <p v-else class="text-slate-600">No Definition has been chosen yet.</p>
      </section>
      <!-- A Transform step: its Mapping, applied and draft said apart, and the way into Mapping Studio -->
      <section v-else-if="mapped" aria-label="Its Mapping" data-inspector-mapping>
        <div class="rounded-xl bg-slate-50 px-3 py-2.5 ring-1 ring-slate-200/70">
          <p class="flex items-center gap-1.5 text-sm font-medium" :class="mapping?.tone === 'ready' ? 'text-emerald-700' : mapping?.tone === 'problem' ? 'text-amber-800' : 'text-slate-700'" data-inspector-mapping-note>
            <svg v-if="mapping?.tone === 'ready'" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="size-3.5 shrink-0" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" /></svg>
            {{ mapping ? mapping.note : 'Loading its Mapping…' }}
          </p>
          <p v-if="mapping?.builds" class="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-slate-600">
            <span class="shrink-0 text-slate-500">Builds</span>
            <DefinitionTile :appearance="appearanceOf(mapping.builds)" size="xs" />
            <span class="truncate">{{ label(mapping.builds) }}</span>
          </p>
          <p v-if="mapping?.draft" class="mt-1 text-xs text-slate-500" data-inspector-mapping-draft>{{ mapping.draft }}</p>
        </div>
        <div class="mt-3">
          <button v-if="saved !== false" type="button" class="btn-primary btn-compact" data-open-mapping @click="emit('openMapping')">
            {{ !editable ? 'View Mapping' : mapping?.started ? 'Edit Mapping' : 'Set up Mapping' }}
          </button>
          <p v-else class="text-xs text-slate-600" data-mapping-save-first>Save the Workflow first: Mapping Studio works with the Workflow as saved, and this step is new.</p>
        </div>
        <p v-if="spec && specHref" class="mt-3">
          <a :href="specHref" target="_blank" rel="noopener" class="link text-sm" data-feature-spec>How {{ spec.name }} v{{ spec.version }} works</a>
          <span class="text-xs text-slate-500"> (opens in a new tab)</span>
        </p>
      </section>
      <template v-else>
        <p class="text-slate-600" data-inspector-note>
          <template v-if="spec?.configuration === null">Nothing to set up.</template>
          <template v-else-if="spec?.configuration">Not set up yet. It needs {{ spec.configuration.name.replace(/^A /, 'a ') }}<template v-if="spec.implementation.configuration === 'not-built'">, which can’t be made in Orbit yet</template>.</template>
          <template v-else>Not set up yet.</template>
        </p>
        <p v-if="spec && specHref" class="mt-2">
          <a :href="specHref" target="_blank" rel="noopener" class="link text-sm" data-feature-spec>How {{ spec.name }} v{{ spec.version }} works</a>
          <span class="text-xs text-slate-500"> (opens in a new tab)</span>
        </p>
      </template>

      <div v-if="incoming && incoming.kind !== 'none'" class="mt-3 rounded-xl bg-slate-50 px-3 py-2.5 text-xs ring-1 ring-slate-200/70" data-inspector-incoming>
        <p class="font-medium text-slate-500">Would receive</p>
        <p v-if="incoming.kind === 'known'" class="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-slate-900">
          <DefinitionTile :appearance="appearanceOf(incoming.definition)" size="xs" />
          <span class="truncate">{{ label(incoming.definition) }}</span>
        </p>
        <p v-else class="mt-1 text-slate-600">
          {{ incoming.reason === 'configured' ? `What ${stepLabel(graph, incoming.from)} makes isn’t known until it’s set up.` : incoming.reason === 'unconfigured_example' ? 'Its Example data has no Definition yet.' : 'Nothing reaches it yet.' }}
        </p>
        <p class="mt-1 text-slate-500">What it’s meant to get, from how the steps are connected. Nothing has run.</p>
      </div>

      <dl class="mt-4 grid gap-2 border-t border-slate-100 pt-4" data-inspector-links>
        <div class="flex items-center gap-2">
          <dt class="w-24 shrink-0 text-xs text-slate-500">Receives from</dt>
          <dd class="flex min-w-0 flex-1 items-center gap-2">
            <span class="truncate text-slate-900">{{ step.kind === 'example' ? 'Nothing: it starts the flow' : links.from?.label ?? 'Nothing yet' }}</span>
            <button v-if="editable && links.from" type="button" class="link ml-auto shrink-0 text-xs" data-disconnect="from" @click="emit('disconnect', links.from.key)">Disconnect</button>
          </dd>
        </div>
        <div class="flex items-center gap-2">
          <dt class="w-24 shrink-0 text-xs text-slate-500">Hands on to</dt>
          <dd class="flex min-w-0 flex-1 items-center gap-2">
            <span class="truncate text-slate-900">{{ links.to?.label ?? 'Nothing yet' }}</span>
            <button v-if="editable && links.to" type="button" class="link ml-auto shrink-0 text-xs" data-disconnect="to" @click="emit('disconnect', links.to.key)">Disconnect</button>
          </dd>
        </div>
      </dl>

      <!-- Connecting from the keyboard (or instead of dragging) -->
      <form v-if="editable && !links.to && targets.length" class="mt-3 flex items-center gap-2" data-connect-form @submit.prevent="connectChosen">
        <label for="connect-to" class="sr-only">Hand on to</label>
        <select id="connect-to" v-model="choice" class="field-compact min-w-0 flex-1 pr-8" data-connect-select>
          <option value="">Hand on to…</option>
          <option v-for="t in targets" :key="t.id" :value="t.id">{{ t.label }}</option>
        </select>
        <button type="submit" class="btn-primary btn-compact" :disabled="!choice" data-connect-submit>Connect</button>
      </form>

      <div v-if="editable" class="mt-5 border-t border-slate-100 pt-4">
        <button type="button" class="btn-danger btn-compact" data-remove-step @click="emit('remove')">
          <StepIcon name="trash" class="size-4" />
          Remove step
        </button>
      </div>
    </div>
  </aside>
</template>
