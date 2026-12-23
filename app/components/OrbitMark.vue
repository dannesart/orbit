<!--
  Orbit's mark: the symbol and the word. `compact`: below 24rem (the smallest phones) only the symbol shows, so
  what sits beside it (the workspace header's name) has the room; the word stays for screen readers.
-->
<script setup lang="ts">
defineProps<{ compact?: boolean }>()
</script>

<template>
  <span class="inline-flex items-center gap-2 font-semibold tracking-tight text-slate-900">
    <OrbitSymbol class="size-6" />
    <span :class="{ 'max-[24rem]:sr-only': compact }">Orbit</span>
  </span>
</template>
