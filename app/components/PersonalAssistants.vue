<!--
  Personal settings → Assistants (pages/settings/assistants.vue, whose heading labels it): the
  assistants this person can connect to their own Orbit account (in this deployment), always listed,
  each in a compact row:
    available, not connected   Connect (how to connect it from the assistant) and an information toggle
    connected                  Connected, Disconnect (one confirmation) and an information toggle, and
                               beneath it Workspace access: one switch per workspace the person belongs
                               to, for whether it has access there, with what that workspace allows
                               assistants now as quiet secondary words (never a control); and, under
                               access given earlier for less, a one-time Update access
    not available yet          a disabled Connect and an information toggle saying so (which assistants
                               can be connected is this deployment's configuration: `connectable`)
  A row is Connected only when the server holds a live connection for it: one the assistant completed
  (it redeemed its authorization code), never consent alone, never inferred. Ended connections
  (disconnected, expired) are history, listed apart below the catalogue.

  The section exists only when assistant connections are available in this deployment (the list
  answers 404 otherwise; the page isn't offered then). That's decided by the server before the page is
  first shown: the list is read during server rendering (useAssistantConnections, shared with the
  personal area's frame) and carried into hydration, so nothing appears and then vanishes.
  Any other failure keeps the section and says the assistants couldn't be loaded, with a retry: it
  never shows "not connected" for something it couldn't read.

  Workspace access is where (Personal settings), never what: what assistants may do in a workspace is
  its owner's and stewards' choice (Workspace Settings → Assistants). Turning a workspace on is the
  person's one decision for that assistant there: every ordinary read the workspace allows assistants,
  now and later, and private suggestions (Test cases, and changes to Knowledge documents) where it allows them,
  within their own access (the server makes the access and its suggestion consents together). Turning it off ends
  all of that assistant's access there. Access given earlier for less stays so until the person updates it
  (Update access, with what that adds said first). The server decides every change. Each grant names the
  terms this page shows (WORKSPACE_ACCESS_TERMS): if the server offers other terms by then, it grants nothing
  and says so, and the person refreshes to see them.
-->
<script setup lang="ts">
import { WORKSPACE_ACCESS_TERMS } from '#shared/features/assistantAccess'
import { statusOf } from '~/definitions/library'
import {
  type AssistantConnection, type AssistantConnections, type CatalogueRow, type WorkspaceAccessRow,
  catalogueRows, connectGuide, connectionAccess, connectionHistory, connectionStatus, endedConnections, sortConnections, unavailableWords, updateAccessWords, workspaceAccessRows, workspaceConsentWords,
} from '~/utils/assistantConnections'

const { data, error, pending, refresh } = await useAssistantConnections()
const available = computed(() => statusOf(error.value) !== 404) // not available in this deployment: no section at all
const loadError = computed(() => !!error.value && statusOf(error.value) !== 404)
const rows = computed(() => catalogueRows(data.value?.connections ?? [], data.value?.connectable ?? []))
const history = computed(() => endedConnections(data.value?.connections ?? []))

const informing = ref<string | null>(null) // the row whose information is open
const instructing = ref<CatalogueRow | null>(null) // Connect: how to connect it
const choosing = ref<AssistantConnection | null>(null) // Disconnect: the one confirmation
const busy = ref(false)
const changing = ref<string | null>(null) // the workspace switch whose change is with the server: connection:workspace
const notice = ref('')
const problem = ref('')

async function load() {
  await refresh()
  if (statusOf(error.value) === 401) return navigateTo('/sign-in')
}
if (statusOf(error.value) === 401) await navigateTo('/sign-in')

/** The server's words when it offers other terms than this page shows (a newer Orbit): nothing was granted; refresh. */
function outdatedTerms(e: unknown): string | null {
  const body = (e as { data?: { statusMessage?: string; data?: { reason?: string } } })?.data
  return body?.data?.reason === 'terms_outdated' ? body.statusMessage ?? 'Refresh this page to see what workspace access covers now.' : null
}

function stateOf(row: CatalogueRow) {
  return row.connection ? 'connected' : row.available ? 'not-connected' : 'unavailable'
}
function information(row: CatalogueRow) {
  if (row.connection) return `${connectionHistory(row.connection)}. ${connectionAccess(row.connection)} You can disconnect it at any time.`
  if (!row.available) return unavailableWords(row.name, rows.value)
  return `You connect ${row.name} from ${row.name} itself, as a ${connectGuide(row.key, row.name).kind}; it shows here as Connected once it has finished connecting. Connecting gives it no access to your workspaces: you then choose here the workspaces it may take part in, and it can only use what each of them allows assistants: reading, and private suggestions (Test cases, and changes to Knowledge documents) that only you see and only you can save. It can’t change anything. A connection lasts up to 90 days, and you can disconnect it here at any time.`
}
function subline(row: CatalogueRow) {
  if (row.connection) return `${row.connection.website} · ${connectionHistory(row.connection)}`
  return row.available ? 'Not connected' : 'Not available yet'
}

async function disconnect() {
  const target = choosing.value
  if (!target || busy.value || !data.value) return
  busy.value = true
  problem.value = ''
  try {
    const ended = await $fetch<AssistantConnection>(`/api/assistant-connections/${target.id}/disconnect`, { method: 'POST' })
    data.value = {
      ...data.value,
      connections: sortConnections(data.value.connections.map((c) => (c.id === ended.id ? ended : c))),
      // Its participations ended with it (the server records that): no workspace shows it as taking part.
      access: { ...data.value.access, participations: data.value.access.participations.filter((p) => p.connectionId !== ended.id) },
    }
    notice.value = `${ended.name} is disconnected.`
    choosing.value = null
  } catch (e: unknown) {
    if (statusOf(e) === 401) return navigateTo('/sign-in')
    problem.value = `${target.name} couldn’t be disconnected. Please try again.`
    choosing.value = null
    await load() // show how things are now
  } finally {
    busy.value = false
  }
}

/** Gives the assistant access to a workspace, or ends it: the server's answer is how it now stands. */
async function setWorkspace(connection: AssistantConnection, w: WorkspaceAccessRow) {
  if (changing.value || !data.value) return
  changing.value = `${connection.id}:${w.id}`
  notice.value = ''
  problem.value = ''
  try {
    const url = `/api/assistant-connections/${connection.id}/workspaces/${w.id}`
    const access = await $fetch<AssistantConnections['access']>(url, w.on ? { method: 'DELETE' } : { method: 'PUT', body: { terms: WORKSPACE_ACCESS_TERMS } })
    data.value = { ...data.value, access }
    notice.value = w.on ? `${connection.name} no longer has any access in ${w.name}.` : `${connection.name} now has access to ${w.name}.`
  } catch (e: unknown) {
    if (statusOf(e) === 401) return navigateTo('/sign-in')
    problem.value = outdatedTerms(e) ?? `That didn’t work for ${w.name}. Please try again.`
    await load() // show how things are now
  } finally {
    changing.value = null
  }
}

/** Update access: access given earlier for less comes to include what access given now does (updateAccessWords says what that adds). */
async function updateAccess(connection: AssistantConnection, w: WorkspaceAccessRow) {
  if (changing.value || !data.value) return
  changing.value = `${connection.id}:${w.id}:update`
  notice.value = ''
  problem.value = ''
  try {
    const access = await $fetch<AssistantConnections['access']>(`/api/assistant-connections/${connection.id}/workspaces/${w.id}/suggestions`, { method: 'PUT', body: { terms: WORKSPACE_ACCESS_TERMS } })
    data.value = { ...data.value, access }
    notice.value = `${connection.name}’s access to ${w.name} is updated.`
  } catch (e: unknown) {
    if (statusOf(e) === 401) return navigateTo('/sign-in')
    problem.value = outdatedTerms(e) ?? `That didn’t work for ${w.name}. Please try again.`
    await load() // show how things are now
  } finally {
    changing.value = null
  }
}
</script>

<template>
  <section v-if="available" class="animate-rise card mt-6 p-6 sm:p-8" aria-labelledby="assistants" data-assistants>
    <p v-if="pending && !data" class="flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner /> Loading your assistants…
    </p>
    <div v-else-if="loadError || !data" class="rounded-2xl bg-slate-50 p-4 text-sm text-slate-600 ring-1 ring-slate-200/70" role="alert" data-assistants-error>
      Your assistants couldn’t be loaded.
      <button type="button" class="link ml-1" @click="load">Try again</button>
    </div>
    <template v-else>
      <ul class="-my-3 divide-y divide-slate-200/70" data-assistant-catalogue>
        <li v-for="row in rows" :key="row.key" class="py-3" :data-assistant-row="row.key" :data-assistant-state="stateOf(row)">
          <div class="flex items-center gap-3">
            <AssistantLogo :assistant="row.key" :name="row.name" />
            <div class="min-w-0 flex-1">
              <p class="flex flex-wrap items-center gap-x-2">
                <span class="font-medium" :class="row.available || row.connection ? 'text-slate-900' : 'text-slate-500'">{{ row.name }}</span>
                <span v-if="row.connection" class="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200" data-assistant-status>Connected</span>
              </p>
              <p class="text-xs text-slate-500 [overflow-wrap:anywhere] sm:truncate">{{ subline(row) }}</p>
            </div>
            <button
              type="button"
              class="btn-icon btn-sm"
              :aria-label="`About ${row.name}`"
              :aria-expanded="informing === row.key"
              :aria-controls="`assistant-info-${row.key}`"
              data-assistant-info
              @click="informing = informing === row.key ? null : row.key"
            >
              <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" class="size-4" aria-hidden="true">
                <circle cx="8" cy="8" r="5.75" /><path d="M8 7.25v3.5M8 5.25v.01" />
              </svg>
            </button>
            <button
              v-if="row.connection"
              type="button"
              class="btn-secondary btn-sm min-w-24"
              :aria-label="`Disconnect ${row.name}`"
              data-assistant-disconnect
              @click="notice = ''; problem = ''; choosing = row.connection"
            >Disconnect</button>
            <button
              v-else
              type="button"
              class="btn-secondary btn-sm min-w-24"
              :disabled="!row.available"
              :aria-label="row.available ? `Connect ${row.name}` : `Connect ${row.name} (not available yet)`"
              data-assistant-connect
              @click="instructing = row"
            >Connect</button>
          </div>
          <p
            v-show="informing === row.key"
            :id="`assistant-info-${row.key}`"
            class="mt-2 ml-13 rounded-xl bg-slate-50 px-3 py-2 text-xs text-pretty text-slate-600 ring-1 ring-slate-200/70"
            data-assistant-information
          >{{ information(row) }}</p>
          <!-- Workspace access: where this assistant may take part, one switch per workspace, covering what it allows -->
          <section v-if="row.connection" class="mt-3 ml-13" :aria-labelledby="`workspace-access-${row.key}`" data-workspace-access>
            <h3 :id="`workspace-access-${row.key}`" class="text-sm font-medium text-slate-900">Workspace access</h3>
            <p class="mt-0.5 text-xs text-pretty text-slate-500" data-workspace-consent>{{ workspaceConsentWords(row.name) }}</p>
            <p v-if="!data.access.workspaces.length" class="mt-2 text-xs text-slate-500" data-workspace-access-empty>You don’t belong to any workspace yet.</p>
            <ul v-else class="mt-2 divide-y divide-slate-200/70 rounded-2xl ring-1 ring-slate-200/70">
              <li
                v-for="w in workspaceAccessRows(data.access, row.connection.id)"
                :key="w.id"
                class="px-3 py-2.5"
                :data-workspace-access-row="w.id"
                :data-workspace-access-on="w.on"
              >
                <div class="flex items-center gap-3">
                  <WorkspaceAvatar :name="w.name" class="size-7 shrink-0 rounded-full text-xs" />
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm font-medium text-slate-900">{{ w.name }}</p>
                    <!-- What access here covers: wraps rather than cut, as it's what the person decides on -->
                    <p class="text-xs text-pretty text-slate-500" data-workspace-allows>{{ w.allows }}</p>
                  </div>
                  <ToggleSwitch
                    :checked="w.on"
                    :label="`Give ${row.name} access to ${w.name}`"
                    :disabled="!!changing"
                    :busy="changing === `${row.connection.id}:${w.id}`"
                    data-workspace-access-toggle
                    @toggle="setWorkspace(row.connection, w)"
                  />
                </div>
                <!-- Access given earlier for less than now: updated once, explicitly, with what that adds said first -->
                <div
                  v-if="w.missing"
                  class="mt-2.5 ml-10 flex flex-col items-start gap-2 border-t border-slate-200/70 pt-2.5 sm:flex-row sm:items-center sm:gap-3"
                  :data-workspace-update="w.id"
                >
                  <p class="min-w-0 flex-1 text-xs text-pretty text-slate-600" data-workspace-update-words>{{ updateAccessWords(row.name, w) }}</p>
                  <button
                    type="button"
                    class="btn-secondary btn-sm shrink-0"
                    :disabled="!!changing"
                    :aria-busy="changing === `${row.connection.id}:${w.id}:update`"
                    :aria-label="`Update ${row.name}’s access to ${w.name}`"
                    data-workspace-update-button
                    @click="updateAccess(row.connection, w)"
                  >
                    <Spinner v-if="changing === `${row.connection.id}:${w.id}:update`" />
                    Update access
                  </button>
                </div>
              </li>
            </ul>
          </section>
        </li>
      </ul>
      <p class="mt-1 min-h-5 text-sm" :class="problem ? 'text-red-700' : 'text-slate-500'" role="status" aria-live="polite" data-assistants-notice>{{ problem || notice }}</p>

      <details v-if="history.length" class="group mt-4 border-t border-slate-200/70 pt-4" data-assistants-history>
        <summary class="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" class="size-4 transition group-open:rotate-90" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
          Earlier connections ({{ history.length }})
        </summary>
        <ul class="mt-2 divide-y divide-slate-200/70">
          <li v-for="c in history" :key="c.id" class="py-2.5" :data-assistant-history-item="c.status">
            <p class="flex flex-wrap items-center gap-x-2 text-sm">
              <span class="font-medium text-slate-600">{{ c.name }}</span>
              <span
                class="rounded-full px-2 py-0.5 text-xs font-semibold ring-1"
                :class="c.status === 'expired' ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-slate-100 text-slate-600 ring-slate-200'"
              >{{ connectionStatus(c) }}</span>
            </p>
            <p class="mt-0.5 text-xs text-slate-500 [overflow-wrap:anywhere]">{{ c.website }} · {{ connectionHistory(c) }}</p>
          </li>
        </ul>
      </details>
    </template>

    <ConnectAssistantDialog :assistant="instructing" :mcp-url="data?.mcpUrl ?? ''" @close="instructing = null" />
    <DisconnectAssistantDialog :assistant="choosing" :busy="busy" @confirm="disconnect" @cancel="choosing = null" />
  </section>
</template>
