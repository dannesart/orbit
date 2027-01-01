<!--
  A row's secondary actions behind an ellipsis, the same wherever a row has them (PersonMenu,
  InvitationMenu). The actions are MenuItems in the slot; `close` closes it and gives focus back to
  the button. While one is under way (`busy`), the button says so and can't be opened.
-->
<script setup lang="ts">
defineProps<{ label: string; busy?: boolean }>()
const { open, root, trigger, menu, close, toggle, onKeydown } = useMenu()
const ids = useId()
</script>

<template>
  <div ref="root" class="relative shrink-0">
    <button
      ref="trigger"
      type="button"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? `${ids}-menu` : undefined"
      :aria-label="label"
      :aria-busy="busy || undefined"
      :disabled="busy"
      class="btn-icon btn-sm tap-target relative disabled:cursor-wait"
      @click="toggle"
    >
      <Spinner v-if="busy" class="size-4" />
      <svg v-else viewBox="0 0 16 16" class="size-4" fill="currentColor" aria-hidden="true">
        <circle cx="3.5" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="12.5" cy="8" r="1.4" />
      </svg>
    </button>
    <div
      v-if="open"
      :id="`${ids}-menu`"
      ref="menu"
      role="menu"
      :aria-label="label"
      class="absolute top-full right-0 z-20 mt-1 w-56 animate-rise surface-menu"
      @keydown="onKeydown"
    >
      <slot :close="close" />
    </div>
  </div>
</template>
