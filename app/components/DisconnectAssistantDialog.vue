<!--
  The one confirmation before disconnecting an assistant from the person's account: what it means
  (no access from now on) and that they can connect it again from the assistant.
-->
<script setup lang="ts">
const props = defineProps<{ assistant: { name: string } | null; busy: boolean }>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton')
const name = computed(() => props.assistant?.name ?? 'this assistant')

watch(() => props.assistant, async (assistant) => {
  if (assistant) {
    dialog.value?.showModal()
    await nextTick()
    cancelButton.value?.focus() // the safe choice first
  } else {
    dialog.value?.close()
  }
})

function onCancel(event: Event) {
  event.preventDefault() // Escape: the page decides (not while disconnecting)
  if (!props.busy) emit('cancel')
}
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="disconnect-title"
    aria-describedby="disconnect-what"
    class="surface-dialog"
    data-disconnect-dialog
    @cancel="onCancel"
  >
    <div class="animate-rise p-6">
      <h2 id="disconnect-title" class="text-lg font-semibold tracking-tight text-balance text-slate-900">Disconnect {{ name }}?</h2>
      <p id="disconnect-what" class="mt-2 text-sm text-pretty text-slate-600">
        {{ name }} will lose its connection to your Orbit account right away. You can connect it again
        from {{ name }} whenever you like.
      </p>
      <div class="mt-6 flex items-center justify-end gap-5">
        <button ref="cancelButton" type="button" class="link px-1 py-2" :disabled="busy" @click="emit('cancel')">Cancel</button>
        <button type="button" class="btn-danger" :disabled="busy" :aria-busy="busy" data-disconnect-confirm @click="emit('confirm')">
          <Spinner v-if="busy" />
          {{ busy ? 'Disconnecting…' : 'Disconnect' }}
        </button>
      </div>
    </div>
  </dialog>
</template>
