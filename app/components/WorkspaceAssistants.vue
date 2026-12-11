<!--
  Workspace Settings → Assistants: what assistants may do in this workspace, in two separate cards.

    Workspace policy  What the workspace permits to assistants (Read Definitions). Only the owner
                      changes it; everyone else sees it. Permitting it authorizes nobody; stopping
                      it ends every assistant's access to it here (asked first).
    My assistants     The person's own connected assistants and, for each, whether it may use the
                      capability here: Authorize or Revoke, or why it can't (the workspace doesn't
                      permit it). Connecting and disconnecting stay in Personal settings → Assistants.

  Everything shown comes from the server (server/utils/assistant-authority.ts), which also decides
  every change: nothing here is trusted. Read during server rendering, so the section doesn't appear
  or vanish after load; it isn't there at all while assistant connections are off (404), and then
  Workspace Settings doesn't offer it (pages/w/[id]/settings.vue).
-->
<script setup lang="ts">
import { statusOf } from '~/definitions/library'
import type { CapabilityState, WorkspaceAssistantsView } from '~~/server/utils/assistant-authority'
import { ASSISTANT_CATALOGUE } from '~/utils/assistantConnections'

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

const logoKey = (host: string) => ASSISTANT_CATALOGUE.find((a) => a.host === host)?.key ?? host
const personalAssistants = computed(() => ({ path: '/settings/assistants', query: { back: route.fullPath } }))

async function change(key: string, request: () => Promise<WorkspaceAssistantsView>, done: string) {
  if (busy.value) return
  busy.value = key
  problem.value = ''
  notice.value = ''
  try {
    data.value = await request()
    notice.value = done
  } catch (e: unknown) {
    if (statusOf(e) === 401) return navigateTo('/sign-in')
    problem.value = (e as { data?: { statusMessage?: string } })?.data?.statusMessage || 'That didn’t work. Please try again.'
    await refreshNuxtData(`workspace-assistants:${props.workspaceId}`) // show how things are now
  } finally {
    busy.value = null
  }
}
const setPolicy = (capability: string, label: string, action: string, enabled: boolean) =>
  change(`policy:${capability}`, () => $fetch(`${url.value}/policy/${capability}`, { method: 'PUT', body: { enabled } }),
    enabled ? `Assistants may now be authorized to ${action} here. Each person decides for their own.` : `Assistants can no longer ${action} here. Every authorization to do so has ended.`)
const authorize = (connectionId: string, capability: string, name: string, action: string) =>
  change(`${connectionId}:${capability}`, () => $fetch(`${url.value}/${connectionId}/authorizations/${capability}`, { method: 'POST' }), `${name} may now ${action} here.`)
const revoke = (connectionId: string, capability: string, name: string, action: string) =>
  change(`${connectionId}:${capability}`, () => $fetch(`${url.value}/${connectionId}/authorizations/${capability}`, { method: 'DELETE' }), `${name} can no longer ${action} here. It’s still connected to your account.`)

function confirmDisable() {
  const c = confirming.value
  confirming.value = null
  if (c) setPolicy(c.capability, c.label, c.action, false)
}

const STATE: Record<CapabilityState, { badge: string; tone: string }> = {
  authorized: { badge: 'Authorized', tone: 'bg-emerald-50 text-emerald-800 ring-emerald-200' },
  not_authorized: { badge: 'Not authorized', tone: 'bg-slate-100 text-slate-600 ring-slate-200' },
  policy_disabled: { badge: 'Not allowed here', tone: 'bg-amber-50 text-amber-800 ring-amber-200' },
  not_permitted: { badge: 'Not available to you', tone: 'bg-slate-100 text-slate-600 ring-slate-200' },
}
function explanation(state: CapabilityState, action: string) {
  if (state === 'policy_disabled') {
    return data.value?.canChangePolicy
      ? `This workspace doesn’t allow assistants to ${action}. You can allow it above.`
      : `This workspace doesn’t allow assistants to ${action}. Only its owner can change that.`
  }
  if (state === 'not_permitted') return 'Your own access here doesn’t include this, so your assistant can’t have it.'
  return ''
}
</script>

