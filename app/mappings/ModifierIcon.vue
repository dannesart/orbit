<!--
  A modifier's icon, drawn on the same 16-unit grid and stroke as Orbit's other icons. One without an
  icon of its own (an operation the editor has no words for) gets a neutral one.
-->
<script setup lang="ts">
defineProps<{ name?: 'trim' | 'first' | 'upper' | 'lower' }>()
</script>

<template>
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <!-- Remove surrounding spaces: the edges move in on the text -->
    <template v-if="name === 'trim'">
      <path d="M1.5 4v8M14.5 4v8" />
      <path d="M3.5 8h2.5M4.8 6.5 6.3 8 4.8 9.5M12.5 8H10M11.2 6.5 9.7 8l1.5 1.5" />
    </template>
    <!-- First character: one letter kept, the rest faded away -->
    <template v-else-if="name === 'first'">
      <path d="M2 12.5 4.5 3.5 7 12.5M2.9 9.5h3.2" />
      <path d="M9.5 12.5h1M12 12.5h1M14.5 12.5h.01" opacity=".5" />
    </template>
    <!-- Uppercase: capitals -->
    <template v-else-if="name === 'upper'">
      <path d="M1.5 12.5 4 3.5l2.5 9M2.4 9.5h3.2" />
      <path d="M8.5 12.5v-9h2.75a2.1 2.1 0 0 1 0 4.2H8.5h3.1a2.4 2.4 0 0 1 0 4.8H8.5Z" />
    </template>
    <!-- Lowercase: small letters -->
    <template v-else-if="name === 'lower'">
      <path d="M6 7.5v5M6 10a2.25 2.25 0 1 1-4.5 0A2.25 2.25 0 0 1 6 10Z" />
      <path d="M9 3.5v9M9 10a2.25 2.25 0 1 0 4.5 0A2.25 2.25 0 0 0 9 10Z" />
    </template>
    <template v-else>
      <path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" />
    </template>
  </svg>
</template>
