<!--
  The one question before leaving unsaved work (leaving.ts): a new Definition, or a draft of a next
  version (its own words, passed in). Adapted from the approved experiment's LeaveDialog (d166c65):
  Orbit's confirmation dialog, with Keep editing as the safe, focused, first choice; Escape keeps
  editing too. Discard is the explicit way to lose it.
-->
<script setup lang="ts">
const props = withDefaults(defineProps<{ open: boolean; title?: string; text?: string; confirm?: string }>(), {
  title: 'Discard this new Definition?',
  text: 'It hasn’t been saved. Discarding it loses its name and properties.',
  confirm: 'Discard',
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
    class="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-md rounded-3xl border border-slate-200/80 bg-white p-0 text-left text-slate-800 shadow-xl shadow-slate-900/10 backdrop:bg-slate-900/20 backdrop:backdrop-blur-[2px] sm:my-auto"
    data-discard-dialog
    @cancel="onCancel"
  >
    <div v-if="open" class="animate-rise p-6">
      <h2 id="discard-title" class="text-lg font-semibold tracking-tight text-balance text-slate-900">{{ title }}</h2>
      <p id="discard-what" class="mt-2 text-sm text-pretty text-slate-600">{{ text }}</p>
      <div class="mt-6 flex flex-wrap items-center justify-end gap-3">
        <button type="button" class="rounded-full px-4 py-2 text-sm font-medium text-red-700 ring-1 ring-red-200 transition hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500" data-discard @click="emit('discard')">{{ confirm }}</button>
        <button ref="stayButton" type="button" class="btn-primary w-auto rounded-full px-5 py-2 text-sm" data-keep-editing @click="emit('stay')">Keep editing</button>
      </div>
    </div>
  </dialog>
</template>
