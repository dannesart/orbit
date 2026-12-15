<script setup lang="ts">
// Making a Workflow: a name, and a description if you like. Nothing else to choose first (no
// trigger, Definition or template): an empty Workflow is a legitimate start. Create makes it with
// its empty draft, then opens its Designer straight away (replacing this page, so Back from the
// Designer returns to the Library, not to an empty form).
//
// What's typed is protected like any unsaved work (definitions/leaving.ts): leaving, reloading,
// closing the tab and signing out ask first; while Create is with the server, leaving waits for its
// answer; a refusal or failure keeps everything as typed.
//
// Laid out as New Definition is (pages/w/[id]/definitions/new.vue): what's being made in view, its
// fields in a card, and Cancel and Create at the right of the card's own footer. Nothing of a
// Definition's (tabs, icon or colour): a Workflow has none of those.
import type { WorkflowDetail } from '~~/server/utils/workflows'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import { designerPath, workflowsKey, workflowsPath } from '~/workflows/library'
import { createNewWorkflowForm } from '~/workflows/newWorkflow'
import WorkflowTile from '~/workflows/WorkflowTile.vue'

const { workspace: ws } = useCurrentWorkspace()
const back = computed(() => workspaceBack(useRoute().path, ws.value.id))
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
  await navigateTo(designerPath(ws.value.id, workflow.id), { replace: true }) // a new Workflow is for building: straight into its Designer
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-3xl lg:px-0 lg:pb-12">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />

    <form novalidate data-new-workflow-form @submit.prevent="create">
      <!-- What's being made: always in view -->
      <header class="flex min-w-0 items-center gap-3">
        <WorkflowTile size="lg" />
        <div class="min-w-0">
          <h1 id="new-workflow" class="truncate page-title">{{ name.trim() || 'New Workflow' }}</h1>
          <p class="text-sm text-slate-500">It starts as an empty draft.</p>
        </div>
      </header>

      <div class="mt-6 card p-4 sm:p-8">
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

        <div class="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
          <div v-if="shown.length" id="new-workflow-problems" tabindex="-1" class="w-full rounded-2xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" aria-live="polite" data-new-workflow-problems>
            <ul class="list-disc pl-5"><li v-for="p in shown" :key="p">{{ p }}</li></ul>
          </div>
          <p v-if="held && saving" class="mr-auto text-sm text-slate-500" role="status" data-still-saving>Still creating. You can leave once Orbit has answered.</p>
          <NuxtLink :to="workflowsPath(ws.id)" class="link text-sm">Cancel</NuxtLink>
          <button type="submit" class="btn-primary" :disabled="saving || !!made" data-create-workflow :aria-busy="!!(saving || made)">
            <Spinner v-if="saving || made" />
            {{ saving || made ? 'Creating…' : 'Create Workflow' }}
          </button>
        </div>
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
