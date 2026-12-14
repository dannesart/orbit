<!--
  The workspace navigation's icons, in the style of Orbit's menu icons (16×16, 1.5 stroke).
  Home is a small orbit with its moon; Workflows is one step handing on to the next; Executions is a run, set going; Definitions is a card listing what something contains (the
  Definitions Library's own icon); Features is a part, a capability that fits into a flow; Knowledge is an open book; Settings and About are the icons the workspace menu used.
  The personal area's: Profile is a person; Assistants is a small bot. Back is the way out of an area (PlaceNav's `back`).
  Decorative: the navigation always shows the label beside it.
-->
<script lang="ts">
export type NavIconName = 'home' | 'workflows' | 'executions' | 'definitions' | 'features' | 'knowledge' | 'people' | 'settings' | 'about' | 'profile' | 'assistants' | 'back'
</script>

<script setup lang="ts">
defineProps<{ name: NavIconName }>()
</script>

<template>
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <template v-if="name === 'home'">
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="1.75" fill="currentColor" stroke="none" />
      <circle cx="12" cy="4" r="1.25" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'workflows'">
      <rect x="1.75" y="2.75" width="5" height="4" rx="1.25" />
      <rect x="9.25" y="9.25" width="5" height="4" rx="1.25" />
      <path d="M6.75 4.75h2.5a2 2 0 0 1 2 2v2.5" />
    </template>
    <template v-else-if="name === 'executions'">
      <circle cx="8" cy="8" r="6" />
      <path d="M6.75 5.6v4.8L10.6 8Z" fill="currentColor" stroke-width="1.25" />
    </template>
    <template v-else-if="name === 'definitions'">
      <rect x="2.75" y="2.75" width="10.5" height="10.5" rx="2" />
      <path d="M5.5 6h5M5.5 8.25h5M5.5 10.5h2.75" />
    </template>
    <template v-else-if="name === 'features'">
      <path d="M8 1.75 13.5 4.9v6.2L8 14.25 2.5 11.1V4.9Z" />
      <circle cx="8" cy="8" r="2" />
    </template>
    <template v-else-if="name === 'knowledge'">
      <path d="M8 4.25C6.75 3.25 4.75 2.75 2.25 3v9.25c2.5-.25 4.5.25 5.75 1.25 1.25-1 3.25-1.5 5.75-1.25V3c-2.5-.25-4.5.25-5.75 1.25Z" />
      <path d="M8 4.25v9.25" />
    </template>
    <template v-else-if="name === 'people'">
      <circle cx="6" cy="5.5" r="2.25" />
      <path d="M2 13c.4-2.3 2-3.5 4-3.5s3.6 1.2 4 3.5" />
      <path d="M10.5 3.6a2.25 2.25 0 0 1 0 3.8M12 9.8c1 .5 1.8 1.6 2 3.2" />
    </template>
    <template v-else-if="name === 'settings'">
      <path d="M2.5 4.5h6M12.5 4.5h1M2.5 11.5h1M7.5 11.5h6" />
      <circle cx="10.5" cy="4.5" r="1.75" />
      <circle cx="5.5" cy="11.5" r="1.75" />
    </template>
    <template v-else-if="name === 'profile'">
      <circle cx="8" cy="5.5" r="2.75" />
      <path d="M2.75 13.5c.5-2.6 2.6-4.25 5.25-4.25s4.75 1.65 5.25 4.25" />
    </template>
    <template v-else-if="name === 'back'">
      <path d="M13 8H3.5M7.5 3.75 3.25 8l4.25 4.25" />
    </template>
    <template v-else-if="name === 'assistants'">
      <rect x="2.75" y="5.25" width="10.5" height="8" rx="2.5" />
      <path d="M8 5.25v-2M6 9v.75M10 9v.75" />
      <circle cx="8" cy="2.5" r=".75" fill="currentColor" stroke="none" />
    </template>
    <template v-else>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 7.25v3.5M8 5.25v.01" />
    </template>
  </svg>
</template>
