<!--
  One level of an Example data step's information, laid out by its exact Definition version: a card
  per property (the Definition Preview's ExampleInputs, in the same visual language), given or left
  out. Nothing is filled in for anyone: giving a text or number starts empty, giving an object starts
  with nothing inside, yes or no is a choice. What's wrong at a place is said right there, in Orbit's
  own words. Read-only for those who may only look.
-->
<script setup lang="ts">
import type { PropertyPath } from '#shared/features/definitions'
import type { AuthoredObject, AuthoredValue } from '#shared/features/exampleData'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { pathKey } from '~/definitions/example'
import { type ExampleField, authoredAt, givenValue } from './exampleEditor'
import ExampleValues from './ExampleValues.vue'

const props = defineProps<{
  fields: readonly ExampleField[]
  values: AuthoredObject
  byPath: Readonly<Record<string, string>>
  editable: boolean
  catalogue: Catalogue
  idPrefix: string
  set: (path: PropertyPath, value: AuthoredValue | undefined) => void
}>()

const at = (f: ExampleField) => authoredAt(props.values, f.path)
const given = (f: ExampleField) => at(f) !== undefined
const id = (f: ExampleField, what: string) => `${props.idPrefix}-${what}-${f.path.join('-').replace(/[^\w-]/g, '_')}`
const words = (f: ExampleField) => f.path.join(' › ')
const typeLabel = (f: ExampleField) => (f.kind === 'reference' ? props.catalogue.label(f.definition!) : f.kind === 'object' ? 'Object' : { string: 'Text', number: 'Number', boolean: 'Yes or no' }[f.type as 'string'])
const problem = (f: ExampleField) => props.byPath[pathKey(f.path)]
const control = 'w-full rounded-xl border bg-white px-3 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-accent-500 focus:ring-2 focus:ring-accent-100 disabled:bg-slate-50 disabled:text-slate-600'
</script>

<template>
  <ul class="flex flex-col gap-1.5">
    <li v-for="f in fields" :key="f.name" class="rounded-xl border bg-white px-3 py-2.5" :class="problem(f) ? 'border-amber-300' : 'border-slate-200/80'" :data-example-field="words(f)">
      <div class="flex items-center gap-2">
        <DefinitionTile v-if="f.kind === 'reference'" :appearance="f.definition ? catalogue.find(f.definition.id)?.appearance : null" size="xs" />
        <DefinitionsIcon v-else :name="f.kind === 'object' ? 'object' : f.type as 'string'" class="size-4 shrink-0 text-slate-400" />
        <span class="min-w-0 truncate font-mono text-sm text-slate-900">{{ f.name }}</span>
        <span class="hidden min-w-0 truncate text-xs text-slate-400 sm:inline">{{ typeLabel(f) }}</span>
        <span class="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium" :class="f.optional ? 'bg-slate-100 text-slate-500' : 'bg-accent-50 text-accent-700'">{{ f.optional ? 'Optional' : 'Required' }}</span>
        <!-- Given or left out: a switch, except yes or no, which is a choice of three -->
        <label v-if="!(f.kind === 'value' && f.type === 'boolean')" class="flex shrink-0 items-center gap-2 text-xs text-slate-600" :class="editable ? 'cursor-pointer' : 'cursor-default'">
          <input
            :id="id(f, 'given')"
            type="checkbox"
            class="peer sr-only"
            :checked="given(f)"
            :disabled="!editable"
            :data-example-given="words(f)"
            @change="set(f.path, ($event.target as HTMLInputElement).checked ? givenValue(f) : undefined)"
          >
          <span class="relative h-5 w-9 rounded-full bg-slate-200 transition peer-checked:bg-accent-500 peer-focus-visible:ring-2 peer-focus-visible:ring-accent-500 peer-focus-visible:ring-offset-2 peer-disabled:opacity-60 after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:shadow-sm after:transition peer-checked:after:translate-x-4" aria-hidden="true" />
          <span class="sr-only">Give {{ words(f) }}</span>
        </label>
      </div>

      <!-- Yes or no: left out, yes, or no -->
      <div v-if="f.kind === 'value' && f.type === 'boolean'" role="radiogroup" :aria-label="words(f)" class="mt-2 flex w-full max-w-xs rounded-full bg-slate-100 p-0.5">
        <label
          v-for="choice in ['out', true, false] as const"
          :key="String(choice)"
          class="flex flex-1 items-center justify-center rounded-full px-3 py-1.5 text-xs font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500"
          :class="[(choice === 'out' ? !given(f) : at(f) === choice) ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500', editable ? 'cursor-pointer hover:text-slate-800' : 'cursor-default']"
        >
          <input type="radio" class="sr-only" :name="id(f, 'choice')" :disabled="!editable" :checked="choice === 'out' ? !given(f) : at(f) === choice" :data-example-choice="`${words(f)}=${String(choice)}`" @change="set(f.path, choice === 'out' ? undefined : choice)">
          {{ choice === 'out' ? 'Left out' : choice ? 'Yes' : 'No' }}
        </label>
      </div>

      <template v-else-if="given(f)">
        <!-- Text or a number, as typed (empty is empty text, not left out) -->
        <input
          v-if="f.kind === 'value'"
          :id="id(f, 'value')"
          :value="String(at(f))"
          type="text"
          :inputmode="f.type === 'number' ? 'decimal' : undefined"
          :placeholder="f.type === 'number' ? 'A number' : 'Empty text'"
          :aria-label="`${words(f)}, ${f.type === 'number' ? 'a number' : 'text'}`"
          :disabled="!editable"
          class="mt-2"
          :class="[control, problem(f) ? 'border-amber-300' : 'border-slate-200']"
          :data-example-value="words(f)"
          @input="set(f.path, ($event.target as HTMLInputElement).value)"
        >
        <p v-else-if="f.unresolved" class="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 ring-1 ring-amber-200">
          {{ catalogue.label(f.definition!) }} can’t be found here.
        </p>
        <!-- An object or a reference: its own properties -->
        <div v-else class="mt-2 border-l-2 pl-3" :class="f.kind === 'reference' ? 'border-dashed border-slate-200' : 'border-slate-200'">
          <ExampleValues v-if="f.children.length" :fields="f.children" :values="values" :by-path="byPath" :editable="editable" :catalogue="catalogue" :id-prefix="idPrefix" :set="set" />
          <p v-else class="py-1 text-xs text-slate-400">No properties: an empty object.</p>
        </div>
      </template>
      <p v-else class="mt-1 text-xs" :class="f.optional ? 'text-slate-500' : 'text-slate-600'">Left out{{ f.optional ? '. That’s fine: it’s optional.' : '' }}</p>

      <p v-if="problem(f)" class="mt-1.5 text-xs font-medium text-amber-800" :data-example-problem="words(f)">{{ problem(f) }}</p>
    </li>
  </ul>
</template>
