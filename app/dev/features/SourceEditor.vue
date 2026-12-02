<script setup lang="ts">
// Where one value comes from, chosen rather than typed: a property of the input, a literal, or a
// function wrapped around other sources. Recursive, and it edits the closed expression tree
// directly (always emitting a new tree), so there is never text to parse.
//
// The functions offered are exactly those of the Transform version it edits for (`functions`, that
// version's own table), each with its own parameters: a list parameter is edited as values in order,
// any other as a source. A tree is shown exactly as it is: a nested value by its path, and a call to a
// function this version doesn't have stays that call (its problem is the version's check), never
// dropped or rewritten. Nothing changes until something is chosen or typed.
import type { Field } from '#shared/features/definitions'
import { type Argument, type Expression, type FunctionTable, functionIn } from '#shared/features/mappings'

const props = defineProps<{ modelValue: Expression; fields: readonly Field[]; label: string; functions: FunctionTable }>()
const emit = defineEmits<{ 'update:modelValue': [Expression] }>()

type Choice = 'property' | 'string' | 'number' | 'boolean' | `fn:${string}`
const BASICS: { value: Choice; label: string }[] = [
  { value: 'property', label: 'Input property' },
  { value: 'string', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'True or false' },
]
const choices = computed(() => [...BASICS, ...Object.keys(props.functions).map((fn) => ({ value: `fn:${fn}` as Choice, label: `${fn}(…)` }))])

const call = computed(() => (props.modelValue.kind === 'call' ? props.modelValue : null))
/** What it is now, as one of the choices; null for what this version can't choose (a nested value, an unknown function). */
const choice = computed<Choice | null>(() => {
  const e = props.modelValue
  if (e.kind === 'property') return 'property'
  if (e.kind === 'literal') return typeof e.value as 'string' | 'number' | 'boolean'
  return e.kind === 'call' && functionIn(props.functions, e.fn) ? `fn:${e.fn}` : null
})
const unknownWords = computed(() => {
  const e = props.modelValue
  if (e.kind === 'path') return `Nested value: ${e.path.join(' › ')}`
  if (e.kind === 'call') return `${e.fn}(…), which this version doesn’t have`
  return 'Something this editor can’t show'
})

/** Choosing a function wraps what was there as its first argument; choosing anything else starts fresh. */
function choose(next: Choice) {
  const current = props.modelValue
  if (next.startsWith('fn:')) {
    const fn = next.slice(3)
    const spec = functionIn(props.functions, fn)!
    const args = spec.params.map((param, i): Argument => {
      if (param === 'string[]') return { kind: 'list', items: i === 0 ? [current] : [] }
      if (i === 0) return current
      return { kind: 'literal', value: param === 'number' ? 0 : param === 'boolean' ? true : '' }
    })
    return emit('update:modelValue', { kind: 'call', fn, args })
  }
  const fresh: Record<'property' | 'string' | 'number' | 'boolean', () => Expression> = {
    property: () => ({ kind: 'property', name: props.fields[0]?.name ?? '' }),
    string: () => ({ kind: 'literal', value: '' }),
    number: () => ({ kind: 'literal', value: 0 }),
    boolean: () => ({ kind: 'literal', value: true }),
  }
  emit('update:modelValue', fresh[next as keyof typeof fresh]())
}

const setArg = (i: number, arg: Argument) => call.value && emit('update:modelValue', { ...call.value, args: call.value.args.map((a, j) => (j === i ? arg : a)) })
const setItems = (i: number, items: readonly Expression[]) => setArg(i, { kind: 'list', items })
const itemsOf = (arg: Argument) => (arg.kind === 'list' ? arg.items : [])

const literal = (value: string | number | boolean) => emit('update:modelValue', { kind: 'literal', value })
/** Whitespace is invisible in a text box: say what's there when it's only spaces. */
const blank = (text: string) => (text && !text.trim() ? (text === ' ' ? 'a space' : `${text.length} whitespace characters`) : '')
const control = 'min-w-0 max-w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-900 shadow-xs outline-none transition focus:border-accent-500 focus:ring-2 focus:ring-accent-100'
</script>

