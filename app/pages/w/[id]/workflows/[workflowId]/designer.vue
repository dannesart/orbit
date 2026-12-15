<script setup lang="ts">
// A Workflow's Designer page: immersive (the whole screen, without the workspace's header and
// navigation; pages/w/[id].vue still decides first that you belong here). It loads the Workflow
// and its draft; the Designer itself is WorkflowDesigner. A Workflow that isn't in this workspace
// is simply not found; loading and failure are said as what they are, always with the way back.
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { statusOf } from '~/definitions/library'
import { workflowsPath } from '~/workflows/library'
import WorkflowDesigner from '~/workflows/WorkflowDesigner.vue'

definePageMeta({ immersive: true })

const { workspace: ws } = useCurrentWorkspace()
const route = useRoute()
const account = useAccount()
const id = computed(() => String(route.params.workflowId))
const { data: workflow, pending, error, refresh } = useFetch<WorkflowDetail>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}`, {
  key: () => `workflow:${ws.value.id}:${id.value}`,
  lazy: true,
  // Always the draft as saved now: never one remembered from an earlier visit.
  getCachedData: () => undefined,
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
const notFound = computed(() => statusOf(error.value) === 404)
useHead({ title: () => `${workflow.value?.draft.name ?? 'Workflow'} · ${ws.value.name} · Orbit` })
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}
</script>

<template>
  <WorkflowDesigner v-if="workflow" :key="workflow.id" :workflow="workflow" :workspace="{ id: ws.id, name: ws.name }" />
  <main v-else class="relative grid h-dvh place-items-center bg-slate-50 px-4" :aria-busy="pending">
    <div v-if="pending && !error" class="flex items-center gap-2 text-sm text-slate-500" role="status" data-workflow-loading>
      <Spinner />
      Opening the Workflow…
    </div>
    <div v-else class="max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" :data-workflow-missing="notFound || undefined" :data-workflow-failed="!notFound || undefined">
      <template v-if="notFound">
        <p class="font-medium text-slate-900">This Workflow can’t be found</p>
        <p class="mt-1 text-sm text-slate-500">It isn’t one of {{ ws.name }}’s Workflows.</p>
      </template>
      <template v-else>
        <p class="font-medium text-slate-900">We couldn’t open this Workflow</p>
        <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching it.</p>
        <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
      </template>
      <p class="mt-3 text-sm"><NuxtLink :to="workflowsPath(ws.id)" class="link">‹ Workflows</NuxtLink></p>
    </div>
  </main>
</template>
