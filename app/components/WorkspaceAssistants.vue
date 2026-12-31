<!--
  Workspace Settings → Assistants: what assistants may do in this workspace, the workspace's own
  policy (Read Definitions, Read Features, Read Knowledge, Read Workflows, Suggest Test cases, Suggest Knowledge changes). The owner and
  stewards change it, every capability; members see it. Allowing something lets no assistant in by itself: each
  person decides where their own assistants have access, in Personal settings → Assistants. Stopping refuses it to
  every assistant here from now on (asked first), without ending anyone's access: allowing it again permits it to
  them again.

  Everything shown comes from the server (server/utils/assistant-authority.ts), which also decides
  every change: nothing here is trusted. Read during server rendering, so the section doesn't appear
  or vanish after load; it isn't there at all while assistant connections are off (404), and then
  Workspace Settings doesn't offer it (pages/w/[id]/settings.vue).
-->
<script setup lang="ts">
import { statusOf } from '~/definitions/library'
import type { WorkspaceAssistantsView } from '~~/server/utils/assistant-authority'

const props = defineProps<{ workspaceId: string }>()
const route = useRoute()
const url = computed(() => `/api/workspaces/${props.workspaceId}/assistants`)
const { data, error } = await useFetch<WorkspaceAssistantsView>(url, { key: `workspace-assistants:${props.workspaceId}` })
const available = computed(() => statusOf(error.value) !== 404)

const busy = ref<string | null>(null) // what's being changed
const problem = ref('')
const notice = ref('')
const confirming = ref<WorkspaceAssistantsView['policy'][number] | null>(null)
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
watch(confirming, (c) => (c ? dialog.value?.showModal() : dialog.value?.close()))

/**
 * Knowledge changes are prepared from what's read: without Read Knowledge it can't be
 * allowed. What was allowed before is kept, shown as inactive, and applies again once reading is allowed; it can
 * still be turned off, as ending a permission never takes granting another. The server refuses it meanwhile,
 * whatever this page shows.
 */
type Policy = WorkspaceAssistantsView['policy'][number]
const allowed = (capability: string) => !!data.value?.policy.find((x) => x.capability === capability)?.enabled
const needsReading = (p: Policy) => p.capability === 'suggest_knowledge_changes' && !allowed('read_knowledge')
const inactive = (p: Policy) => p.enabled && needsReading(p)

const personalAssistants = computed(() => ({ path: '/settings/assistants', query: { back: route.fullPath } }))

async function setPolicy(capability: string, action: string, enabled: boolean) {
  if (busy.value) return
  busy.value = `policy:${capability}`
  problem.value = ''
  notice.value = ''
  try {
    data.value = await $fetch<WorkspaceAssistantsView>(`${url.value}/policy/${capability}`, { method: 'PUT', body: { enabled } })
    notice.value = enabled
      ? `Assistants may now ${action} here, wherever their person has given them access.`
      : `Assistants can no longer ${action} here.`
  } catch (e: unknown) {
    if (statusOf(e) === 401) return navigateTo('/sign-in')
    problem.value = (e as { data?: { statusMessage?: string } })?.data?.statusMessage || 'That didn’t work. Please try again.'
    await refreshNuxtData(`workspace-assistants:${props.workspaceId}`) // show how things are now
  } finally {
    busy.value = null
  }
}

function confirmDisable() {
  const c = confirming.value
  confirming.value = null
  if (c) setPolicy(c.capability, c.action, false)
}
</script>

