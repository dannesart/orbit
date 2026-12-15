<!--
  A Workflow's identity, above each of its own places, the same in each: it belongs to the Workflow,
  not to the place. What it is (name, description), its draft as saved (a draft revision, never a
  published version), editing its details (for those who may: a pencil, beside Run, opening the
  details by themselves and returning here), its ways onward (Run, the manual start with it chosen;
  Open Designer, where it's built; in its Test suite, New Test case), one of them primary (the one the
  place is for), and the way between its places: Overview, Test suite, Executions.
  Each place is its own address (navigation, not tabs): the current one says so, and that establishes
  what the page below is about, so the page doesn't repeat it. The Workflow's name is the page's heading.
  The Designer stays its own immersive place, entered from here.
-->
<script setup lang="ts">
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { newExecutionPath } from '~/executions/words'
import { designerPath, newTestCasePath, testSuitePath, workflowDetailsPath, workflowPath, workflowRunsPath } from './library'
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
// One primary action per place, the one that place is for; every other is neutral. Each action once:
// the place's own content doesn't repeat it (its Test suite's first Test case, its first run).
const PRIMARY = { overview: 'designer', tests: 'new-test-case', executions: 'run' } as const
const actions = computed(() => {
  const all = [
    { key: 'run', label: 'Run', to: newExecutionPath(props.workspaceId, props.workflow.id), data: 'data-overview-run' },
    { key: 'designer', label: 'Open Designer', to: designerPath(props.workspaceId, props.workflow.id), data: 'data-overview-designer' },
    // Whoever may change the Workflow may write its Test cases (mayEditWorkflowDraft, both).
    ...(props.current === 'tests' && props.workflow.mayEdit
      ? [{ key: 'new-test-case', label: 'New Test case', to: newTestCasePath(props.workspaceId, props.workflow.id), data: 'data-new-test-case' }]
      : []),
  ]
  // The primary last: at the right, where the eye ends.
  return [...all.filter((a) => a.key !== PRIMARY[props.current]), ...all.filter((a) => a.key === PRIMARY[props.current])]
})
const madeBy = computed(() => (props.workflow.createdBy.you ? 'you' : props.workflow.createdBy.name ?? 'someone no longer here'))
const tab = 'inline-flex h-9 shrink-0 items-center justify-center rounded-full px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <!--
    Where there’s room (88rem), three zones on one line, as the Definitions Library lays out its own: the
    Workflow to the left, the way between its places in the centre, its actions to the right. Narrower,
    the actions sit beside it (on phones, below it) and its places follow beneath.
  -->
  <header
    class="grid grid-cols-1 items-center gap-x-6 gap-y-5 sm:grid-cols-[minmax(0,1fr)_auto] min-[88rem]:grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)]"
    data-workflow-place-header
  >
    <div class="flex min-w-0 items-start gap-4" data-overview-identity>
      <WorkflowTile size="lg" class="hidden shrink-0 sm:grid" />
      <div class="min-w-0">
        <h1 class="page-title [overflow-wrap:anywhere]" data-overview-name>{{ workflow.draft.name }}</h1>
        <p v-if="workflow.draft.description" class="mt-1 max-w-2xl text-pretty text-slate-600 [overflow-wrap:anywhere]" data-overview-description>{{ workflow.draft.description }}</p>
        <p class="mt-1.5 text-sm text-slate-500" data-overview-saved>
          {{ savedWords(workflow.draft.revision, workflow.draft.updatedAt) }} · made by {{ madeBy }}
        </p>
      </div>
    </div>
    <nav
      :aria-label="`${workflow.draft.name}’s places`"
      class="-mx-1 min-w-0 overflow-x-auto px-1 pb-1 max-sm:order-last sm:col-span-2 sm:row-start-2 min-[88rem]:col-span-1 min-[88rem]:col-start-2 min-[88rem]:row-start-1 min-[88rem]:pb-0"
      data-workflow-places
    >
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
    <div class="flex w-full flex-wrap gap-3 sm:col-start-2 sm:row-start-1 sm:w-auto sm:justify-self-end min-[88rem]:col-start-3 min-[88rem]:flex-nowrap" data-workflow-actions>
      <NuxtLink
        v-if="workflow.mayEdit"
        :to="workflowDetailsPath(workspaceId, workflow.id, current)"
        class="btn-secondary size-12 shrink-0 px-0"
        :aria-label="`Edit the name and description of ${workflow.draft.name}`"
        title="Edit its name and description"
        data-workflow-edit
      >
        <DefinitionsIcon name="pencil" class="size-4" />
      </NuxtLink>
      <NuxtLink
        v-for="a in actions"
        :key="a.key"
        :to="a.to"
        :class="[a.key === PRIMARY[current] ? 'btn-primary' : 'btn-secondary', 'flex-1 sm:flex-none']"
        v-bind="{ [a.data]: '' }"
      >
        <DefinitionsIcon v-if="a.key === 'new-test-case'" name="plus" class="size-4" />
        <WorkspaceNavIcon v-else :name="a.key === 'run' ? 'executions' : 'workflows'" class="size-4" />
        {{ a.label }}
      </NuxtLink>
    </div>
  </header>
</template>
