<!--
  How an output object is made: a local object, or a value of exactly the referenced Definition
  version. Adapted from the approved experiment's ConstructionEditor (d166c65).

  A referenced value is made one of two explicitly different ways, chosen on purpose and never
  switched silently: built property by property, or copied whole from a value of exactly the same
  Definition version (only that version is offered; anything else is shown, with why it can't be). A
  local object has no identity to match, so it's only ever built. An optional object may be left out.

  Building: always, or only while a chosen source object is present (then that object is known to be
  there inside it). Then its own properties, as rows that select them: one place is edited at a time,
  the same width at any depth. Whether it all fits is the shared assessment's, shown where it belongs.
-->
<script setup lang="ts">
import { type DefinitionRef, type Field, type PropertyPath, refOf, sameDefinition } from '#shared/features/definitions'
import { type Expression, type Presence, notGuaranteed, objectPaths } from '#shared/features/mappings'
import NameText from '~/definitions/NameText.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import AdvancedSource from './AdvancedSource.vue'
import { GUARANTEED, STUDIO, absenceWords, typeWords } from './context'
import type { Located } from './pieces'
import { fieldsOf } from './scope'
import type { OutputNode } from './trees'
import { PLACE_MARK } from './marks'

const props = defineProps<{
  source: Expression | null
  /** The place as its contract has it (a local object or a reference). */
  field: Field
  path: PropertyPath
  /** The problems exactly here (the object itself, and its presence). */
  issues: readonly (Located & { words: string })[]
  /** Its own properties as the Builds tree has them. */
  rows: readonly OutputNode[]
  extras: readonly { name: string }[]
}>()
const emit = defineEmits<{ set: [next: Expression | null]; select: [path: PropertyPath] }>()
const ctx = inject(STUDIO)!
const inherited = inject(GUARANTEED, ref<readonly PropertyPath[]>([]))
const optional = computed(() => props.field.optional === true)
const reference = computed(() => (props.field.type === 'reference' ? props.field.definition : null))
const fields = computed(() => fieldsOf(props.field, ctx.resolve))
const built = computed(() => (props.source?.kind === 'construct' && Array.isArray(props.source.properties) ? props.source : null))
const copied = computed(() => (props.source?.kind === 'copy' && Array.isArray(props.source.from) ? props.source : null))
const other = computed(() => !!props.source && !built.value && !copied.value)

// --- Build, copy or leave out (references); build or leave out (local objects) ---
const way = computed(() => (!props.source ? 'out' : built.value ? 'build' : copied.value ? 'copy' : 'other'))
/** What can be copied: every referenced value in the input, and the input itself, with its exact version. */
const candidates = computed(() => {
  const input = ctx.input.value
  if (!input || !reference.value) return []
  return [
    { path: [] as PropertyPath, definition: refOf(input), optional: [] as readonly PropertyPath[] },
    ...objectPaths(input, ctx.resolve).filter((o) => o.definition).map((o) => ({ path: o.path, definition: o.definition!, optional: o.optional })),
  ].map((c) => {
    const fits = sameDefinition(c.definition, reference.value!)
    return { ...c, fits, why: fits ? '' : c.definition.id === reference.value!.id ? 'another version' : 'another Definition', absence: absenceWords(notGuaranteed(c.optional, inherited.value)) }
  })
})
const fitting = computed(() => candidates.value.filter((c) => c.fits))
// The other way's work is kept while switching here, so switching back loses nothing.
const kept: { build: Expression | null; copy: Expression | null } = { build: null, copy: null }
function useWay(next: 'out' | 'build' | 'copy') {
  if (built.value) kept.build = built.value
  if (copied.value) kept.copy = copied.value
  if (next === 'out') return emit('set', null)
  if (next === 'build') return emit('set', kept.build ?? { kind: 'construct', presence: { when: 'always' }, properties: [] })
  // A copy always names what it copies: the first value that fits (another can be chosen).
  const first = fitting.value[0]
  if (kept.copy) emit('set', kept.copy)
  else if (first) emit('set', { kind: 'copy', from: [...first.path] })
}
const key = (p: PropertyPath) => JSON.stringify(p)
const candidateWords = (c: { path: PropertyPath; definition: DefinitionRef }) => `${c.path.length ? c.path.join(' › ') : 'The whole input'} · ${ctx.label(c.definition)}`

// --- Presence (building) ---
const sources = computed(() => (ctx.input.value ? objectPaths(ctx.input.value, ctx.resolve) : []))
const presence = computed(() => built.value?.presence.when ?? null)
function build(next: Presence) {
  emit('set', { kind: 'construct', presence: next, properties: built.value?.properties ?? [] })
}
function choosePresence(next: 'always' | 'present') {
  if (next === 'always') return build({ when: 'always' })
  // Which source object is chosen on purpose: none until then (unfinished, as the assessment says).
  if (built.value?.presence.when !== 'present') build({ when: 'present', source: [] })
}
// Inside, the condition's source object is known to be present (and everything on its way).
provide(GUARANTEED, computed(() => (built.value?.presence.when === 'present' && Array.isArray(built.value.presence.source) ? [...inherited.value, built.value.presence.source] : inherited.value)))

const removeExtra = (name: string) => built.value && emit('set', { ...built.value, properties: built.value.properties.filter((p) => p.name !== name) })
const segment = 'rounded-full px-3 py-1 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-40'
const ways = computed((): { way: 'out' | 'build' | 'copy'; words: string }[] => [
  ...(optional.value ? [{ way: 'out' as const, words: 'Leave out' }] : []),
  { way: 'build' as const, words: 'Build it' },
  ...(reference.value ? [{ way: 'copy' as const, words: 'Copy a whole value' }] : []),
])
</script>

<template>
  <div class="min-w-0" :data-object-editor="path.join(' › ')">
    <AdvancedSource v-if="other" :expression="source!" :problems="issues.map((i) => i.words)" clearable @clear="emit('set', null)" />
    <template v-else>
      <!-- How it's made: chosen on purpose -->
      <div v-if="ctx.editable.value" class="flex w-fit max-w-full flex-wrap rounded-full bg-slate-100 p-0.5" role="radiogroup" :aria-label="`How ${path.join(' › ')} is made`" data-object-way>
        <button
          v-for="w in ways"
          :key="w.way"
          type="button"
          role="radio"
          :aria-checked="way === w.way"
          :disabled="w.way === 'copy' && !fitting.length && way !== 'copy'"
          :class="[segment, way === w.way ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
          :data-object-mode="w.way"
          @click="useWay(w.way)"
        >{{ w.words }}</button>
      </div>
      <p v-if="reference && !fitting.length && way !== 'copy' && ctx.input.value" class="mt-1.5 text-xs text-slate-500">Nothing in {{ ctx.label(refOf(ctx.input.value)) }} is exactly {{ ctx.label(reference) }}, so it can only be built.</p>
      <p v-if="!source && optional" class="mt-2 text-sm text-slate-500">Left out: the output won’t have it.</p>
      <p v-else-if="!source" class="mt-2 text-sm text-amber-700">Required: {{ reference && fitting.length ? 'build it, or copy a whole value.' : 'build it.' }}</p>

      <!-- Copying: what, by its exact version; anything else is shown and can't be chosen -->
      <div v-if="copied" class="mt-3" data-object-copy>
        <label class="flex flex-wrap items-center gap-1.5 text-sm text-slate-600">
          Copy
          <select :value="key(copied.from)" :disabled="!ctx.editable.value" class="field-compact min-w-0 flex-1 basis-48 pr-8" data-copy-source @change="emit('set', { kind: 'copy', from: JSON.parse(($event.target as HTMLSelectElement).value) })">
            <option v-if="!candidates.some((c) => key(c.path) === key(copied!.from))" :value="key(copied.from)" disabled>{{ copied.from.join(' › ') || 'The whole input' }}</option>
            <option v-for="c in candidates" :key="key(c.path)" :value="key(c.path)" :disabled="!c.fits">{{ candidateWords(c) }}{{ c.fits ? (c.absence ? ` · ${c.absence}` : '') : ` · ${c.why}, can’t be copied` }}</option>
          </select>
        </label>
        <p class="mt-1.5 text-xs text-slate-500">Copied exactly as it is: nothing rebuilt or filled in. Only a value of exactly {{ ctx.label(reference!) }} can be copied.</p>
      </div>

      <!-- Building: when, then its own properties -->
      <div v-else-if="built" class="mt-3">
        <p v-if="!optional" class="text-sm text-slate-700">Always built<span class="text-slate-500">: it’s required.</span></p>
        <div v-else class="flex flex-wrap items-center gap-2">
          <div class="flex rounded-full bg-slate-100 p-0.5" role="radiogroup" :aria-label="`When ${path.join(' › ')} is built`" data-presence>
            <button v-for="m in (['always', 'present'] as const)" :key="m" type="button" role="radio" :aria-checked="presence === m" :disabled="!ctx.editable.value || (m === 'present' && !sources.length)" :class="[segment, presence === m ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']" :data-presence-mode="m" @click="choosePresence(m)">
              {{ m === 'always' ? 'Always' : 'While something is present' }}
            </button>
          </div>
        </div>
        <label v-if="built.presence.when === 'present'" class="mt-2 flex w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-slate-600" data-presence-sentence>
          Built while
          <select :value="built.presence.source.length ? key(built.presence.source) : ''" :disabled="!ctx.editable.value" class="field-compact min-w-0 flex-1 basis-40 pr-8 font-mono" data-presence-source @change="build({ when: 'present', source: JSON.parse(($event.target as HTMLSelectElement).value) })">
            <option value="" disabled>Choose a source object…</option>
            <option v-for="s in sources" :key="key(s.path)" :value="key(s.path)">{{ s.path.join(' › ') }}{{ s.optional.length ? '' : ' (always there)' }}</option>
          </select>
          is present
        </label>
      </div>
      <ul v-if="issues.length" class="mt-2 flex flex-col gap-0.5 text-sm text-red-700" data-object-problems>
        <li v-for="p in issues" :key="p.words">{{ p.words }}</li>
      </ul>

      <!-- Its properties, as its contract has them: a row each; selecting one opens it here -->
      <div v-if="built && fields && (rows.length || extras.length)" class="mt-5">
        <p class="mb-2 text-xs font-medium text-slate-500">{{ rows.length ? 'Its properties' : 'Also made here' }}</p>
        <ul class="flex flex-col divide-y divide-slate-100 overflow-hidden rounded-2xl ring-1 ring-slate-200/80" data-object-rows>
          <li v-for="r in rows" :key="r.name">
            <button
              type="button"
              class="group flex w-full min-w-0 items-start gap-2.5 px-3 py-2.5 text-left transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-inset"
              :aria-label="`${r.path.join(' › ')}, ${PLACE_MARK[r.state].words}. Edit`"
              :data-object-row="r.path.join(' › ')"
              @click="emit('select', r.path)"
            >
              <span aria-hidden="true" class="mt-0.5 w-3 shrink-0 text-center text-xs font-semibold" :class="PLACE_MARK[r.state].tone">{{ PLACE_MARK[r.state].mark }}</span>
              <span class="min-w-0 flex-1">
                <span class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span class="max-w-full font-mono text-sm font-semibold [overflow-wrap:anywhere] text-slate-900"><NameText :name="r.name" /></span>
                  <span class="text-xs text-slate-400">{{ r.type === 'reference' ? ctx.label(r.definition!) : typeWords[r.type] }}</span>
                  <span v-if="r.optional" class="rounded-full bg-slate-100 px-1.5 py-px text-[10px] font-medium text-slate-500">Optional</span>
                </span>
                <span class="mt-0.5 block text-xs [overflow-wrap:anywhere]" :class="r.state === 'needed' ? 'text-amber-700' : 'text-slate-500'">{{ r.how.kind === 'none' ? (r.optional ? 'Left out' : 'Needs a value') : r.how.words }}</span>
                <span v-if="r.problems.length" class="mt-0.5 block text-xs text-red-700">{{ r.problems[0] }}</span>
              </span>
              <DefinitionsIcon name="chevron" class="mt-1 size-3.5 shrink-0 text-slate-300 transition group-hover:text-slate-500" />
            </button>
          </li>
          <li v-for="x in extras" :key="`extra-${x.name}`" class="flex items-center gap-2 px-3 py-2.5 text-sm text-amber-800">
            <span class="min-w-0 flex-1"><span class="font-mono">{{ x.name }}</span>: not part of this object.</span>
            <button v-if="ctx.editable.value" type="button" class="link shrink-0 text-xs" @click="removeExtra(x.name)">Remove</button>
          </li>
        </ul>
      </div>
      <p v-if="built && fields && !built.properties.length && fields.every((f) => f.optional === true)" class="mt-2 text-xs text-slate-500">Nothing in it yet: it’s made empty, which its contract allows.</p>
      <p v-else-if="built && fields?.length && !rows.length" class="mt-2 text-xs text-slate-500" data-object-inside>Its properties are listed beneath it.</p>
      <p v-else-if="built && !fields && reference" class="mt-2 text-sm text-amber-800">{{ ctx.label(reference) }} can’t be found here.</p>
    </template>
  </div>
</template>
