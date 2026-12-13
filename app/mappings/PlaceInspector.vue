<!--
  The selected output place, beside what it builds: where it is (the objects it's inside, each selectable),
  what it is, and how it's made. Exactly that place, at any depth, always as part of its top-level
  property (scope.ts): its editor is given what makes it, its field and what's known to be present
  around it, and what it sets goes back through the objects around it. Adapted from the approved
  experiment's StudioInspector and PropertyEditor (d166c65), without example results: nothing runs.
-->
<script setup lang="ts">
import type { DefinitionVersion, PropertyPath } from '#shared/features/definitions'
import type { Expression, MappingProperty } from '#shared/features/mappings'
import NameText from '~/definitions/NameText.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import StepIcon from '~/workflows/StepIcon.vue'
import { GUARANTEED, STUDIO, typeWords } from './context'
import { PLACE_MARK } from './marks'
import ObjectEditor from './ObjectEditor.vue'
import ScalarEditor from './ScalarEditor.vue'
import { scopeAt } from './scope'
import TextEditor from './TextEditor.vue'
import { type OutputNode, samePath } from './trees'

const props = defineProps<{ path: PropertyPath; node: OutputNode; properties: readonly MappingProperty[]; output: DefinitionVersion; next: OutputNode | null }>()
const emit = defineEmits<{ close: [] }>()
const ctx = inject(STUDIO)!

const topField = computed(() => props.output.fields.find((f) => f.name === props.path[0]) ?? null)
const topSource = computed(() => props.properties.find((p) => p.name === props.path[0])?.source ?? null)
const scope = computed(() => (topField.value ? scopeAt(topSource.value, topField.value, props.path.slice(1), ctx.resolve) : null))
const place = computed(() => (scope.value?.ok ? scope.value : null))
const blocked = computed(() => (scope.value && !scope.value.ok ? scope.value : null))
provide(GUARANTEED, computed(() => place.value?.guaranteed ?? []))
/** The shared assessment's problems exactly here, each with where it is in the source. */
const issues = computed(() => ctx.problems.value
  .filter((p) => p.at && samePath(p.at.output, props.path) && p.code !== 'missing_output_property')
  .map((p) => ({ code: p.code, expression: p.at!.expression, words: p.words })))
const kind = computed(() => {
  const f = place.value?.field
  if (!f) return null
  return f.type === 'object' || f.type === 'reference' ? 'object' : f.type
})
const where = computed(() => props.path.join(' › '))
const crumbs = computed(() => props.path.slice(0, -1).map((name, i) => ({ name, path: props.path.slice(0, i + 1) })))
const set = (next: Expression | null, typing?: boolean) => ctx.set(props.path, next, typing)
const parent = computed(() => crumbs.value.at(-1) ?? null)
</script>

<template>
  <section class="flex h-full min-h-0 min-w-0 flex-col" :aria-label="`${where}: how it’s made`" data-place-inspector :data-place="where" @keydown.escape.stop="emit('close')">
    <header class="flex items-start gap-3 border-b border-slate-100 px-5 py-4">
      <button v-if="parent" type="button" class="btn-icon btn-sm -ml-2 shrink-0 rounded-full" :aria-label="`Back to ${parent.name}`" :title="`Back to ${parent.name}`" data-place-up @click="ctx.select(parent.path)">
        <DefinitionsIcon name="chevron" class="size-4 rotate-180" />
      </button>
      <div class="min-w-0 flex-1">
        <nav v-if="crumbs.length" aria-label="Where it is" class="mb-1">
          <ol class="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-slate-500" data-place-crumbs>
            <li v-for="c in crumbs" :key="c.path.join(' › ')" class="flex min-w-0 items-center gap-1">
              <button type="button" class="rounded font-mono [overflow-wrap:anywhere] text-left hover:text-slate-900 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :aria-label="`Go to ${c.path.join(' › ')}`" @click="ctx.select(c.path)"><NameText :name="c.name" /></button>
              <span aria-hidden="true" class="text-slate-300">›</span>
            </li>
          </ol>
        </nav>
        <h2 class="font-mono text-base font-semibold [overflow-wrap:anywhere] text-slate-900" data-place-title><NameText :name="node.name" /></h2>
        <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
          <span v-if="node.type === 'reference'" class="flex items-center gap-1"><DefinitionsIcon name="reference" class="size-3 text-accent-500" />{{ ctx.label(node.definition!) }}</span>
          <span v-else class="capitalize">{{ typeWords[node.type] }}</span>
          <span>{{ node.optional ? 'Optional' : 'Required' }}</span>
          <span :class="PLACE_MARK[node.state].tone" data-place-state>· {{ PLACE_MARK[node.state].words }}</span>
        </p>
      </div>
      <button v-if="node.source && ctx.editable.value" type="button" class="link mt-0.5 shrink-0 text-xs text-slate-500" :aria-label="`Clear how ${where} is made`" data-place-clear @click="set(null)">Clear</button>
      <button type="button" class="btn-icon btn-sm shrink-0 rounded-full lg:hidden" aria-label="Close" data-place-close @click="emit('close')">
        <StepIcon name="close" class="size-4" />
      </button>
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto px-5 py-4" data-place-body>
      <div v-if="blocked" class="text-sm text-slate-600" data-place-blocked>
        <p v-if="blocked.why === 'copied'">{{ blocked.at.join(' › ') }} is copied whole, so what’s inside it comes with the copy.</p>
        <p v-else-if="blocked.why === 'not_built'">{{ blocked.at.join(' › ') }} isn’t built, so nothing inside it is made.</p>
        <p v-else>This isn’t part of {{ blocked.at.join(' › ') }}.</p>
        <button type="button" class="link mt-2 text-sm" @click="ctx.select(blocked.at)">Go to {{ blocked.at.at(-1) }}</button>
      </div>
      <template v-else-if="place">
        <p v-if="kind === 'object'" class="mb-3 text-xs font-medium text-slate-500">How it’s made</p>
        <ObjectEditor v-if="kind === 'object'" :key="where" :source="place.source" :field="place.field" :path="path" :issues="issues" :rows="node.children" :extras="node.extras" @set="set" @select="ctx.select" />
        <TextEditor v-else-if="kind === 'string'" :key="where" :source="place.source" :label="where" :issues="issues" @set="set" />
        <ScalarEditor v-else-if="kind === 'number' || kind === 'boolean'" :key="where" :source="place.source" :type="kind" :label="where" :issues="issues" @set="set" />
        <p v-if="!place.source && node.optional && kind !== 'object'" class="mt-3 text-xs text-slate-500">Optional: left out until something makes it.</p>
      </template>
    </div>
    <!-- When there's more to do: a way to it, never taken for the person -->
    <footer v-if="next && ctx.editable.value" class="flex items-center justify-end border-t border-slate-100 px-5 py-2.5">
      <button type="button" class="group inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs text-slate-500 transition hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :aria-label="`Next to do: ${next.path.join(' › ')}`" data-place-next @click="ctx.select(next.path)">
        Next to do
        <span class="min-w-0 truncate font-mono font-medium text-slate-700 group-hover:text-slate-900">{{ next.path.join(' › ') }}</span>
        <DefinitionsIcon name="chevron" class="size-3 shrink-0" />
      </button>
    </footer>
  </section>
</template>
