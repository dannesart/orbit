<script setup lang="ts">
// The model's properties as compact rows, each opening its own small editor (name, type, required
// or optional, moving, removing), one at a time. The rows are a drop target, lit up only while
// something is over them, so where a drop will land is never a guess. The builder (ModelBuilder.vue)
// owns the draft and every action; the rows only show and ask.
//
// Searching (the builder's query) shows the rows whose name matches. Moving waits while a search is
// on (only some rows are shown, so where a row would land isn't what it looks like). Long names wrap
// in their row, never cut short, so similar names stay distinguishable.
//
// Ported from the approved Orbit Studio experiment (d166c65, app/dev/definitions/PropertyTree.vue),
// for the properties this Library makes: text, number and yes or no, at the top level.
import type { FieldType } from '#shared/features/definitions'
import { BUILDER } from './builder'
import { type DraftField, typeWords, updateField } from './draft'
import DefinitionsIcon from './DefinitionsIcon.vue'
import NameText from './NameText.vue'

defineProps<{ fields: readonly DraftField[] }>()
const b = inject(BUILDER)!
const { open, dragging, dropAt, idPrefix } = b
const shown = (fields: readonly DraftField[]) => (b.searching.value ? fields.filter((f) => b.matches(f)) : fields)

const SCALARS: FieldType[] = ['string', 'number', 'boolean']
const label = (f: DraftField, i: number) => f.name.trim() || `Property ${i + 1}`
const here = computed(() => dropAt.value !== null)
const set = (key: number, change: Parameters<typeof updateField>[2]) => b.update(updateField(b.draft.value, key, change))

const segment = 'flex-1 whitespace-nowrap rounded-full px-2 py-1.5 text-xs font-medium transition sm:px-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500'
const small = 'grid size-8 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-30 disabled:hover:bg-transparent'
</script>

