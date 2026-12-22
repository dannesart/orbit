<script setup lang="ts">
// A Workflow's Executions: its runs, newest first, in its own place beside its Overview and Test suite.
// The same list as the workspace's Executions (ExecutionsList), only this Workflow's: one implementation
// of runs, wherever they're listed. Its toolbar, as the Test suite's: how many runs it lists to the left
// (from the list itself: "Latest 50 Executions" at its limit, never a total), and Run to the right, neutral,
// starting a new one with this Workflow chosen. Run belongs to its Executions, as Run the suite to its Test
// suite. It's there as soon as the Workflow is: with none yet, and while its runs load or if they couldn't be
// loaded. The count only once the list has answered (never "No Executions yet" before then); its line keeps
// its height meanwhile, so nothing moves when it arrives.
import ExecutionsList from '~/executions/ExecutionsList.vue'
import { executionCountWords, newExecutionPath } from '~/executions/words'
import { useWorkflowPlace } from '~/workflows/place'
import WorkflowPlaceHeader from '~/workflows/WorkflowPlaceHeader.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const route = useRoute()
const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => `Executions · ${w?.draft.name ?? 'Workflow'}`)
const back = computed(() => workspaceBack(route.path, ws.value.id))
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <WorkflowPlaceHeader :workflow="workflow!" :workspace-id="ws.id" current="executions" />
      <ExecutionsList class="mt-8" :workspace-id="ws.id" :workflow-id="id" within-workflow>
        <!-- Its place (Executions, in the header) already says what this is: no heading or introduction to repeat it -->
        <template #header="{ state, count }">
          <h2 class="sr-only">Executions</h2>
          <!-- Its toolbar: how many runs it lists to the left (once known), Run to the right, always (the Test suite toolbar's layout) -->
          <div class="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-3" data-executions-toolbar>
            <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <p class="min-h-5 text-sm text-slate-500" data-executions-count><template v-if="(state === 'ready' || state === 'empty') && count !== null">{{ executionCountWords(count) }}</template></p>
            </div>
            <div class="flex flex-wrap gap-3 max-sm:w-full">
              <NuxtLink :to="newExecutionPath(ws.id, workflow!.id)" class="btn-secondary max-sm:flex-1" data-workflow-run>
                <WorkspaceNavIcon name="executions" class="size-4" />
                Run
              </NuxtLink>
            </div>
          </div>
        </template>
      </ExecutionsList>
    </WorkflowPlaceStates>
  </main>
</template>