<template>
  <div class="flex min-w-0 flex-col gap-2">
    <div class="flex min-w-0 flex-wrap items-center gap-2">
      <select :value="choice ?? ''" :aria-label="`${label}: comes from`" :class="control" @change="choose(($event.target as HTMLSelectElement).value as Choice)">
        <option v-if="!choice" value="" disabled>{{ unknownWords }}</option>
        <option v-for="c in choices" :key="c.value" :value="c.value">{{ c.label }}</option>
      </select>

      <select
        v-if="modelValue.kind === 'property'"
        :value="modelValue.name"
        :aria-label="`${label}: input property`"
        :class="control"
        @change="emit('update:modelValue', { kind: 'property', name: ($event.target as HTMLSelectElement).value })"
      >
        <option v-for="f in fields" :key="f.name" :value="f.name">{{ f.name }} ({{ f.type }})</option>
      </select>
      <input
        v-else-if="choice === 'string' && modelValue.kind === 'literal'"
        :value="modelValue.value"
        type="text"
        autocomplete="off"
        spellcheck="false"
        placeholder="Empty text"
        :aria-label="`${label}: text`"
        :class="[control, 'w-44 font-mono']"
        @input="literal(($event.target as HTMLInputElement).value)"
      >
      <span v-if="choice === 'string' && modelValue.kind === 'literal' && blank(String(modelValue.value))" class="text-xs text-slate-500">{{ blank(String(modelValue.value)) }}</span>
      <input
        v-else-if="choice === 'number' && modelValue.kind === 'literal'"
        :value="modelValue.value"
        type="number"
        :aria-label="`${label}: number`"
        :class="[control, 'w-32 font-mono']"
        @input="literal(($event.target as HTMLInputElement).valueAsNumber)"
      >
      <select
        v-else-if="choice === 'boolean' && modelValue.kind === 'literal'"
        :value="String(modelValue.value)"
        :aria-label="`${label}: true or false`"
        :class="control"
        @change="literal(($event.target as HTMLSelectElement).value === 'true')"
      >
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    </div>

    <!-- A call, this version's function or not: each argument where it is, in order -->
    <div v-if="call" class="flex min-w-0 flex-col gap-2 border-l-2 border-slate-200 pl-2.5" :data-source-call="call.fn">
      <template v-for="(arg, i) in call.args" :key="i">
        <div v-if="arg.kind === 'list'" class="flex min-w-0 flex-col gap-2">
          <p class="text-xs font-medium text-slate-500">{{ call.fn }}, values in order</p>
          <div v-for="(item, j) in itemsOf(arg)" :key="j" class="flex min-w-0 items-start gap-2">
            <SourceEditor class="min-w-0 flex-1" :model-value="item" :fields="fields" :functions="functions" :label="`${label}, ${call.fn} value ${j + 1}`" @update:model-value="setItems(i, itemsOf(arg).map((x, k) => (k === j ? $event : x)))" />
            <button type="button" class="link mt-1.5 text-sm" :aria-label="`Remove ${call.fn} value ${j + 1}`" @click="setItems(i, itemsOf(arg).filter((_, k) => k !== j))">Remove</button>
          </div>
          <button type="button" class="link self-start text-sm" @click="setItems(i, [...itemsOf(arg), { kind: 'literal', value: '' }])">Add a value</button>
        </div>
        <div v-else class="flex min-w-0 flex-col gap-1">
          <p v-if="call.args.length > 1" class="text-xs font-medium text-slate-500">{{ call.fn }}, argument {{ i + 1 }}</p>
          <SourceEditor :model-value="arg" :fields="fields" :functions="functions" :label="`${label}, ${call.fn}${call.args.length > 1 ? ` argument ${i + 1}` : ''}`" @update:model-value="setArg(i, $event)" />
        </div>
      </template>
    </div>
  </div>
</template>
