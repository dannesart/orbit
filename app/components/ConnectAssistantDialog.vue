<!--
  How to connect an assistant (Claude, ChatGPT) to Orbit. A connection is always started from the
  assistant (Orbit can't start one itself): the person adds Orbit there (Claude: a custom connector;
  ChatGPT: a custom MCP server) with this deployment's MCP address, then approves it on Orbit's own
  consent page. Each assistant's steps are in its own words for its own screens (connectGuide). The
  address comes from the server (the deployment's configured issuer), never from the browser's
  location, and can be copied in one step.
-->
<script setup lang="ts">
import { connectGuide } from '~/utils/assistantConnections'
import { copyText } from '~/utils/invitations'

const props = defineProps<{ assistant: { key: string; name: string } | null; mcpUrl: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const copyButton = useTemplateRef<HTMLButtonElement>('copyButton')
const copied = ref<boolean | null>(null)
const guide = computed(() => (props.assistant ? connectGuide(props.assistant.key, props.assistant.name) : null))

watch(() => props.assistant, async (assistant) => {
  if (assistant) {
    copied.value = null
    dialog.value?.showModal()
    await nextTick()
    copyButton.value?.focus()
  } else {
    dialog.value?.close()
  }
})

async function copy() {
  copied.value = await copyText(props.mcpUrl, navigator.clipboard)
}
function onCancel(event: Event) {
  event.preventDefault() // Escape: the page decides
  emit('close')
}
</script>

<template>
  <dialog ref="dialog" aria-labelledby="connect-assistant-title" class="surface-dialog" data-connect-dialog :data-connect-assistant="assistant?.key" @cancel="onCancel">
    <div class="animate-rise p-6">
      <h2 id="connect-assistant-title" class="text-lg font-semibold tracking-tight text-balance text-slate-900">Connect {{ assistant?.name }} to Orbit</h2>
      <p class="mt-2 text-sm text-pretty text-slate-600">
        You connect from {{ assistant?.name }}: add Orbit there as a {{ guide?.kind }}, then approve it in Orbit.
      </p>

      <ol class="mt-5 space-y-4 text-sm text-slate-700">
        <li class="flex gap-3">
          <span class="grid size-6 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600" aria-hidden="true">1</span>
          <span class="text-pretty" data-connect-open><template v-for="(part, i) in guide?.open" :key="i"><strong v-if="typeof part !== 'string'" class="font-semibold">{{ part.strong }}</strong><template v-else>{{ part }}</template></template></span>
        </li>
        <li class="flex gap-3">
          <span class="grid size-6 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600" aria-hidden="true">2</span>
          <div class="min-w-0 flex-1">
            <p class="text-pretty">Name it <strong class="font-semibold">Orbit</strong> and use this address as its {{ guide?.addressField }}:</p>
            <div class="mt-2 flex gap-2">
              <input :value="mcpUrl" readonly aria-label="Orbit’s connector URL" class="field-compact mt-0 min-w-0 flex-1 font-mono text-xs" data-connect-url @focus="($event.target as HTMLInputElement).select()">
              <button ref="copyButton" type="button" class="btn-secondary btn-compact" data-connect-copy @click="copy">Copy</button>
            </div>
            <p class="mt-1.5 min-h-5 text-xs" :class="copied === false ? 'text-red-700' : 'text-slate-500'" aria-live="polite">
              {{ copied === true ? 'Copied.' : copied === false ? 'Couldn’t copy. Select the address and copy it yourself.' : '' }}
            </p>
          </div>
        </li>
        <li class="flex gap-3">
          <span class="grid size-6 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600" aria-hidden="true">3</span>
          <span class="text-pretty" data-connect-finish><template v-for="(part, i) in guide?.finish" :key="i"><strong v-if="typeof part !== 'string'" class="font-semibold">{{ part.strong }}</strong><template v-else>{{ part }}</template></template></span>
        </li>
      </ol>

      <p class="mt-5 rounded-2xl bg-slate-50 px-4 py-3 text-xs text-pretty text-slate-500 ring-1 ring-slate-200/70">
        It shows here as Connected once {{ assistant?.name }} has finished connecting. Connecting gives it no access to your
        workspaces: you then choose here the workspaces it may take part in, and it can only use what each of them allows assistants.
      </p>

      <div class="mt-6 flex justify-end">
        <button type="button" class="btn-secondary" @click="emit('close')">Done</button>
      </div>
    </div>
  </dialog>
</template>
