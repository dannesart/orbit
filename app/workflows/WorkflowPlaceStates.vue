<!--
  How a Workflow's place stands before it can show anything (useWorkflowPlace): opening it, not here, or
  a problem reaching it, each said as what it is. Once the Workflow is here, the place itself.
-->
<script setup lang="ts">
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { workflowsPath } from './library'

defineProps<{
  workflow: WorkflowDetail | null | undefined
  pending: boolean
  notFound: boolean
  retrying: boolean
  workspace: { id: string; name: string }
}>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="!workflow && pending" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status" data-workflow-loading>
    <Spinner />
    Opening the Workflow…
  </div>

  <section v-else-if="notFound" class="mt-6 max-w-xl card p-8" aria-labelledby="not-found" data-workflow-missing>
    <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This Workflow can’t be found</h1>
    <p class="mt-2 text-slate-500">It isn’t one of {{ workspace.name }}’s Workflows. <NuxtLink :to="workflowsPath(workspace.id)" class="link">See its Workflows</NuxtLink></p>
  </section>

  <div v-else-if="!workflow" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-workflow-failed>
    <p class="font-medium text-slate-900">We couldn’t open this Workflow</p>
    <p class="mt-1 text-sm text-slate-500">Nothing was changed. This is a problem reaching it.</p>
    <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="$emit('retry')">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
  </div>

  <slot v-else />
</template>
