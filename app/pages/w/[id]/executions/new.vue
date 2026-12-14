<script setup lang="ts">
// Starting a run: choose one of the workspace's Workflows, then Run. What runs is the Workflow as
// saved, from its Example data, each Transform step with the Mapping version it has applied: said
// here once, plainly. The run happens on the server; once it's recorded, its page opens, with what the
// Console showed (for this person, now: it isn't kept). When a Workflow has nothing to run, the
// server says why, here, with the way to the Designer. `?workflow=` chooses one to start with.
import type { ExecutionView } from '~~/server/utils/executions'
import type { WorkflowLibrary } from '~~/server/utils/workflows'
import { statusOf } from '~/definitions/library'
import { type KeptShown, type ShownStep, shownKey } from '~/executions/shown'
import { UNCONFIRMED_RUN, executionPath, executionsKey, executionsPath } from '~/executions/words'
import { workflowPath, workflowsKey } from '~/workflows/library'
import WorkflowTile from '~/workflows/WorkflowTile.vue'

const { workspace: ws } = useCurrentWorkspace()
const back = computed(() => workspaceBack(useRoute().path, ws.value.id))
useHead({ title: () => `New execution · ${ws.value.name} · Orbit` })
const account = useAccount()
const route = useRoute()

const { data, pending, error, refresh } = useFetch<WorkflowLibrary>(() => `/api/workspaces/${ws.value.id}/workflows`, { key: workflowsKey(ws.value.id), lazy: true })
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
const workflows = computed(() => data.value?.workflows ?? [])
const chosen = ref<string | null>(typeof route.query.workflow === 'string' ? route.query.workflow : null)
watch(workflows, (list) => {
  if (!chosen.value && list.length === 1) chosen.value = list[0]!.id
  if (chosen.value && list.length && !list.some((w) => w.id === chosen.value)) chosen.value = null
}, { immediate: true })
const choice = computed(() => workflows.value.find((w) => w.id === chosen.value) ?? null)

// Running: once, with its answer said as it is.
const running = ref(false)
const problem = ref<{ words: string; workflowId: string; unconfirmed: boolean } | null>(null)
watch(chosen, () => { problem.value = null })
async function run() {
  if (!choice.value || running.value) return
  running.value = true
  problem.value = null
  try {
    const answer = await $fetch<{ execution: ExecutionView; shown: ShownStep[] }>(`/api/workspaces/${ws.value.id}/executions`, { method: 'POST', body: { workflowId: choice.value.id } })
    // What the Console showed: for this account, in this tab, until it reloads or the account changes.
    if (account.value) useState<KeptShown | null>(shownKey(answer.execution.id), () => ({ account: account.value!.email, shown: answer.shown }))
    clearNuxtData(executionsKey(ws.value.id))
    await navigateTo(executionPath(ws.value.id, answer.execution.id))
  } catch (e) {
    const status = statusOf(e)
    const words = (e as { data?: { statusMessage?: string } }).data?.statusMessage
    // Only a refusal (422), a Workflow not found here (404) or not being signed in (401) says nothing
    // ran. Anything else (no answer, a server error): it may have run, and been recorded.
    const unconfirmed = !(status === 422 && words) && status !== 401 && status !== 404
    problem.value = {
      workflowId: choice.value.id,
      unconfirmed,
      words: unconfirmed ? UNCONFIRMED_RUN : status === 422 ? words! : status === 404 ? 'This Workflow can’t be found here, so nothing ran.' : 'You’ve been signed out. Sign in again, then run it.',
    }
    if (unconfirmed) clearNuxtData(executionsKey(ws.value.id)) // Executions shows what really happened
    if (status === 401) account.value = null
  } finally {
    running.value = false
  }
}
const updated = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso))
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />
    <div class="mx-auto max-w-2xl">
      <h1 class="page-title">New execution</h1>
      <p class="mt-1.5 text-sm text-pretty text-slate-500">Choose a Workflow. It runs as it’s saved: from its Example data, each Transform with the Mapping it has applied.</p>

      <div v-if="!data && pending" class="mt-8 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner />Loading Workflows…</div>
      <div v-else-if="!data" class="mt-8 rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert">
        <p class="font-medium text-slate-900">We couldn’t load this workspace’s Workflows</p>
        <button type="button" class="link mt-2 text-sm" @click="refresh()">Try again</button>
      </div>
      <p v-else-if="!workflows.length" class="mt-8 text-sm text-slate-600" data-no-workflows>
        There are no Workflows in {{ ws.name }} yet. <NuxtLink :to="`/w/${ws.id}/workflows/new`" class="link">Make one</NuxtLink>, then run it here.
      </p>

      <template v-else>
        <fieldset class="mt-6">
          <legend class="sr-only">Workflow</legend>
          <div class="flex flex-col gap-2">
            <label
              v-for="w in workflows"
              :key="w.id"
              class="flex cursor-pointer items-center gap-3 rounded-2xl bg-white px-4 py-3 ring-1 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500"
              :class="chosen === w.id ? 'ring-2 ring-accent-400' : 'ring-slate-200/80 hover:ring-slate-300'"
              :data-choose-workflow="w.name"
            >
              <input v-model="chosen" type="radio" class="sr-only" name="workflow" :value="w.id">
              <WorkflowTile size="sm" />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-medium text-slate-900">{{ w.name }}</span>
                <span class="block truncate text-xs text-slate-500">{{ w.steps === 1 ? '1 step' : `${w.steps} steps` }} · saved {{ updated(w.updatedAt) }}</span>
              </span>
            </label>
          </div>
        </fieldset>

        <div v-if="problem" class="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert" data-run-problem>
          {{ problem.words }}
          <NuxtLink v-if="problem.unconfirmed" :to="executionsPath(ws.id)" class="link ml-1" data-check-executions>See Executions</NuxtLink>
          <NuxtLink v-else :to="workflowPath(ws.id, problem.workflowId)" class="link ml-1">Open it in the Designer</NuxtLink>
        </div>

        <div class="mt-6 flex items-center justify-end gap-3">
          <NuxtLink :to="executionsPath(ws.id)" class="link text-sm">Cancel</NuxtLink>
          <button type="button" class="btn-primary" :disabled="!choice || running" :aria-busy="running" data-run @click="run">
            <Spinner v-if="running" />
            <WorkspaceNavIcon v-else name="executions" class="size-4" />
            {{ running ? 'Running…' : choice ? `Run ${choice.name}` : 'Choose a Workflow' }}
          </button>
        </div>
      </template>
    </div>
  </main>
</template>
