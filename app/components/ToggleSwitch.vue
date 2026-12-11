<!--
  Orbit's on/off switch: a button with role="switch", its state in aria-checked and its name in
  aria-label (what turning it on does). Used where one choice takes effect at once: a workspace's
  assistant policy (WorkspaceAssistants) and where a person's assistant may take part
  (PersonalAssistants). `busy` marks the switch whose change is with the server.
-->
<script setup lang="ts">
defineProps<{ checked: boolean; label: string; disabled?: boolean; busy?: boolean }>()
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
    :class="checked ? 'bg-accent-600' : 'bg-slate-300'"
    @click="$emit('toggle')"
  >
    <span class="inline-block size-5 rounded-full bg-white shadow transition" :class="checked ? 'translate-x-5.5' : 'translate-x-0.5'" aria-hidden="true" />
  </button>
</template>
