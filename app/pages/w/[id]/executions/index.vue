<script setup lang="ts">
// The workspace's Executions: every run of its Workflows, newest first (ExecutionsList, the one list of
// runs, also a Workflow's own Executions place). Every member may run and look.
//
// With ?workflow=<id> (an address from before a Workflow had its own Executions place), only that
// Workflow's runs, said so, with the way to its place and to every run.
import type { WorkflowDetail } from '~~/server/utils/workflows'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import ExecutionsList from '~/executions/ExecutionsList.vue'
import { executionsPath, newExecutionPath } from '~/executions/words'
import { workflowRunsPath } from '~/workflows/library'

const { workspace: ws } = useCurrentWorkspace()
useHead({ title: () => `Executions · ${ws.value.name} · Orbit` })
const route = useRoute()
/** One Workflow's runs only, when the address says so. */
const only = computed(() => (typeof route.query.workflow === 'string' && route.query.workflow ? route.query.workflow : null))
/** The Workflow whose runs these are, as it's named now (lazily, never blocking the list). */
const { data: onlyWorkflow } = useFetch<WorkflowDetail>(() => `/api/workspaces/${ws.value.id}/workflows/${only.value}`, {
  key: () => `workflow:${ws.value.id}:${only.value}:named`,
  lazy: true,
  immediate: !!only.value,
  watch: [only],
})
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12">
    <ExecutionsList :key="only ?? 'all'" :workspace-id="ws.id" :workflow-id="only">
      <template #header="{ state }">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
          <h1 class="page-title">Executions</h1>
          <NuxtLink v-if="state === 'ready'" :to="newExecutionPath(ws.id, only ?? undefined)" class="btn-primary ml-auto" data-new-execution>
            <DefinitionsIcon name="plus" class="size-4" />
            New execution
          </NuxtLink>
        </div>
        <p v-if="only" class="mt-2 text-sm text-slate-500" data-executions-only>
          Only the runs of
          <NuxtLink :to="workflowRunsPath(ws.id, only)" class="link">{{ onlyWorkflow?.draft.name ?? 'one Workflow' }}</NuxtLink>
          · <NuxtLink :to="executionsPath(ws.id)" class="link" data-executions-show-all>Show every run</NuxtLink>
        </p>
      </template>
    </ExecutionsList>
  </main>
</template>
