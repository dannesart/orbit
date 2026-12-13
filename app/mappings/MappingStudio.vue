<!--
  Mapping Studio: a Transform step's Mapping, over the Designer (which stays exactly as it was,
  unsaved changes included). This loads what the server has for the step, and this workspace's
  Definitions, then opens the workbench (MappingWorkbench). The step must be in the Workflow's saved
  draft: Mapping Studio works with the saved Workflow, so a new step is saved first. Loading and
  failure are said as what they are, always with the way back.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { TransformConfigurationView } from '~~/server/utils/mappings'
import type { Catalogue } from '~/definitions/catalogue'
import { statusOf } from '~/definitions/library'
import StepIcon from '~/workflows/StepIcon.vue'
import MappingWorkbench from './MappingWorkbench.vue'

const props = defineProps<{
  workspaceId: string
  workflowId: string
  stepId: string
  workflowTitle: string
  stepTitle: string
  /** The step what arrives comes from, by its title. */
  from: string | null
  workspaceName: string
  /** Whether the person may make Definitions here (the catalogue's mayCreate: the owner and stewards). */
  mayCreateDefinitions: boolean
  /** Loads the workspace's Definitions again (after one is made here). */
  refreshCatalogue: () => Promise<unknown>
  catalogue: Catalogue | null
  catalogueFailed: boolean
  /** What arrives at the step, when it's known (a brand-new Mapping starts by reading it). */
  incoming: DefinitionRef | null
}>()
const emit = defineEmits<{ close: []; changed: [] }>()

const url = computed(() => `/api/workspaces/${props.workspaceId}/workflows/${props.workflowId}/steps/${props.stepId}/mapping`)
const view = ref<TransformConfigurationView | null>(null)
const problem = ref<'missing' | 'not_configurable' | 'failed' | null>(null)
const loading = ref(true)
async function load() {
  loading.value = true
  problem.value = null
  try {
    view.value = await $fetch<TransformConfigurationView>(url.value as string)
  } catch (error) {
    const reason = (error as { data?: { data?: { reason?: string } } }).data?.data?.reason
    problem.value = reason === 'step_not_found' || statusOf(error) === 404 ? 'missing' : reason === 'not_configurable' ? 'not_configurable' : 'failed'
  } finally {
    loading.value = false
  }
}
onMounted(load)
const heading = useTemplateRef<HTMLElement>('heading')
onMounted(() => heading.value?.focus())
</script>

<template>
  <div class="fixed inset-0 z-40 flex flex-col bg-canvas" role="dialog" aria-modal="true" :aria-label="`Mapping Studio: ${stepTitle}`" data-mapping-studio>
    <MappingWorkbench
      v-if="view && catalogue"
      :view="view"
      :catalogue="catalogue"
      :workflow-title="workflowTitle"
      :step-title="stepTitle"
      :url="url"
      :incoming="incoming"
      :from="from"
      :workspace-id="workspaceId"
      :workspace-name="workspaceName"
      :may-create-definitions="mayCreateDefinitions"
      :refresh-catalogue="refreshCatalogue"
      @close="emit('close')"
      @changed="emit('changed')"
    />
    <template v-else>
      <header class="flex items-center gap-2 border-b border-slate-200/80 bg-white px-3 py-2.5 sm:px-4">
        <button type="button" class="btn-icon btn-compact rounded-full text-accent-600 hover:bg-accent-50 hover:text-accent-700" :aria-label="`Back to ${workflowTitle}`" :title="`Back to ${workflowTitle}`" data-studio-back @click="emit('close')">
          <WorkspaceNavIcon name="back" class="size-5" />
        </button>
        <span class="truncate text-sm text-slate-500">{{ workflowTitle }}</span>
        <span class="text-slate-300" aria-hidden="true">›</span>
        <h1 ref="heading" tabindex="-1" class="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-slate-900 outline-none"><StepIcon name="transform" class="size-4 shrink-0 text-slate-500" /><span class="truncate">{{ stepTitle }}</span></h1>
      </header>
      <main class="grid flex-1 place-items-center px-4">
        <div v-if="(loading || !catalogue) && !problem && !catalogueFailed" class="flex items-center gap-2 text-sm text-slate-500" role="status" data-studio-loading>
          <Spinner />
          Opening the Mapping…
        </div>
        <div v-else class="max-w-md rounded-3xl bg-white px-6 py-5 ring-1 ring-slate-200/70" role="alert" :data-studio-problem="problem ?? 'catalogue'">
          <span class="mb-3 grid size-9 place-items-center rounded-xl bg-slate-100 text-slate-600" aria-hidden="true"><StepIcon name="transform" class="size-4" /></span>
          <template v-if="problem === 'missing'">
            <p class="font-medium text-slate-900">Save the Workflow first</p>
            <p class="mt-1 text-sm text-slate-600">Mapping Studio works with the Workflow as saved, and this step isn’t in it yet. Save the draft, then set up its Mapping.</p>
          </template>
          <template v-else-if="problem === 'not_configurable'">
            <p class="font-medium text-slate-900">This step has no Mapping</p>
            <p class="mt-1 text-sm text-slate-600">Its Feature version isn’t set up with a Mapping.</p>
          </template>
          <template v-else-if="catalogueFailed && !problem">
            <p class="font-medium text-slate-900">This workspace’s Definitions couldn’t be loaded</p>
            <p class="mt-1 text-sm text-slate-600">A Mapping reads and builds Definitions, so it can’t be shown without them. Nothing was changed.</p>
          </template>
          <template v-else>
            <p class="font-medium text-slate-900">We couldn’t open this Mapping</p>
            <p class="mt-1 text-sm text-slate-600">Nothing was changed. This is a problem reaching it.</p>
            <button type="button" class="link mt-3 text-sm" :disabled="loading" @click="load">{{ loading ? 'Trying again…' : 'Try again' }}</button>
          </template>
          <p class="mt-3 text-sm"><button type="button" class="link" @click="emit('close')">‹ Back to {{ workflowTitle }}</button></p>
        </div>
      </main>
    </template>
  </div>
</template>