<template>
  <section v-if="available" aria-label="Assistants" data-workspace-assistants>
    <div v-if="error || !data" class="card p-6 text-sm text-slate-600" role="alert" data-workspace-assistants-error>
      Assistants couldn’t be loaded.
      <button type="button" class="link ml-1" @click="refreshNuxtData(`workspace-assistants:${workspaceId}`)">Try again</button>
    </div>
    <div v-else class="flex flex-col gap-6">
      <!-- 1. The workspace's own policy: what assistants may be authorized to do here -->
      <section class="animate-rise card p-6 sm:p-8" aria-labelledby="ws-assistant-policy">
        <h2 id="ws-assistant-policy" class="text-lg font-semibold tracking-tight text-slate-900">Allowed in this workspace</h2>
        <p class="mt-1 text-sm text-pretty text-slate-500">
          {{ data.canChangePolicy
            ? 'Allowing something authorizes nobody: each person decides for their own assistant, you too.'
            : 'Only the workspace’s owner can change this.' }}
        </p>
        <ul class="mt-4 divide-y divide-slate-200/70 rounded-2xl ring-1 ring-slate-200/70" data-assistant-policy>
          <li v-for="p in data.policy" :key="p.capability" class="flex items-center gap-4 px-4 py-3" :data-policy="p.capability" :data-policy-enabled="p.enabled">
            <div class="min-w-0 flex-1">
              <p class="text-sm font-medium text-slate-900">{{ p.label }}</p>
              <p class="text-xs text-pretty text-slate-500">{{ p.description }}</p>
            </div>
            <button
              v-if="data.canChangePolicy"
              type="button"
              role="switch"
              :aria-checked="p.enabled"
              :aria-label="`Allow assistants to ${p.action}`"
              :disabled="!!busy"
              :aria-busy="busy === `policy:${p.capability}`"
              class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              :class="p.enabled ? 'bg-accent-600' : 'bg-slate-300'"
              data-policy-toggle
              @click="p.enabled ? (confirming = p) : setPolicy(p.capability, p.label, p.action, true)"
            >
              <span class="inline-block size-5 rounded-full bg-white shadow transition" :class="p.enabled ? 'translate-x-5.5' : 'translate-x-0.5'" aria-hidden="true" />
            </button>
            <span
              v-else
              class="shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ring-1"
              :class="p.enabled ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : 'bg-slate-100 text-slate-600 ring-slate-200'"
              data-policy-status
            >{{ p.enabled ? 'Allowed' : 'Not allowed' }}</span>
          </li>
        </ul>
      </section>

      <!-- 2. The person's own assistants: authorized or revoked here, one by one -->
      <section class="animate-rise card p-6 sm:p-8" aria-labelledby="ws-my-assistants">
        <h2 id="ws-my-assistants" class="text-lg font-semibold tracking-tight text-slate-900">Your assistants</h2>
        <p class="mt-1 text-sm text-pretty text-slate-500">
          Authorize yours to work here. Connect or disconnect them in <NuxtLink :to="personalAssistants" class="link">Personal settings</NuxtLink>.
        </p>
        <p v-if="!data.assistants.length" class="mt-4 rounded-2xl bg-slate-50 px-4 py-3 text-sm text-pretty text-slate-600 ring-1 ring-slate-200/70" data-my-assistants-empty>
          You haven’t connected an assistant to your account.
        </p>
        <ul v-else class="mt-4 divide-y divide-slate-200/70 rounded-2xl ring-1 ring-slate-200/70" data-my-assistants>
          <li v-for="a in data.assistants" :key="a.connectionId" class="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3" :data-my-assistant="a.connectionId">
            <div class="flex min-w-0 flex-1 basis-48 items-center gap-3">
              <AssistantLogo :assistant="logoKey(a.website)" :name="a.name" />
              <div class="min-w-0">
                <p class="text-sm font-medium text-slate-900">{{ a.name }}</p>
                <p class="text-xs text-slate-500 [overflow-wrap:anywhere]">{{ a.website }}</p>
              </div>
            </div>
            <template v-for="c in a.capabilities" :key="c.capability">
              <div class="flex flex-wrap items-center gap-3" :data-capability="c.capability" :data-capability-state="c.state">
                <span class="text-sm text-slate-700">{{ c.label }}</span>
                <span class="rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ring-1" :class="STATE[c.state].tone">{{ STATE[c.state].badge }}</span>
                <button
                  v-if="c.state === 'authorized'"
                  type="button"
                  class="btn-secondary btn-sm min-w-24"
                  :disabled="!!busy"
                  :aria-busy="busy === `${a.connectionId}:${c.capability}`"
                  :aria-label="`Revoke ${a.name}’s access: ${c.label}`"
                  data-revoke
                  @click="revoke(a.connectionId, c.capability, a.name, c.action)"
                >Revoke</button>
                <button
                  v-else-if="c.state === 'not_authorized'"
                  type="button"
                  class="btn-primary btn-sm min-w-24"
                  :disabled="!!busy"
                  :aria-busy="busy === `${a.connectionId}:${c.capability}`"
                  :aria-label="`Authorize ${a.name}: ${c.label}`"
                  data-authorize
                  @click="authorize(a.connectionId, c.capability, a.name, c.action)"
                >Authorize</button>
              </div>
              <p v-if="explanation(c.state, c.action)" class="w-full text-xs text-pretty text-slate-500">{{ explanation(c.state, c.action) }}</p>
            </template>
          </li>
        </ul>
      </section>
      <p class="-mt-3 min-h-5 text-sm" :class="problem ? 'text-red-700' : 'text-slate-500'" role="status" aria-live="polite" data-workspace-assistants-notice>{{ problem || notice }}</p>
    </div>

    <dialog ref="dialog" aria-labelledby="policy-off-title" aria-describedby="policy-off-what" class="surface-dialog" data-policy-confirm @cancel.prevent="confirming = null">
      <div class="animate-rise p-6">
        <h2 id="policy-off-title" class="text-lg font-semibold tracking-tight text-balance text-slate-900">Stop allowing {{ confirming?.label }}?</h2>
        <p id="policy-off-what" class="mt-2 text-sm text-pretty text-slate-600">
          No assistant will be able to {{ confirming?.action }} in this workspace any more, starting now. If you allow it again later, each person has to authorize their assistant again.
        </p>
        <div class="mt-6 flex items-center justify-end gap-5">
          <button type="button" class="link px-1 py-2" @click="confirming = null">Cancel</button>
          <button type="button" class="btn-danger" data-policy-confirm-off @click="confirmDisable">Stop allowing</button>
        </div>
      </div>
    </dialog>
  </section>
</template>