<template>
  <div
    data-level="top"
    class="relative rounded-2xl transition"
    :class="here ? 'bg-accent-50/50 ring-2 ring-accent-300 ring-offset-4 ring-offset-white' : ''"
    @dragover="b.over($event)"
    @dragleave="b.leave"
    @drop="b.drop($event)"
  >
    <ul v-if="fields.length" class="flex flex-col gap-1.5">
      <li v-for="f in shown(fields)" :key="f.key" :data-row="f.key" class="relative">
        <div v-if="here && dropAt?.index === fields.indexOf(f)" class="absolute inset-x-2 -top-1 z-10 h-0.5 rounded-full bg-accent-500" aria-hidden="true" />
        <div data-row-card class="rounded-xl border bg-white transition" :class="open === f.key ? 'border-accent-200 shadow-sm' : 'border-slate-200/80 hover:border-slate-300'">
          <div class="flex items-center gap-1 pr-2">
            <button
              type="button"
              data-handle
              :draggable="!b.searching.value"
              :aria-disabled="b.searching.value || undefined"
              :title="b.searching.value ? 'Clear the search to move properties' : undefined"
              :aria-label="`Move ${label(f, fields.indexOf(f))}: arrow keys${b.searching.value ? ' (clear the search first)' : ''}`"
              class="grid h-11 w-7 shrink-0 cursor-grab place-items-center rounded-l-xl text-slate-300 transition hover:text-slate-500 focus-visible:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 active:cursor-grabbing"
              @dragstart="b.startRow($event, f.key)"
              @dragend="b.end"
              @keydown="b.handleKey($event, f.key)"
            >
              <DefinitionsIcon name="grip" class="size-4" />
            </button>
            <button
              type="button"
              data-row-toggle
              :aria-expanded="open === f.key"
              :aria-controls="`${idPrefix}-row-${f.key}`"
              class="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-2 pr-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              @click="b.toggle(f.key)"
            >
              <span class="grid size-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">
                <DefinitionsIcon :name="f.type as FieldType" class="size-4" />
              </span>
              <span class="min-w-0 flex-1 font-mono text-sm [overflow-wrap:anywhere]" :class="f.name.trim() ? 'text-slate-900' : 'text-slate-400 italic'" data-row-name><NameText v-if="f.name.trim()" :name="f.name.trim()" /><template v-else>unnamed</template></span>
              <span class="hidden shrink-0 text-xs text-slate-500 sm:inline">{{ typeWords[f.type] }}</span>
              <span class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium" :class="f.optional ? 'bg-slate-100 text-slate-500' : 'bg-accent-50 text-accent-700'">{{ f.optional ? 'Optional' : 'Required' }}</span>
              <DefinitionsIcon name="chevron" class="size-4 shrink-0 text-slate-400 transition-transform" :class="{ 'rotate-90': open === f.key }" />
            </button>
          </div>

          <!-- The row's own editor -->
          <div v-if="open === f.key" :id="`${idPrefix}-row-${f.key}`" class="flex flex-col gap-3 border-t border-slate-100 px-4 pt-3 pb-4" @keydown.escape.stop="open = null">
            <div>
              <label :for="`${idPrefix}-name-${f.key}`" class="text-xs font-medium text-slate-600">Name</label>
              <input
                :id="`${idPrefix}-name-${f.key}`"
                :value="f.name"
                type="text"
                maxlength="64"
                autocomplete="off"
                placeholder="e.g. First name"
                class="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-accent-500 focus:ring-2 focus:ring-accent-100"
                @input="set(f.key, { name: ($event.target as HTMLInputElement).value })"
                @keydown.enter.prevent="open = null"
              >
            </div>
            <div class="flex flex-wrap gap-3">
              <div role="radiogroup" :aria-label="`What ${label(f, fields.indexOf(f))} holds`" class="flex min-w-56 flex-1 rounded-full bg-slate-100 p-0.5">
                <label v-for="t in SCALARS" :key="t" :class="[segment, 'flex cursor-pointer items-center justify-center gap-1.5', f.type === t ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']">
                  <input type="radio" class="sr-only" :name="`${idPrefix}-type-${f.key}`" :checked="f.type === t" @change="set(f.key, { type: t })">
                  <DefinitionsIcon :name="t" class="size-3.5" />{{ typeWords[t] }}
                </label>
              </div>
              <div role="radiogroup" :aria-label="`Whether ${label(f, fields.indexOf(f))} is required`" class="flex min-w-44 flex-1 rounded-full bg-slate-100 p-0.5">
                <label v-for="o in [false, true]" :key="String(o)" :class="[segment, 'flex cursor-pointer items-center justify-center', f.optional === o ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800']">
                  <input type="radio" class="sr-only" :name="`${idPrefix}-optional-${f.key}`" :checked="f.optional === o" @change="set(f.key, { optional: o })">
                  {{ o ? 'Optional' : 'Required' }}
                </label>
              </div>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <button type="button" data-move="up" :class="small" :disabled="b.searching.value || fields.indexOf(f) === 0" :aria-label="`Move ${label(f, fields.indexOf(f))} up`" title="Move up" @click="b.move(f.key, -1)">
                <DefinitionsIcon name="up" class="size-4" />
              </button>
              <button type="button" data-move="down" :class="small" :disabled="b.searching.value || fields.indexOf(f) === fields.length - 1" :aria-label="`Move ${label(f, fields.indexOf(f))} down`" title="Move down" @click="b.move(f.key, 1)">
                <DefinitionsIcon name="down" class="size-4" />
              </button>
              <button type="button" class="ml-auto rounded-full px-3 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500" @click="b.remove(f.key)">
                Remove {{ label(f, fields.indexOf(f)) }}
              </button>
            </div>
          </div>
        </div>
      </li>
    </ul>
    <div v-if="here && dropAt?.index === fields.length && fields.length" class="mt-1 h-0.5 rounded-full bg-accent-500" aria-hidden="true" />

    <!-- Where new properties go -->
    <p
      class="flex items-center justify-center gap-2 rounded-xl border border-dashed px-4 text-sm transition"
      :class="[fields.length ? 'mt-2 py-3' : 'py-10', here && dragging === 'block' ? 'border-accent-400 text-accent-700' : 'border-slate-300 text-slate-500']"
    >
      <DefinitionsIcon name="plus" class="size-4" />
      <span v-if="dragging === 'block'">Drop to add it {{ here ? 'here' : 'where you let go' }}</span>
      <template v-else>
        <!-- Phones can't drag here: they're told what works. -->
        <span class="lg:hidden">{{ fields.length ? 'Choose a type above to add another' : 'Choose a type above to add the first property' }}</span>
        <span class="hidden lg:inline">{{ fields.length ? 'Drag a type here, or choose one to add another property' : 'Drag a type here, or choose one, to add the first property' }}</span>
      </template>
    </p>
  </div>
</template>
