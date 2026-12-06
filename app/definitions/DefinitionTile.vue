<!--
  A Definition's identity at a glance: its icon on its colour's tinted tile, wherever the Definition
  appears (Library, Studio, toolbox, references, previews). The one presentation of a Definition's
  appearance; anything unknown shows as the default (appearanceOf). Decorative: whatever it sits in
  names the Definition. Ported from the approved experiment (DefinitionTile.vue).
-->
<script setup lang="ts">
import { type Appearance, COLOR_STYLES, appearanceOf } from './appearance'
import DefinitionGlyph from './DefinitionGlyph.vue'

const props = withDefaults(defineProps<{ appearance?: Partial<Appearance> | null; size?: 'xs' | 'sm' | 'md' | 'lg' }>(), { appearance: null, size: 'md' })
const shown = computed(() => appearanceOf(props.appearance))
const sizes = { xs: 'size-6 rounded-md', sm: 'size-9 rounded-xl', md: 'size-10 rounded-xl', lg: 'size-12 rounded-2xl' } as const
const glyphs = { xs: 'size-3.5', sm: 'size-[18px]', md: 'size-5', lg: 'size-6' } as const
</script>

<template>
  <span aria-hidden="true" class="grid shrink-0 place-items-center" :class="[COLOR_STYLES[shown.color].tile, sizes[size]]" :data-appearance="`${shown.icon}:${shown.color}`">
    <DefinitionGlyph :name="shown.icon" :class="glyphs[size]" />
  </span>
</template>
