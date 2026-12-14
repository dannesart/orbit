<!--
  The Input's sample, in a focused panel beside the canvas (a sheet on phones): illustrative
  information for its exact Definition version, laid out by the contract (ExampleValues), with what's
  wrong at each place and what's still needed said plainly. Edits go into the draft as they're made and
  are kept there until Save draft, like every other draft change.

  A sample is a transitional bridge (to Test cases), not a domain concept of its own. It's honest about
  what it is: illustrative, visible to everyone in the workspace, and never what a run starts with:
  someone running the Workflow may choose to start from it, deliberately. Nothing else uses it.
-->
<script setup lang="ts">
import type { DefinitionRef, PropertyPath } from '#shared/features/definitions'
import { type AuthoredObject, type AuthoredValue, exampleReadiness } from '#shared/features/exampleData'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import { clearPlace, exampleFields, problemsOf, setAuthored, standingWords } from './exampleEditor'
import ExampleValues from './ExampleValues.vue'

const props = defineProps<{ definition: DefinitionRef; sample: AuthoredObject | undefined; catalogue: Catalogue; editable: boolean }>()
const emit = defineEmits<{ back: []; change: [sample: AuthoredObject] }>()

const values = computed<AuthoredObject>(() => props.sample ?? {})
const version = computed(() => props.catalogue.resolve(props.definition))
const fields = computed(() => (version.value ? exampleFields(version.value.fields, props.catalogue.resolve) : []))
const readiness = computed(() => exampleReadiness({ definition: props.definition, values: values.value }, props.catalogue.resolve))
const standing = computed(() => standingWords(readiness.value))
const problems = computed(() => problemsOf(readiness.value))
const appearance = computed(() => props.catalogue.find(props.definition.id)?.appearance ?? null)

function set(path: PropertyPath, value: AuthoredValue | undefined) {
  if (!props.editable) return
  emit('change', value === undefined ? clearPlace(fields.value, values.value, path) : setAuthored(values.value, path, value))
}
const panel = useTemplateRef<HTMLElement>('panel')
onMounted(() => panel.value?.querySelector<HTMLElement>('[data-sample-back]')?.focus())
</script>

<template>
  <aside
    ref="panel"
    aria-labelledby="sample-panel-title"
    class="fixed inset-x-0 top-16 bottom-0 z-20 flex animate-rise flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white shadow-overlay lg:absolute lg:inset-x-auto lg:top-4 lg:right-4 lg:bottom-4 lg:w-[32rem] lg:rounded-3xl lg:shadow-float"
    data-sample-panel
    @keydown.escape="emit('back')"
  >
    <div class="flex items-start gap-3 border-b border-slate-100 px-5 pt-4 pb-3">
      <button type="button" class="btn-icon btn-sm" aria-label="Back to the Input" data-sample-back @click="emit('back')">
        <span aria-hidden="true" class="text-base leading-none">‹</span>
      </button>
      <div class="min-w-0 flex-1">
        <h2 id="sample-panel-title" class="text-sm font-semibold text-slate-900">Sample</h2>
        <p class="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-slate-600">
          <DefinitionTile :appearance="appearance" size="xs" />
          <span class="truncate">{{ catalogue.label(definition) }}</span>
        </p>
      </div>
      <span
        v-if="sample"
        class="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium"
        :class="standing.tone === 'problem' ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200' : standing.tone === 'ready' ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-600'"
        :data-sample-standing="standing.tone"
      >{{ standing.label }}</span>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      <p class="mb-4 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-pretty text-slate-600 ring-1 ring-slate-200/70" data-sample-meaning>
        Illustrative only, so keep it free of real or personal information: everyone in this workspace can see it.
        It never runs by itself. Whoever runs this Workflow can choose to start from it.
      </p>
      <p v-if="!version" class="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
        {{ catalogue.label(definition) }} can’t be found in this workspace, so there’s nothing to fill in.
      </p>
      <template v-else>
        <details v-if="sample && problems.list.length" class="mb-3 rounded-xl bg-amber-50/60 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200" data-sample-problems open>
          <summary class="cursor-pointer font-medium">{{ problems.list.length === 1 ? '1 thing to fix' : `${problems.list.length} things to fix` }}</summary>
          <ul class="mt-1.5 list-disc pl-5 text-xs"><li v-for="p in problems.list" :key="p">{{ p }}</li></ul>
        </details>
        <ExampleValues :fields="fields" :values="values" :by-path="sample ? problems.byPath : {}" :editable="editable" :catalogue="catalogue" id-prefix="sample" :set="set" />
        <div v-if="editable && sample" class="mt-4 flex justify-end">
          <button type="button" class="link text-sm text-slate-500" data-remove-sample @click="emit('change', {})">Remove the sample</button>
        </div>
        <p v-if="!editable" class="mt-4 text-xs text-slate-500">Only this Workflow’s maker, the owner and stewards can change it.</p>
      </template>
    </div>
  </aside>
</template>
