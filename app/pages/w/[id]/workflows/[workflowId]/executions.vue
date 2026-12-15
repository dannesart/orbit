<script setup lang="ts">
// A Workflow's Executions: its runs, newest first, in its own place beside its Overview and Test suite.
// The same list as the workspace's Executions (ExecutionsList), only this Workflow's: one implementation
// of runs, wherever they're listed. Run, from the header, starts a new one with it chosen.
import ExecutionsList from '~/executions/ExecutionsList.vue'
import { useWorkflowPlace } from '~/workflows/place'
import WorkflowPlaceHeader from '~/workflows/WorkflowPlaceHeader.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const route = useRoute()
const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => `Executions · ${w?.draft.name ?? 'Workflow'}`)
const back = computed(() => workspaceBack(route.path, ws.value.id))
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-7xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <WorkflowPlaceHeader :workflow="workflow!" :workspace-id="ws.id" current="executions" />
      <ExecutionsList class="mt-8" :workspace-id="ws.id" :workflow-id="id" within-workflow>
        <template #header>
          <h1 class="text-base font-semibold text-slate-900">Executions</h1>
          <p class="mt-1 text-sm text-slate-500">Every run of this Workflow, newest first: what happened, and which draft revision ran.</p>
        </template>
      </ExecutionsList>
    </WorkflowPlaceStates>
  </main>
</template>
