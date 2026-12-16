<script setup lang="ts">
// A Workflow's name and description, edited by themselves (#97: when someone is working on something,
// give that thing their full attention). Opened from any of its places by those who may (the header's
// pencil) and returning there after Save or Cancel (?from=: its Overview unless another place is named).
// Nothing else competes here: no journey, summaries, places, Run or Designer; only quiet context and the
// way back. Saved the Designer's way (WorkflowDetailsForm: the same draft editor, its steps untouched),
// with its protections: a stale save is refused and keeps every edit; leaving with unsaved changes asks.
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { catalogueKey } from '~/definitions/library'
import FocusedContext from '~/workflows/FocusedContext.vue'
import { workflowPlaceOf, workflowPlacePath, workflowsKey } from '~/workflows/library'
import { useWorkflowPlace } from '~/workflows/place'
import WorkflowDetailsForm from '~/workflows/WorkflowDetailsForm.vue'
import WorkflowPlaceStates from '~/workflows/WorkflowPlaceStates.vue'

const route = useRoute()
const { ws, id, workflow, pending, notFound, retrying, retry } = useWorkflowPlace((w) => `Details · ${w?.draft.name ?? 'Workflow'}`)
const from = computed(() => workflowPlaceOf(route.query.from))
const back = computed(() => workflowPlacePath(ws.value.id, id.value, from.value))
const backLabel = computed(() => ({ overview: 'Back to its Overview', tests: 'Back to its Test suite', executions: 'Back to its Executions' })[from.value])

function onSaved(saved: WorkflowDetail) {
  workflow.value = saved
  clearNuxtData(workflowsKey(ws.value.id)) // the Library asks again next time
}
// The latest, loaded after a refused save: someone else saved it, perhaps with other steps, other
// Definitions or other Mappings. What its places knew about the earlier composition is asked for again.
function onLatest(latest: WorkflowDetail) {
  onSaved(latest)
  clearNuxtData([catalogueKey(ws.value.id), `workflow-mappings:${id.value}`])
}
// Saved or cancelled: back where it was opened (Cancel with unsaved changes asks first, as leaving does).
const done = () => navigateTo(back.value)
</script>

<template>
  <main class="px-4 pt-6 pb-24 sm:px-6 sm:pt-8 lg:max-w-3xl lg:px-0 lg:pb-12" :aria-busy="pending && !workflow">
    <WorkflowPlaceStates :workflow="workflow" :pending="pending" :not-found="notFound" :retrying="retrying" :workspace="ws" @retry="retry">
      <FocusedContext :back="back" :back-label="backLabel" :trail="[workflow!.draft.name]" title="Workflow details" />
      <p v-if="!workflow!.mayEdit" class="mt-8 text-sm text-slate-600" data-workflow-details-forbidden>
        Only its maker, the workspace’s owner and stewards can change this Workflow’s details.
        <NuxtLink :to="back" class="link">{{ backLabel }}</NuxtLink>
      </p>
      <WorkflowDetailsForm v-else class="mt-6" :workflow="workflow!" :workspace-id="ws.id" @saved="onSaved" @latest="onLatest" @done="done" />
    </WorkflowPlaceStates>
  </main>
</template>
