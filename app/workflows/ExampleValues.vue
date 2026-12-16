<!--
  One level of information (an Input's sample, or what a run is given), laid out by its exact Definition version: a card
  per property (the Definition Preview's ExampleInputs, in the same visual language). Nothing is filled
  in for anyone, and showing a box puts nothing in the information.
  - Required properties are there to fill in: text and number boxes at once (empty is not given; empty
    text only deliberately, Give empty text), yes or no with neither chosen, an object's or a
    reference's properties at once. Clear leaves out whatever was given.
  - Optional properties are included deliberately: a switch (yes or no: Left out, Yes, No); once
    included, a box holds exactly what's typed, empty text included.
  What's authored wrong is said right there, in Orbit's own words; what's simply not given yet is never
  shown as a mistake. Read-only for those who may only look.
-->
<script setup lang="ts">
import type { PropertyPath } from '#shared/features/definitions'
import type { AuthoredObject, AuthoredValue } from '#shared/features/exampleData'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { pathKey } from '~/definitions/example'
import { type ExampleField, authoredAt, completeWhenEmpty, givenValue, presenceAt, typedValue } from './exampleEditor'
import ExampleValues from './ExampleValues.vue'

const props = defineProps<{
  fields: readonly ExampleField[]
  values: AuthoredObject
  byPath: Readonly<Record<string, string>>
  editable: boolean
  catalogue: Catalogue
  idPrefix: string
  set: (path: PropertyPath, value: AuthoredValue | undefined) => void
  /** Places whose value only JSON can show (a Test case's Value: testCaseEditor.ts), with why: shown, never editable here. */
  locked?: Readonly<Record<string, string>>
  /** One calm surface (a Test case's editor): rows divided by a hairline, not each its own card. */
  flat?: boolean
}>()

const at = (f: ExampleField) => authoredAt(props.values, f.path)
const presence = (f: ExampleField) => presenceAt(props.values, f)
const given = (f: ExampleField) => presence(f) !== 'absent'
const isYesNo = (f: ExampleField) => f.kind === 'value' && f.type === 'boolean'
/** Whether the property's own box or properties are showing: a required one always, an optional one once included. */
const open = (f: ExampleField) => !f.optional || given(f)
const id = (f: ExampleField, what: string) => `${props.idPrefix}-${what}-${f.path.join('-').replace(/[^\w-]/g, '_')}`
const words = (f: ExampleField) => f.path.join(' › ')
const typeLabel = (f: ExampleField) => (f.kind === 'reference' ? props.catalogue.label(f.definition!) : f.kind === 'object' ? 'Object' : { string: 'Text', number: 'Number', boolean: 'Yes or no' }[f.type as 'string'])
const problem = (f: ExampleField) => props.byPath[pathKey(f.path)]
const lockedWhy = (f: ExampleField) => props.locked?.[pathKey(f.path)]
const placeholder = (f: ExampleField) => (f.type === 'number' ? 'A number, like 42 or -3.5' : given(f) ? 'Empty text' : 'Not given yet')
const control = 'field-compact'
const quietAction = 'shrink-0 rounded-full px-2 py-0.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <ul class="flex flex-col" :class="flat ? 'divide-y divide-slate-100' : 'gap-1.5'">
    <li
      v-for="f in fields"
      :key="f.name"
      :class="flat
        ? ['py-3 first:pt-1 last:pb-1', problem(f) ? 'bg-amber-50/50' : '']
        : ['rounded-xl border bg-white px-3 py-2.5', problem(f) ? 'border-amber-300' : 'border-slate-200/80']"
      :data-example-field="words(f)"
      :data-example-presence="presence(f)"
    >
      <div class="flex items-center gap-2">
        <DefinitionTile v-if="f.kind === 'reference'" :appearance="f.definition ? catalogue.find(f.definition.id)?.appearance : null" size="xs" />
        <DefinitionsIcon v-else :name="f.kind === 'object' ? 'object' : f.type as 'string'" class="size-4 shrink-0 text-slate-400" />
        <span class="min-w-0 truncate font-mono text-sm text-slate-900">{{ f.name }}</span>
        <span class="hidden min-w-0 truncate text-xs text-slate-400 sm:inline">{{ typeLabel(f) }}</span>
        <span class="ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium" :class="f.optional ? 'bg-slate-100 text-slate-500' : 'bg-accent-50 text-accent-700'">{{ f.optional ? 'Optional' : 'Required' }}</span>
        <!-- A required property given: Clear leaves it out again -->
        <button
          v-if="!f.optional && given(f) && editable && !lockedWhy(f)"
          type="button"
          :class="quietAction"
          :aria-label="`Clear ${words(f)}`"
          :data-example-clear="words(f)"
          @click="set(f.path, undefined)"
        >
          Clear
        </button>
        <!-- An optional property is included deliberately: a switch, except yes or no, which is a choice of three -->
        <label v-if="f.optional && !isYesNo(f) && !lockedWhy(f)" class="flex shrink-0 items-center gap-2 text-xs text-slate-600" :class="editable ? 'cursor-pointer' : 'cursor-default'">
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

      <!-- Yes or no: optional is Left out, Yes or No; required is Yes or No, neither chosen until someone does -->
      <p v-if="lockedWhy(f)" class="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-600 ring-1 ring-slate-200" :data-example-locked="words(f)">{{ lockedWhy(f) }}</p>

      <div v-else-if="isYesNo(f)" role="radiogroup" :aria-label="words(f)" class="mt-2 flex w-full rounded-full bg-slate-100 p-0.5" :class="f.optional ? 'max-w-xs' : 'max-w-[13rem]'">
        <label
          v-for="choice in (f.optional ? ['out', true, false] as const : [true, false] as const)"
          :key="String(choice)"
          class="flex flex-1 items-center justify-center rounded-full px-3 py-1.5 text-xs font-medium transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500"
          :class="[(choice === 'out' ? !given(f) : at(f) === choice) ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500', editable ? 'cursor-pointer hover:text-slate-800' : 'cursor-default']"
        >
          <input type="radio" class="sr-only" :name="id(f, 'choice')" :disabled="!editable" :checked="choice === 'out' ? !given(f) : at(f) === choice" :data-example-choice="`${words(f)}=${String(choice)}`" @change="set(f.path, choice === 'out' ? undefined : choice)">
          {{ choice === 'out' ? 'Left out' : choice ? 'Yes' : 'No' }}
        </label>
      </div>

      <template v-else-if="open(f)">
        <!-- Text or a number, as typed -->
        <template v-if="f.kind === 'value'">
          <input
            :id="id(f, 'value')"
            :value="typeof at(f) === 'string' ? at(f) : ''"
            type="text"
            :inputmode="f.type === 'number' ? 'decimal' : undefined"
            :placeholder="placeholder(f)"
            :aria-label="`${words(f)}, ${f.type === 'number' ? 'a number' : 'text'}`"
            :disabled="!editable"
            class="mt-2"
            :class="[control, problem(f) ? 'border-amber-300' : presence(f) === 'absent' ? 'border-dashed border-slate-300' : 'border-slate-200']"
            :data-example-value="words(f)"
            @input="set(f.path, typedValue(f, ($event.target as HTMLInputElement).value))"
          >
          <!-- Required text: an empty box isn't given; empty text is given only deliberately -->
          <p v-if="!f.optional && f.type === 'string' && presence(f) === 'empty'" class="mt-1 text-xs text-slate-600" :data-example-empty-note="words(f)">Given as empty text.</p>
          <button
            v-else-if="!f.optional && f.type === 'string' && presence(f) === 'absent' && editable"
            type="button"
            class="mt-1 text-xs font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 transition hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :data-example-empty-text="words(f)"
            @click="set(f.path, '')"
          >
            Give empty text
          </button>
        </template>
        <p v-else-if="f.unresolved" class="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800 ring-1 ring-amber-200">
          {{ catalogue.label(f.definition!) }} can’t be found here.
        </p>
        <!-- An object or a reference: its own properties -->
        <div v-else class="mt-2 border-l-2 pl-3" :class="f.kind === 'reference' ? 'border-dashed border-slate-200' : 'border-slate-200'">
          <ExampleValues v-if="f.children.length" :fields="f.children" :values="values" :by-path="byPath" :editable="editable" :catalogue="catalogue" :id-prefix="idPrefix" :set="set" :locked="locked" :flat="flat" />
          <p v-else class="py-1 text-xs text-slate-400">No properties: an empty object.</p>
          <!-- Required, and complete with nothing inside: given or cleared deliberately -->
          <template v-if="!f.optional && completeWhenEmpty(f)">
            <p v-if="presence(f) === 'empty'" class="mt-1 text-xs text-slate-600" :data-example-empty-note="words(f)">Given, with nothing inside.</p>
            <button
              v-else-if="presence(f) === 'absent' && editable"
              type="button"
              class="mt-1 text-xs font-medium text-slate-500 underline decoration-slate-300 underline-offset-2 transition hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :data-example-give-empty="words(f)"
              @click="set(f.path, {})"
            >
              Give it with nothing inside
            </button>
          </template>
        </div>
      </template>
      <p v-else class="mt-1 text-xs text-slate-500">Left out. That’s fine: it’s optional.</p>

      <p v-if="problem(f)" class="mt-1.5 text-xs font-medium text-amber-800" :data-example-problem="words(f)">
        {{ problem(f) }}{{ f.type === 'number' ? ' Write it like 42, -7 or 3.5.' : '' }}
      </p>
    </li>
  </ul>
</template>
