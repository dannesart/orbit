<!--
  An Example data step's information, in a focused panel beside the canvas (a sheet on phones): its
  exact Definition version (as the Library shows it), how it stands, what's wrong in a list, and every
  property laid out by the contract (ExampleValues), with what's wrong at each place. Edits go into the
  draft as they're made and are kept there until Save draft, like every other draft change. The
  canvas card stays compact: no property is ever edited on it.
-->
<script setup lang="ts">
import type { PropertyPath } from '#shared/features/definitions'
import { type AuthoredValue, type ExampleConfig, exampleReadiness } from '#shared/features/exampleData'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import { clearPlace, exampleFields, problemsOf, setAuthored, standingWords } from './exampleEditor'
import ExampleValues from './ExampleValues.vue'
import StepIcon from './StepIcon.vue'

const props = defineProps<{ example: ExampleConfig; catalogue: Catalogue; editable: boolean }>()
const emit = defineEmits<{ back: []; change: [example: ExampleConfig] }>()

const version = computed(() => props.catalogue.resolve(props.example.definition))
const fields = computed(() => (version.value ? exampleFields(version.value.fields, props.catalogue.resolve) : []))
const readiness = computed(() => exampleReadiness(props.example, props.catalogue.resolve))
const standing = computed(() => standingWords(readiness.value))
const problems = computed(() => problemsOf(readiness.value))
const appearance = computed(() => props.catalogue.find(props.example.definition.id)?.appearance ?? null)

function set(path: PropertyPath, value: AuthoredValue | undefined) {
  if (!props.editable) return
  const values = value === undefined ? clearPlace(fields.value, props.example.values, path) : setAuthored(props.example.values, path, value)
  emit('change', { definition: props.example.definition, values })
}
const panel = useTemplateRef<HTMLElement>('panel')
onMounted(() => panel.value?.querySelector<HTMLElement>('[data-example-back]')?.focus())
</script>

<template>
  <aside
    ref="panel"
    aria-labelledby="example-panel-title"
    class="fixed inset-x-0 top-16 bottom-0 z-20 flex animate-rise flex-col overflow-hidden rounded-t-3xl border border-slate-200/80 bg-white shadow-2xl shadow-slate-900/15 lg:absolute lg:inset-x-auto lg:top-4 lg:right-4 lg:bottom-4 lg:w-[32rem] lg:rounded-3xl lg:shadow-xl lg:shadow-slate-900/10"
    data-example-panel
    @keydown.escape="emit('back')"
  >
    <div class="flex items-start gap-3 border-b border-slate-100 px-5 pt-4 pb-3">
      <button type="button" class="grid size-8 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" aria-label="Back to the step" data-example-back @click="emit('back')">
        <span aria-hidden="true" class="text-base leading-none">‹</span>
      </button>
      <div class="min-w-0 flex-1">
        <h2 id="example-panel-title" class="text-sm font-semibold text-slate-900">Example information</h2>
        <p class="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-slate-600">
          <DefinitionTile :appearance="appearance" size="xs" />
          <span class="truncate">{{ catalogue.label(example.definition) }}</span>
        </p>
      </div>
      <span
        class="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium"
        :class="standing.tone === 'problem' ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200' : standing.tone === 'ready' ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' : 'bg-slate-100 text-slate-600'"
        :data-example-standing="standing.tone"
      >{{ standing.label }}</span>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      <p v-if="!version" class="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
        {{ catalogue.label(example.definition) }} can’t be found in this workspace, so there’s nothing to fill in.
      </p>
      <template v-else>
        <details v-if="problems.list.length" class="mb-3 rounded-xl bg-amber-50/60 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200" data-example-problems open>
          <summary class="cursor-pointer font-medium">{{ problems.list.length === 1 ? '1 thing to fix' : `${problems.list.length} things to fix` }}</summary>
          <ul class="mt-1.5 list-disc pl-5 text-xs"><li v-for="p in problems.list" :key="p">{{ p }}</li></ul>
        </details>
        <!-- What's simply not given yet: said plainly, never as a mistake -->
        <p v-if="problems.needed.length" class="mb-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200/80" data-example-needed>
          <span class="font-medium text-slate-800">Still needed:</span> {{ problems.needed.join(', ') }}
        </p>
        <p v-else-if="readiness.state === 'ready'" class="mb-3 flex items-center gap-1.5 text-sm text-emerald-800" data-example-ready>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="size-4" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" /></svg>
          This is exactly what {{ catalogue.label(example.definition) }} describes.
        </p>
        <ExampleValues :fields="fields" :values="example.values" :by-path="problems.byPath" :editable="editable" :catalogue="catalogue" id-prefix="example" :set="set" />
        <p class="mt-4 flex items-center gap-1.5 text-xs text-slate-500">
          <StepIcon name="example" class="size-3.5" />
          {{ editable ? 'Example information, not a Record. It’s kept with the draft once you save it.' : 'Example information, not a Record. Only its maker, the owner and stewards can change it.' }}
        </p>
      </template>
    </div>
  </aside>
</template>
