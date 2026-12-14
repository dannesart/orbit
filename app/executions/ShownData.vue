<!--
  A Value as people read it: each property by its name, with its value exactly as it was (text as text,
  numbers and yes/no as themselves), objects indented beneath their name. An empty object says so.
  Shown in the order of its exact Definition version, at every level, when that contract is given
  (orderedProperties); otherwise in the Value's own order. Presentation only: nothing is changed,
  filled in or hidden.
-->
<script setup lang="ts">
import type { Field, Resolve } from '#shared/features/definitions'
import { orderedProperties } from './order'
import ShownData from './ShownData.vue'

const props = defineProps<{ data: Record<string, unknown>; fields?: readonly Field[] | null; resolve?: Resolve | null }>()
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const scalar = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v))
const properties = computed(() => orderedProperties(props.data, props.fields, props.resolve))
</script>

<template>
  <dl class="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
    <template v-for="p in properties" :key="p.name">
      <dt class="font-mono text-slate-500 [overflow-wrap:anywhere]">{{ p.name }}</dt>
      <dd class="min-w-0 text-slate-900">
        <template v-if="isObject(p.value)">
          <span v-if="!Object.keys(p.value).length" class="text-slate-400">An empty object</span>
          <div v-else class="border-l-2 border-slate-100 pl-3"><ShownData :data="p.value" :fields="p.fields" :resolve="resolve" /></div>
        </template>
        <span v-else-if="typeof p.value === 'string'" class="whitespace-pre-wrap [overflow-wrap:anywhere]">{{ p.value }}<span v-if="p.value === ''" class="text-slate-400">Empty text</span></span>
        <span v-else class="font-mono">{{ scalar(p.value) }}</span>
      </dd>
    </template>
  </dl>
</template>
