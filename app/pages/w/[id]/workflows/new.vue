<script setup lang="ts">
// Making a Workflow: a name, and a description if you like. Nothing else to choose first (no
// trigger, Definition or template): an empty Workflow is a legitimate start. Create makes it with
// its empty draft, then opens its Designer straight away (replacing this page, so Back from the
// Designer returns to the Library, not to an empty form).
//
// What's typed is protected like any unsaved work (definitions/leaving.ts): leaving, reloading,
// closing the tab and signing out ask first; while Create is with the server, leaving waits for its
// answer; a refusal or failure keeps everything as typed.
import type { WorkflowDetail } from '~~/server/utils/workflows'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import { workflowPath, workflowsKey, workflowsPath } from '~/workflows/library'
import { createNewWorkflowForm } from '~/workflows/newWorkflow'
import WorkflowTile from '~/workflows/WorkflowTile.vue'

const { workspace: ws } = useCurrentWorkspace()
useHead({ title: () => `New Workflow · ${ws.value.name} · Orbit` })

const form = createNewWorkflowForm({
  create: (request) => $fetch<WorkflowDetail>(`/api/workspaces/${ws.value.id}/workflows`, { method: 'POST', body: request }),
})
const { name, description, saving, shown, made } = form

const guard = createLeaveGuard(() => ({ dirty: form.dirty.value, saving: saving.value, saved: !!made.value }))
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut()
})
watch(saving, (now) => { if (!now) held.value = false })
watch(form.dirty, (now) => { if (now) guard.rearm() })

async function create() {
  const workflow = await form.submit()
  if (!workflow) return nextTick(() => document.getElementById('new-workflow-problems')?.focus())
  clearNuxtData(workflowsKey(ws.value.id)) // the Library asks again next time
  await navigateTo(workflowPath(ws.value.id, workflow.id), { replace: true })
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12">
    <NuxtLink :to="workflowsPath(ws.id)" class="text-sm text-slate-500 transition hover:text-slate-800">‹ Workflows</NuxtLink>
    <div class="mt-3 flex items-center gap-3">
      <WorkflowTile />
      <h1 class="min-w-0 truncate text-2xl font-semibold tracking-tight text-slate-900">New Workflow</h1>
    </div>

    <form class="mt-6 max-w-xl" novalidate data-new-workflow-form @submit.prevent="create">
      <label for="new-workflow-name" class="block text-sm font-medium text-slate-700">Name</label>
      <input
        id="new-workflow-name"
        :value="name"
        type="text"
        maxlength="64"
        autocomplete="off"
        placeholder="Welcome a new employee"
        class="field"
        data-new-workflow-name
        @input="form.edit({ name: ($event.target as HTMLInputElement).value })"
      >

      <label for="new-workflow-description" class="mt-5 flex items-baseline justify-between text-sm font-medium text-slate-700">
        <span>Description <span class="font-normal text-slate-400">Optional</span></span>
        <span class="text-xs font-normal text-slate-400" aria-hidden="true">{{ [...description].length }}/280</span>
      </label>
      <textarea
        id="new-workflow-description"
        :value="description"
        rows="3"
        maxlength="280"
        class="field resize-none"
        placeholder="What it’s for, in a sentence"
        data-new-workflow-description
        @input="form.edit({ description: ($event.target as HTMLTextAreaElement).value })"
      />

      <div v-if="shown.length" id="new-workflow-problems" tabindex="-1" class="mt-5 rounded-2xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" aria-live="polite" data-new-workflow-problems>
        <ul class="list-disc pl-5"><li v-for="p in shown" :key="p">{{ p }}</li></ul>
      </div>

      <div class="mt-6 flex flex-wrap items-center gap-3">
        <button type="submit" class="btn-primary w-auto rounded-full px-5 py-2 text-sm" :disabled="saving || !!made" data-create-workflow>
          <Spinner v-if="saving || made" />
          {{ saving || made ? 'Creating…' : 'Create Workflow' }}
        </button>
        <p v-if="held && saving" class="text-sm text-slate-500" role="status" data-still-saving>Still creating. You can leave once Orbit has answered.</p>
        <p v-else class="text-sm text-slate-500">It starts as an empty draft.</p>
      </div>
    </form>

    <DiscardDialog
      :open="asking"
      title="Discard this new Workflow?"
      text="It hasn’t been created. Discarding it loses its name and description."
      @stay="guard.answer(false)"
      @discard="guard.answer(true)"
    />
  </main>
</template>
