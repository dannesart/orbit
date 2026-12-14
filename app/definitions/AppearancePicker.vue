<!--
  Choosing a Definition's (or a Knowledge document's) appearance: one of the curated icons and one of
  eight colours, each a native radio group (arrow keys move the choice; each option has its name). The
  choice shows at once on the icons themselves and wherever the tile is in view. Presentation only:
  nothing here touches a version. Ported from the approved experiment (AppearancePicker.vue).

  Since #466 there are too many icons to take in at a glance, so the grid keeps to a few rows (it
  scrolls, and opens at the chosen icon), and a search narrows it by name or meaning. Searching only
  shows fewer: it never changes the choice.
-->
<script setup lang="ts">
import { type Appearance, COLORS, COLOR_STYLES, ICONS, findIcons } from './appearance'
import DefinitionGlyph from './DefinitionGlyph.vue'

const props = defineProps<{ modelValue: Appearance; idPrefix: string; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [Appearance] }>()
const set = (change: Partial<Appearance>) => emit('update:modelValue', { ...props.modelValue, ...change })
const option = 'relative grid cursor-pointer place-items-center rounded-xl transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500 has-[:disabled]:cursor-default'

const query = ref('')
const shown = computed(() => findIcons(query.value))

// The chosen icon in view, within the grid only (never scrolling the page): on opening, and again once
// a search is cleared.
const grid = useTemplateRef<HTMLElement>('grid')
function showChosen() {
  const chosen = grid.value?.querySelector<HTMLElement>('label:has(input:checked)')
  if (!grid.value || !chosen) return
  const { scrollTop, clientHeight } = grid.value
  if (chosen.offsetTop < scrollTop || chosen.offsetTop + chosen.offsetHeight > scrollTop + clientHeight)
    grid.value.scrollTop = chosen.offsetTop - clientHeight / 2 + chosen.offsetHeight / 2
}
onMounted(showChosen)
watch(query, (now) => { if (!now.trim()) nextTick(showChosen) })
</script>

<template>
  <div class="flex flex-col gap-5" data-appearance-picker>
    <fieldset :disabled="disabled">
      <legend class="text-sm font-medium text-slate-700">Icon</legend>
      <div class="relative mt-2">
        <svg class="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-slate-400" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
          <circle cx="7" cy="7" r="4.25" /><path d="m10.25 10.25 3 3" />
        </svg>
        <input
          v-model="query"
          type="search"
          class="field-sm pl-8"
          placeholder="Search icons"
          aria-label="Search icons"
          :aria-controls="`${idPrefix}-icons`"
          autocomplete="off"
          data-icon-search
          @keydown.enter.prevent
        >
      </div>
      <div
        :id="`${idPrefix}-icons`"
        ref="grid"
        class="relative mt-2 grid max-h-[12.75rem] grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-1.5 overflow-y-auto p-0.5"
        data-icon-grid
      >
        <label
          v-for="icon in shown"
          :key="icon"
          :title="ICONS[icon].label"
          :class="[option, 'size-10', icon === modelValue.icon ? `${COLOR_STYLES[modelValue.color].tile} ring-2 ring-current/40` : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800']"
        >
          <input type="radio" class="sr-only" :name="`${idPrefix}-icon`" :value="icon" :checked="icon === modelValue.icon" :aria-label="ICONS[icon].label" :data-icon="icon" @change="set({ icon })">
          <DefinitionGlyph :name="icon" class="size-5" />
        </label>
      </div>
      <p class="text-xs text-slate-500" :class="shown.length ? 'sr-only' : 'mt-2'" aria-live="polite" data-icon-search-none>
        {{ shown.length ? '' : 'No icon matches that. Try another word.' }}
      </p>
    </fieldset>

    <fieldset :disabled="disabled">
      <legend class="text-sm font-medium text-slate-700">Colour</legend>
      <div class="mt-2 flex flex-wrap gap-1.5">
        <label
          v-for="color in COLORS"
          :key="color"
          :title="COLOR_STYLES[color].label"
          :class="[option, 'size-8 rounded-full', color === modelValue.color ? 'ring-2 ring-slate-900/70 ring-offset-2' : 'hover:ring-2 hover:ring-slate-300 hover:ring-offset-2']"
        >
          <input type="radio" class="sr-only" :name="`${idPrefix}-color`" :value="color" :checked="color === modelValue.color" :aria-label="COLOR_STYLES[color].label" :data-color="color" @change="set({ color })">
          <span class="size-5 rounded-full" :class="COLOR_STYLES[color].swatch" />
        </label>
      </div>
    </fieldset>
  </div>
</template>
