<!--
  A Workflow's name and description, edited by themselves (details.vue): the same draft, saved the same way as
  in its Designer (draftEditor.ts). Only the name and description change here; its steps and
  connections are sent back exactly as saved, so the save makes the next draft revision and nothing
  else. Who may, and the server's checks, are unchanged: its maker, the owner and stewards.

  If someone saved the draft meanwhile (in the Designer, or here), nothing is written over: the save is
  refused, these edits stay, and the person can replace them with the latest. Leaving with unsaved
  changes asks first, as everywhere in Orbit.
-->
<script setup lang="ts">
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { WORKFLOW_DESCRIPTION_MAX, WORKFLOW_NAME_MAX } from '#shared/features/workflows'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import { type DraftSaved, createDraftEditor } from './draftEditor'

const props = defineProps<{ workflow: WorkflowDetail; workspaceId: string }>()
// `latest`: the Workflow as someone else saved it, loaded here; its composition may differ from before.
const emit = defineEmits<{ saved: [workflow: WorkflowDetail]; latest: [workflow: WorkflowDetail]; done: [] }>()

const url = `/api/workspaces/${props.workspaceId}/workflows/${props.workflow.id}`
const editor = createDraftEditor({
  saved: props.workflow,
  // (A plain string: the typed router would otherwise narrow this path to its GET.)
  save: (request) => $fetch<DraftSaved>(`${url}/draft` as string, { method: 'PUT', body: request }),
})
const { saved, name, description, saving, stale, dirty, shown, ready } = editor

const guard = createLeaveGuard(() => ({ dirty: dirty.value, saving: saving.value, saved: false }))
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
const nameInput = useTemplateRef<HTMLInputElement>('nameInput')
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave)
  nameInput.value?.focus()
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut()
})
watch(saving, (now) => { if (!now) held.value = false })
watch(dirty, (now) => { if (now) guard.rearm() })

async function save() {
  const answer = await editor.submit()
  if (!answer) return nextTick(() => document.getElementById('workflow-details-problems')?.focus())
  emit('saved', answer.workflow)
  emit('done')
}

// Someone saved meanwhile: replace these edits with the latest (asked first), or keep them.
const confirmingLatest = ref(false)
const loadingLatest = ref(false)
const latestProblem = ref('')
async function loadLatest() {
  confirmingLatest.value = false
  loadingLatest.value = true
  latestProblem.value = ''
  try {
    const latest = await $fetch<WorkflowDetail>(url)
    editor.reset(latest)
    guard.rearm()
    emit('latest', latest)
  } catch {
    latestProblem.value = 'The latest couldn’t be loaded. Your changes are still here.'
  } finally {
    loadingLatest.value = false
  }
}

// While Orbit is answering (a save, or the latest), the name and description hold still: what it
// answers replaces what's here, so nothing typed meanwhile could be lost.
const holding = computed(() => saving.value || loadingLatest.value)
</script>

<template>
  <form novalidate aria-labelledby="workflow-details-title" data-workflow-details-form @submit.prevent="save">
    <h2 id="workflow-details-title" class="sr-only">Details of {{ saved.draft.name }}</h2>
    <!-- One white working surface: the name and description, and nothing else -->
    <div class="card p-5 sm:p-8" data-workflow-details-surface>
      <label for="workflow-details-name" class="block text-sm font-medium text-slate-700">Name</label>
      <input
        id="workflow-details-name"
        ref="nameInput"
        :value="name"
        type="text"
        :maxlength="WORKFLOW_NAME_MAX"
        :readonly="holding"
        autocomplete="off"
        class="field"
        data-workflow-details-name
        @input="editor.edit({ name: ($event.target as HTMLInputElement).value })"
      >
      <label for="workflow-details-description" class="mt-5 flex items-baseline justify-between text-sm font-medium text-slate-700">
        <span>Description <span class="font-normal text-slate-400">Optional</span></span>
        <span class="text-xs font-normal text-slate-400" aria-hidden="true">{{ [...description].length }}/{{ WORKFLOW_DESCRIPTION_MAX }}</span>
      </label>
      <textarea
        id="workflow-details-description"
        :value="description"
        rows="3"
        :maxlength="WORKFLOW_DESCRIPTION_MAX"
        :readonly="holding"
        class="field resize-none"
        placeholder="What it’s for, in a sentence"
        data-workflow-details-description
        @input="editor.edit({ description: ($event.target as HTMLTextAreaElement).value })"
      />
    </div>

    <PageActions>
      <template v-if="stale !== null" #notice>
        <div class="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="alert" data-workflow-details-stale>
          <p class="font-medium">Revision {{ stale }} was saved while you were editing</p>
          <p class="mt-1">Nothing of yours was saved, and your changes are still here.</p>
          <button type="button" class="link mt-2" :disabled="loadingLatest" data-workflow-details-latest @click="confirmingLatest = true">
            {{ loadingLatest ? 'Loading…' : 'Replace my changes with it' }}
          </button>
          <p v-if="latestProblem" class="mt-2" role="status">{{ latestProblem }}</p>
        </div>
      </template>
      <template v-else-if="shown.length" #notice>
        <div id="workflow-details-problems" tabindex="-1" class="rounded-xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" role="alert" data-workflow-details-problems>
          <ul class="list-disc pl-5"><li v-for="p in shown" :key="p">{{ p }}</li></ul>
        </div>
      </template>
      <template #status>
        <p v-if="held && saving" role="status">Still saving. You can leave once Orbit has answered.</p>
        <p v-else class="hidden sm:block">Saving makes draft revision {{ saved.draft.revision + 1 }}</p>
      </template>
      <button type="button" class="link text-sm" :disabled="holding" data-workflow-details-cancel @click="emit('done')">Cancel</button>
      <button type="submit" class="btn-primary" :disabled="!ready" :aria-busy="saving" data-workflow-details-save>
        <Spinner v-if="saving" />
        {{ saving ? 'Saving…' : 'Save' }}
      </button>
    </PageActions>

    <DiscardDialog
      :open="asking"
      title="Discard your changes?"
      text="They haven’t been saved. Discarding them keeps the Workflow as it was."
      @stay="guard.answer(false)"
      @discard="guard.answer(true)"
    />
    <DiscardDialog
      :open="confirmingLatest"
      :title="`Replace your changes with revision ${stale}?`"
      text="Your unsaved name and description here are replaced by the latest."
      confirm="Replace"
      @stay="confirmingLatest = false"
      @discard="loadLatest"
    />
  </form>
</template>
