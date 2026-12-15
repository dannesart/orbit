<!--
  A Workflow's identity, above each of its own places, the same in each: it belongs to the Workflow,
  not to the place. What it is (name, description), its draft as saved (a draft revision, never a
  published version), editing its details (for those who may: a pencil, beside Run, opening the
  details by themselves and returning here), its two ways onward (Run, the manual start with it chosen;
  Open Designer, where it's built), and the way between its places: Overview, Test suite, Executions.
  Each place is its own address (navigation, not tabs): the current one says so. The Designer stays its
  own immersive place, entered from here.
-->
<script setup lang="ts">
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { newExecutionPath } from '~/executions/words'
import { designerPath, testSuitePath, workflowDetailsPath, workflowPath, workflowRunsPath } from './library'
import { savedWords } from './overview'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import WorkflowTile from './WorkflowTile.vue'

const props = defineProps<{
  workflow: WorkflowDetail
  workspaceId: string
  current: 'overview' | 'tests' | 'executions'
}>()

const places = computed(() => [
  { key: 'overview', label: 'Overview', to: workflowPath(props.workspaceId, props.workflow.id) },
  { key: 'tests', label: 'Test suite', to: testSuitePath(props.workspaceId, props.workflow.id) },
  { key: 'executions', label: 'Executions', to: workflowRunsPath(props.workspaceId, props.workflow.id) },
] as const)
const madeBy = computed(() => (props.workflow.createdBy.you ? 'you' : props.workflow.createdBy.name ?? 'someone no longer here'))
const tab = 'inline-flex h-9 shrink-0 items-center justify-center rounded-full px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <header data-workflow-place-header>
    <div class="flex flex-wrap items-start gap-x-5 gap-y-5" data-overview-identity>
      <WorkflowTile size="lg" class="hidden sm:grid" />
      <div class="min-w-0 flex-1 basis-72">
        <component :is="current === 'overview' ? 'h1' : 'p'" class="page-title [overflow-wrap:anywhere]" data-overview-name>{{ workflow.draft.name }}</component>
        <p v-if="workflow.draft.description" class="mt-1.5 max-w-2xl text-pretty text-slate-600 [overflow-wrap:anywhere]" data-overview-description>{{ workflow.draft.description }}</p>
        <p class="mt-2 text-sm text-slate-500" data-overview-saved>
          {{ savedWords(workflow.draft.revision, workflow.draft.updatedAt) }} · made by {{ madeBy }}
        </p>
      </div>
      <div class="flex w-full flex-wrap gap-3 sm:w-auto">
        <NuxtLink
          v-if="workflow.mayEdit"
          :to="workflowDetailsPath(workspaceId, workflow.id, current)"
          class="btn-secondary size-12 px-0"
          :aria-label="`Edit the name and description of ${workflow.draft.name}`"
          title="Edit its name and description"
          data-workflow-edit
        >
          <DefinitionsIcon name="pencil" class="size-4" />
        </NuxtLink>
        <NuxtLink :to="newExecutionPath(workspaceId, workflow.id)" class="btn-secondary flex-1 sm:flex-none" data-overview-run>
          <WorkspaceNavIcon name="executions" class="size-4" />
          Run
        </NuxtLink>
        <NuxtLink :to="designerPath(workspaceId, workflow.id)" class="btn-primary flex-1 sm:flex-none" data-overview-designer>
          <WorkspaceNavIcon name="workflows" class="size-4" />
          Open Designer
        </NuxtLink>
      </div>
    </div>
    <nav :aria-label="`${workflow.draft.name}’s places`" class="mt-6 -mx-1 overflow-x-auto px-1 pb-1" data-workflow-places>
      <ul class="inline-flex rounded-full bg-slate-200/60 p-1">
        <li v-for="p in places" :key="p.key">
          <NuxtLink
            :to="p.to"
            :aria-current="current === p.key ? 'page' : undefined"
            :class="[tab, current === p.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
            :data-workflow-place="p.key"
          >
            {{ p.label }}
          </NuxtLink>
        </li>
      </ul>
    </nav>
  </header>
</template>
