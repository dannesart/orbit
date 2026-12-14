<!--
  The Designer's small icons, from the approved experiment's DesignerIcon (16×16, 1.5 stroke): what a
  step is (the Input, Console, Transform; Example data in runs recorded before the Input), and the few
  actions the Designer has. Decorative: the control or card they sit in carries the words.
-->
<script setup lang="ts">
defineProps<{ name: 'input' | 'example' | 'console' | 'transform' | 'plus' | 'minus' | 'fit' | 'trash' | 'undo' | 'close' | 'unlink' }>()
</script>

<template>
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'input'">
      <path d="M9.5 2.75h2.75a1 1 0 0 1 1 1v8.5a1 1 0 0 1-1 1H9.5" />
      <path d="M6.25 4.75 9.5 8l-3.25 3.25M9.5 8H2.75" />
    </template>
    <template v-else-if="name === 'example'">
      <rect x="3" y="2.5" width="10" height="11" rx="2" />
      <path d="M5.75 6h4.5M5.75 8.5h4.5M5.75 11h2.5" />
    </template>
    <template v-else-if="name === 'console'">
      <path d="M1.75 8S4 3.75 8 3.75 14.25 8 14.25 8 12 12.25 8 12.25 1.75 8 1.75 8Z" />
      <circle cx="8" cy="8" r="1.75" />
    </template>
    <template v-else-if="name === 'transform'">
      <path d="M2.5 5h8.5M8.5 2.5 11 5 8.5 7.5" />
      <path d="M13.5 11H5M7.5 8.5 5 11l2.5 2.5" />
    </template>
    <path v-else-if="name === 'plus'" d="M8 3v10M3 8h10" />
    <path v-else-if="name === 'minus'" d="M3 8h10" />
    <path v-else-if="name === 'fit'" d="M2.75 5.5V3.75a1 1 0 0 1 1-1H5.5M10.5 2.75h1.75a1 1 0 0 1 1 1V5.5M13.25 10.5v1.75a1 1 0 0 1-1 1H10.5M5.5 13.25H3.75a1 1 0 0 1-1-1V10.5" />
    <template v-else-if="name === 'trash'">
      <path d="M2.75 4.25h10.5M6.25 4.25V2.75h3.5v1.5M4.25 4.25l.6 8.6a1 1 0 0 0 1 .9h4.3a1 1 0 0 0 1-.9l.6-8.6" />
    </template>
    <template v-else-if="name === 'undo'">
      <path d="M5.5 4 2.75 6.75 5.5 9.5" />
      <path d="M3 6.75h6.25a3.75 3.75 0 0 1 0 7.5H7" />
    </template>
    <template v-else-if="name === 'unlink'">
      <path d="M6.5 9.5 9.5 6.5M4.75 7.25l-1 1a2.5 2.5 0 0 0 3.5 3.5l1-1M11.25 8.75l1-1a2.5 2.5 0 0 0-3.5-3.5l-1 1" />
    </template>
    <path v-else d="m4 4 8 8M12 4l-8 8" />
  </svg>
</template>
