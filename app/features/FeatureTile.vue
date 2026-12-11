<!--
  A Feature's tile: its glyph, as the Designer draws its steps (StepIcon), on the same quiet neutral
  ground as a Workflow's tile. Features have no colour of their own; Orbit's pink stays for actions.
  Decorative: the name beside it says which Feature.
-->
<script setup lang="ts">
import type { Feature } from '#shared/features/featureCatalogue'
import StepIcon from '~/workflows/StepIcon.vue'

const props = withDefaults(defineProps<{ glyph: Feature['glyph']; size?: 'sm' | 'md' | 'lg' }>(), { size: 'md' })
const sizes = { sm: 'size-9 rounded-xl', md: 'size-10 rounded-xl', lg: 'size-12 rounded-2xl' } as const
const glyphs = { sm: 'size-[18px]', md: 'size-5', lg: 'size-6' } as const
</script>

<template>
  <span
    aria-hidden="true"
    class="grid shrink-0 place-items-center bg-slate-100 text-slate-600 ring-1 ring-slate-200/80"
    :class="sizes[props.size]"
    :data-feature-tile="props.glyph"
  >
    <StepIcon :name="props.glyph" :class="glyphs[props.size]" />
  </span>
</template>
