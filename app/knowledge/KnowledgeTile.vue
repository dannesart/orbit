<!--
  A Knowledge document's tile. With an appearance of its own (#465), its icon on its colour's subtle
  tint, drawn from the very icons and palette Definitions use (appearance.ts, DefinitionGlyph). Without
  one, the navigation's Knowledge icon (an open book) on a quiet neutral ground, as every document had
  before. Both at the same sizes, so a Library mixing them lines up. Decorative: the title beside it
  says which document.
-->
<script setup lang="ts">
import type { KnowledgeAppearance } from '#shared/features/knowledge'
import { COLOR_STYLES } from '~/definitions/appearance'
import DefinitionGlyph from '~/definitions/DefinitionGlyph.vue'

const props = withDefaults(defineProps<{ size?: 'sm' | 'md' | 'lg'; appearance?: KnowledgeAppearance }>(), { size: 'md', appearance: null })
const sizes = { sm: 'size-8 rounded-lg', md: 'size-10 rounded-xl', lg: 'size-12 rounded-2xl' } as const
const glyphs = { sm: 'size-4', md: 'size-5', lg: 'size-6' } as const
</script>

<template>
  <span
    v-if="props.appearance"
    aria-hidden="true"
    class="grid shrink-0 place-items-center"
    :class="[COLOR_STYLES[props.appearance.color].tile, sizes[props.size]]"
    data-knowledge-tile
    :data-knowledge-appearance="`${props.appearance.icon}:${props.appearance.color}`"
  >
    <DefinitionGlyph :name="props.appearance.icon" :class="glyphs[props.size]" />
  </span>
  <span
    v-else
    aria-hidden="true"
    class="grid shrink-0 place-items-center bg-slate-100 text-slate-600 ring-1 ring-slate-200/80"
    :class="sizes[props.size]"
    data-knowledge-tile
    data-knowledge-appearance="book"
  >
    <WorkspaceNavIcon name="knowledge" :class="glyphs[props.size]" />
  </span>
</template>
