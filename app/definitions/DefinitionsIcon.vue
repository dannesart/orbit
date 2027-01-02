<!--
  The Definitions place's small icons: outlines in the style of Orbit's navigation icons (16×16
  grid, round caps). The Definition icon is the one the navigation uses for Definitions, so a card
  and the place it lives in look alike. The three property types: text (a T), number (a hash) and
  yes or no (a toggle). Compare, undo and redo are Lucide's GitCompareArrows,
  Undo2 and Redo2 (ISC), scaled from its 24×24 grid. Always decorative: the control they sit in is named.
-->
<script setup lang="ts">
export type DefinitionsIconName =
  | 'definition' | 'lock' | 'plus' | 'chevron' | 'pencil' | 'close'
  | 'string' | 'number' | 'boolean' | 'grip' | 'up' | 'down' | 'reset' | 'flask' | 'search' | 'object' | 'reference' | 'open' | 'grid' | 'list' | 'compare' | 'undo' | 'redo' | 'info' | 'sparkle' | 'envelope' | 'history' | 'comment'
defineProps<{ name: DefinitionsIconName }>()
</script>

<template>
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'definition'">
      <rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2" />
      <path d="M5.5 6h5M5.5 8.25h5M5.5 10.5h2.75" />
    </template>
    <template v-else-if="name === 'lock'">
      <rect x="3.5" y="7" width="9" height="6.25" rx="1.5" />
      <path d="M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7" />
    </template>
    <path v-else-if="name === 'plus'" d="M8 3.5v9M3.5 8h9" />
    <path v-else-if="name === 'chevron'" d="m6 3.5 4.5 4.5L6 12.5" />
    <template v-else-if="name === 'pencil'">
      <path d="M10.9 2.7a1.5 1.5 0 0 1 2.1 2.1L5.6 12.3l-2.8.7.7-2.8 7.4-7.5Z" />
      <path d="m9.8 3.8 2.3 2.3" />
    </template>
    <path v-else-if="name === 'string'" d="M3.75 4.25h8.5M8 4.25v8M6.5 12.25h3" />
    <path v-else-if="name === 'number'" d="M6.25 2.75 5.25 13.25M10.75 2.75l-1 10.5M3.25 6h10M2.75 10h10" />
    <template v-else-if="name === 'boolean'">
      <rect x="1.75" y="4.75" width="12.5" height="6.5" rx="3.25" />
      <circle cx="11" cy="8" r="1.75" />
    </template>
    <path v-else-if="name === 'grip'" d="M6 4v.01M10 4v.01M6 8v.01M10 8v.01M6 12v.01M10 12v.01" stroke-width="2" />
    <path v-else-if="name === 'up'" d="m4 9.5 4-4 4 4" />
    <path v-else-if="name === 'down'" d="m4 6.5 4 4 4-4" />
    <template v-else-if="name === 'reset'">
      <path d="M3 8a5 5 0 1 0 1.5-3.55" />
      <path d="M3 2.75V5.5h2.75" />
    </template>
    <path v-else-if="name === 'object'" d="M5.5 2.75H5a1.5 1.5 0 0 0-1.5 1.5v2.25L2.25 8 3.5 9.5v2.25a1.5 1.5 0 0 0 1.5 1.5h.5M10.5 2.75h.5a1.5 1.5 0 0 1 1.5 1.5v2.25L13.75 8 12.5 9.5v2.25a1.5 1.5 0 0 1-1.5 1.5h-.5" />
    <template v-else-if="name === 'reference'">
      <path d="M6.75 9.25a2.75 2.75 0 0 0 3.9.1l2-2a2.75 2.75 0 0 0-3.9-3.9l-.7.7" />
      <path d="M9.25 6.75a2.75 2.75 0 0 0-3.9-.1l-2 2a2.75 2.75 0 0 0 3.9 3.9l.7-.7" />
    </template>
    <path v-else-if="name === 'open'" d="M6.5 3.25H4.25a1 1 0 0 0-1 1v7.5a1 1 0 0 0 1 1h7.5a1 1 0 0 0 1-1V9.5M9.25 2.75h4v4M13 3 7.75 8.25" />
    <template v-else-if="name === 'grid'">
      <rect x="2.75" y="2.75" width="4.25" height="4.25" rx="1" /><rect x="9" y="2.75" width="4.25" height="4.25" rx="1" />
      <rect x="2.75" y="9" width="4.25" height="4.25" rx="1" /><rect x="9" y="9" width="4.25" height="4.25" rx="1" />
    </template>
    <path v-else-if="name === 'list'" d="M5.75 4.25h7.5M5.75 8h7.5M5.75 11.75h7.5M2.75 4.25v.01M2.75 8v.01M2.75 11.75v.01" />
    <g v-else-if="name === 'compare'" transform="scale(.6667)" stroke-width="2">
      <circle cx="5" cy="6" r="3" /><path d="M12 6h5a2 2 0 0 1 2 2v7M15 9l-3-3 3-3" />
      <circle cx="19" cy="18" r="3" /><path d="M12 18H7a2 2 0 0 1-2-2V9M9 15l3 3-3 3" />
    </g>
    <g v-else-if="name === 'undo'" transform="scale(.6667)" stroke-width="2"><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></g>
    <g v-else-if="name === 'redo'" transform="scale(.6667)" stroke-width="2"><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" /></g>
    <template v-else-if="name === 'info'">
      <circle cx="8" cy="8" r="5.75" /><path d="M8 7.25v3.5M8 5.25v.01" />
    </template>
    <g v-else-if="name === 'sparkle'" stroke-width="1.5">
      <path d="M7 2.5c.45 2.6 1.4 3.55 4 4-2.6.45-3.55 1.4-4 4-.45-2.6-1.4-3.55-4-4 2.6-.45 3.55-1.4 4-4Z" />
      <path d="M12.25 9.75c.2 1.1.6 1.5 1.75 1.75-1.15.25-1.55.65-1.75 1.75-.2-1.1-.6-1.5-1.75-1.75 1.15-.25 1.55-.65 1.75-1.75Z" />
    </g>
    <template v-else-if="name === 'history'">
      <path d="M2.75 8a5.25 5.25 0 1 0 1.6-3.77L2.75 5.75" />
      <path d="M2.75 2.75v3h3M8 5.25V8l2 1.25" />
    </template>
    <path v-else-if="name === 'comment'" d="M4.5 3.25h7a1.5 1.5 0 0 1 1.5 1.5v4.5a1.5 1.5 0 0 1-1.5 1.5H8l-2.75 2.25v-2.25H4.5A1.5 1.5 0 0 1 3 9.25v-4.5a1.5 1.5 0 0 1 1.5-1.5Z" />
    <template v-else-if="name === 'envelope'">
      <rect x="2" y="3.5" width="12" height="9" rx="1.75" />
      <path d="m2.5 5 5.5 4 5.5-4" />
    </template>
    <template v-else-if="name === 'search'">
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3 3" />
    </template>
    <template v-else-if="name === 'flask'">
      <path d="M6.25 2.75h3.5M6.75 2.75v3.5L3.4 11.9a1 1 0 0 0 .87 1.35h7.46a1 1 0 0 0 .87-1.35L9.25 6.25v-3.5" />
      <path d="M5 10h6" />
    </template>
    <path v-else d="m4 4 8 8M12 4l-8 8" />
  </svg>
</template>
