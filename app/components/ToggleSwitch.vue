<!--
  Orbit's on/off switch: a button with role="switch", its state in aria-checked and its name in
  aria-label (what turning it on does). Used where one choice takes effect at once: a workspace's
  assistant policy (WorkspaceAssistants) and where a person's assistant may take part
  (PersonalAssistants). `busy` marks the switch whose change is with the server. `inactive`: on, but
  without effect for now, so it doesn't look as if it were in use.
-->
<script setup lang="ts">
defineProps<{ checked: boolean; label: string; disabled?: boolean; busy?: boolean; inactive?: boolean }>()
defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-checked="checked"
    :aria-label="label"
    :disabled="disabled"
    :aria-busy="busy || undefined"
    class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
    :class="!checked ? 'bg-slate-300' : inactive ? 'bg-slate-400' : 'bg-accent-600'"
    @click="$emit('toggle')"
  >
    <span class="inline-block size-5 rounded-full bg-white shadow transition" :class="checked ? 'translate-x-5.5' : 'translate-x-0.5'" aria-hidden="true" />
  </button>
</template>