<template>
  <section v-if="available" aria-label="Assistants" data-workspace-assistants>
    <div v-if="error || !data" class="card p-6 text-sm text-slate-600" role="alert" data-workspace-assistants-error>
      Assistants couldn’t be loaded.
      <button type="button" class="link ml-1" @click="refreshNuxtData(`workspace-assistants:${workspaceId}`)">Try again</button>
    </div>
    <div v-else class="flex flex-col gap-6">
      <!-- The workspace's own policy: what assistants may do here -->
      <section class="animate-rise card p-6 sm:p-8" aria-labelledby="ws-assistant-policy">
        <h2 id="ws-assistant-policy" class="text-lg font-semibold tracking-tight text-slate-900">Allowed in this workspace</h2>
        <p class="mt-1 text-sm text-pretty text-slate-500">
          {{ data.canChangePolicy
            ? 'Choose what assistants may do in this workspace.'
            : 'What assistants may do in this workspace. Only the workspace’s owner and stewards can change this.' }}
          Manage your own assistants in <NuxtLink :to="personalAssistants" class="link" data-personal-assistants-link>Personal settings</NuxtLink>.
        </p>
        <ul class="mt-4 divide-y divide-slate-200/70 rounded-2xl ring-1 ring-slate-200/70" data-assistant-policy>
          <li v-for="p in data.policy" :key="p.capability" class="flex items-center gap-4 px-4 py-3" :data-policy="p.capability" :data-policy-enabled="p.enabled">
            <div class="min-w-0 flex-1">
              <p class="flex flex-wrap items-center gap-x-2 text-sm font-medium text-slate-900">
                {{ p.label }}
                <span v-if="inactive(p) && data.canChangePolicy" class="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 ring-1 ring-slate-200" data-policy-inactive>Inactive</span>
              </p>
              <p class="text-xs text-pretty text-slate-500">{{ p.description }}</p>
              <p v-if="needsReading(p)" :id="`policy-needs-${p.capability}`" class="mt-1 text-xs text-pretty text-slate-600" data-policy-needs>
                {{ p.enabled ? 'Needs Read Knowledge. It applies again when Read Knowledge is allowed, unless you turn it off.' : 'Needs Read Knowledge.' }}
              </p>
            </div>
            <ToggleSwitch
              v-if="data.canChangePolicy"
              :checked="p.enabled"
              :label="`Allow assistants to ${p.action}`"
              :disabled="!!busy || (needsReading(p) && !p.enabled)"
              :inactive="inactive(p)"
              :aria-describedby="needsReading(p) ? `policy-needs-${p.capability}` : undefined"
              :busy="busy === `policy:${p.capability}`"
              data-policy-toggle
              @toggle="p.enabled ? (confirming = p) : setPolicy(p.capability, p.action, true)"
            />
            <span
              v-else
              class="shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ring-1"
              :class="p.enabled && !inactive(p) ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'"
              data-policy-status
            >{{ inactive(p) ? 'Inactive' : p.enabled ? 'Allowed' : 'Not allowed' }}</span>
          </li>
        </ul>
      </section>
      <p class="-mt-3 min-h-5 text-sm" :class="problem ? 'text-red-700' : 'text-slate-500'" role="status" aria-live="polite" data-workspace-assistants-notice>{{ problem || notice }}</p>
    </div>

    <dialog ref="dialog" aria-labelledby="policy-off-title" aria-describedby="policy-off-what" class="surface-dialog" data-policy-confirm @cancel.prevent="confirming = null">
      <div class="animate-rise p-6">
        <h2 id="policy-off-title" class="text-lg font-semibold tracking-tight text-balance text-slate-900">Stop allowing {{ confirming?.label }}?</h2>
        <p id="policy-off-what" class="mt-2 text-sm text-pretty text-slate-600">
          <template v-if="confirming && inactive(confirming)">It’s inactive now, as Read Knowledge isn’t allowed. Once you stop allowing it, it stays off when Read Knowledge is allowed again, until someone allows it here.</template>
          <template v-else>No assistant will be able to {{ confirming?.action }} in this workspace any more, starting now. People’s choice to give their assistants access here stays: if it’s allowed again later, their assistants can {{ confirming?.action }} again.</template>
          <template v-if="confirming?.capability === 'read_knowledge' && allowed('suggest_knowledge_changes')">Suggest Knowledge changes needs this, so it will be inactive meanwhile.</template>
        </p>
        <div class="mt-6 flex items-center justify-end gap-5">
          <button type="button" class="link px-1 py-2" @click="confirming = null">Cancel</button>
          <button type="button" class="btn-danger" data-policy-confirm-off @click="confirmDisable">Stop allowing</button>
        </div>
      </div>
    </dialog>
  </section>
</template>
