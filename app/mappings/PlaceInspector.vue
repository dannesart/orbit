<!--
  How the selected output place is made, right beneath it in what it builds (BuildsTree's editor). The
  property itself is the row above, so this is only its editor: exactly that place, at any depth,
  always as part of its top-level property (scope.ts): its editor is given what makes it, its field
  and what's known to be present around it, and what it sets goes back through the objects around it.
  Then, quietly: Clear, and the next thing still to do (offered, never taken). Adapted from the
  approved experiment's StudioInspector and PropertyEditor (d166c65), without example results.
-->
<script setup lang="ts">
import type { DefinitionVersion, PropertyPath } from '#shared/features/definitions'
import type { Expression, MappingProperty } from '#shared/features/mappings'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { GUARANTEED, STUDIO } from './context'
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
const set = (next: Expression | null, typing?: boolean) => ctx.set(props.path, next, typing)
</script>

<template>
  <section class="min-w-0" :aria-label="`${where}: how it’s made`" data-place-inspector :data-place="where" @keydown.escape.stop="emit('close')">
    <div class="pb-3" data-place-body>
      <div v-if="blocked" class="text-sm text-slate-600" data-place-blocked>
        <p v-if="blocked.why === 'copied'">{{ blocked.at.join(' › ') }} is copied whole, so what’s inside it comes with the copy.</p>
        <p v-else-if="blocked.why === 'not_built'">{{ blocked.at.join(' › ') }} isn’t built, so nothing inside it is made.</p>
        <p v-else>This isn’t part of {{ blocked.at.join(' › ') }}.</p>
        <button type="button" class="link mt-2 text-sm" @click="ctx.select(blocked.at)">Go to {{ blocked.at.at(-1) }}</button>
      </div>
      <template v-else-if="place">
        <ObjectEditor v-if="kind === 'object'" :key="where" :source="place.source" :field="place.field" :path="path" :issues="issues" :rows="[]" :extras="node.extras" @set="set" @select="ctx.select" />
        <TextEditor v-else-if="kind === 'string'" :key="where" :source="place.source" :label="where" :issues="issues" @set="set" />
        <ScalarEditor v-else-if="kind === 'number' || kind === 'boolean'" :key="where" :source="place.source" :type="kind" :label="where" :issues="issues" @set="set" />
        <p v-if="!place.source && node.optional && kind !== 'object'" class="mt-3 text-xs text-slate-500">Optional: left out until something makes it.</p>
      </template>
    </div>
    <!-- Quietly: clearing it, and what's next (offered, never taken) -->
    <footer v-if="ctx.editable.value && (node.source || next)" class="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-100 py-2">
      <button v-if="node.source" type="button" class="link text-xs text-slate-500" :aria-label="`Clear how ${where} is made`" data-place-clear @click="set(null)">Clear</button>
      <button v-if="next" type="button" class="group ml-auto inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-1 text-xs text-slate-500 transition hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" :aria-label="`Next to do: ${next.path.join(' › ')}`" data-place-next @click="ctx.select(next.path)">
        Next to do
        <span class="min-w-0 truncate font-mono font-medium text-slate-700 group-hover:text-slate-900">{{ next.path.join(' › ') }}</span>
        <DefinitionsIcon name="chevron" class="size-3 shrink-0" />
      </button>
    </footer>
  </section>
</template>
