<!--
  A source the visual editor can't show exactly: kept exactly as it is, never changed by being looked
  at. Said in words, with its exact form on demand, and the way to start again ("Clear and rebuild").
  There's no expression editing here: a source changes only by being rebuilt with the editor's pieces.
-->
<script setup lang="ts">
import type { Expression } from '#shared/features/mappings'
import { STUDIO } from './context'
import { describeSource } from './summary'

defineProps<{ expression: Expression; problems?: readonly string[]; clearable?: boolean }>()
const emit = defineEmits<{ clear: [] }>()
const ctx = inject(STUDIO)!
</script>

<template>
  <div class="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200" data-advanced-source>
    <p class="text-xs text-slate-600"><span class="font-semibold">Kept exactly as it is.</span> This editor can’t show it piece by piece, so nothing about it has been changed.</p>
    <p class="mt-1.5 text-sm text-slate-800 [overflow-wrap:anywhere]">{{ describeSource(expression, ctx.operations) }}</p>
    <details class="mt-2 text-xs text-slate-500">
      <summary class="cursor-pointer select-none">Show its exact form</summary>
      <pre class="mt-1.5 max-h-48 overflow-auto rounded-lg bg-white p-2 font-mono text-[11px] whitespace-pre-wrap text-slate-700 ring-1 ring-slate-200 [overflow-wrap:anywhere]" data-exact-source>{{ JSON.stringify(expression, null, 2) }}</pre>
    </details>
    <ul v-if="problems?.length" class="mt-2 flex flex-col gap-0.5 text-sm text-red-700">
      <li v-for="p in problems" :key="p">{{ p }}</li>
    </ul>
    <button v-if="clearable && ctx.editable.value" type="button" class="link mt-2 text-sm" data-advanced-clear @click="emit('clear')">Clear and rebuild</button>
  </div>
</template>
