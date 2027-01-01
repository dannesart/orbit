<!--
  The one question before leaving unsaved work (leaving.ts): a new Definition, or a draft of a next
  version (its own words, passed in). Adapted from the approved experiment's LeaveDialog (d166c65):
  Orbit's confirmation dialog, with Keep editing as the safe, focused, first choice; Escape keeps
  editing too. Discard is the explicit way to lose it.
-->
<script setup lang="ts">
const props = withDefaults(defineProps<{ open: boolean; title?: string; text?: string; confirm?: string; stay?: string }>(), {
  title: 'Discard this new Definition?',
  text: 'It hasn’t been saved. Discarding it loses its name and properties.',
  confirm: 'Discard',
  stay: 'Keep editing',
})
const emit = defineEmits<{ stay: []; discard: [] }>()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const stayButton = useTemplateRef<HTMLButtonElement>('stayButton')

watch(() => props.open, async (open) => {
  if (open) {
    dialog.value?.showModal()
    await nextTick()
    stayButton.value?.focus()
  } else {
    dialog.value?.close()
  }
})

function onCancel(event: Event) {
  event.preventDefault() // Escape means keep editing
  emit('stay')
}
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="discard-title"
    aria-describedby="discard-what"
    class="surface-dialog"
    data-discard-dialog
    @cancel="onCancel"
  >
    <div v-if="open" class="animate-rise p-6">
      <h2 id="discard-title" class="text-lg font-semibold tracking-tight text-balance text-slate-900">{{ title }}</h2>
      <p id="discard-what" class="mt-2 text-sm text-pretty text-slate-600">{{ text }}</p>
      <div class="mt-6 flex flex-wrap items-center justify-end gap-3">
        <button type="button" class="btn-danger" data-discard @click="emit('discard')">{{ confirm }}</button>
        <button ref="stayButton" type="button" class="btn-primary" data-keep-editing @click="emit('stay')">{{ stay }}</button>
      </div>
    </div>
  </dialog>
</template>
