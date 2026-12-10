<!--
  Personal settings → Personal assistants: the assistants this person can connect to their own Orbit
  account (in this deployment), always listed, each in a compact row:
    available, not connected   Connect (how to connect it from the assistant) and an information toggle
    connected                  Connected, Disconnect (one confirmation) and an information toggle
    not available yet          a disabled Connect and an information toggle saying so
  A row is Connected only when the server holds a live connection for it: one the assistant completed
  (it redeemed its authorization code), never consent alone, never inferred. Ended connections
  (disconnected, expired) are history, listed apart below the catalogue.

  The section exists only when assistant connections are available in this deployment (the list
  answers 404 otherwise). That's decided by the server before the page is first shown: the list is read
  during server rendering and carried into hydration, so the section never appears and then vanishes.
  Any other failure keeps the section and says the assistants couldn't be loaded, with a retry: it
  never shows "not connected" for something it couldn't read.
-->
<script setup lang="ts">
import { statusOf } from '~/definitions/library'
import {
  type AssistantConnection, type AssistantConnections, type CatalogueRow,
  catalogueRows, connectionAccess, connectionHistory, connectionStatus, endedConnections, sortConnections,
} from '~/utils/assistantConnections'

const { data, error, pending, refresh } = await useFetch<AssistantConnections>('/api/assistant-connections', {
  key: 'assistant-connections',
  transform: (answer) => ({ ...answer, connections: sortConnections(answer.connections) }),
})
const available = computed(() => statusOf(error.value) !== 404) // not available in this deployment: no section at all
const loadError = computed(() => !!error.value && statusOf(error.value) !== 404)
const rows = computed(() => catalogueRows(data.value?.connections ?? []))
const history = computed(() => endedConnections(data.value?.connections ?? []))

const informing = ref<string | null>(null) // the row whose information is open
const instructing = ref<CatalogueRow | null>(null) // Connect: how to connect it
const choosing = ref<AssistantConnection | null>(null) // Disconnect: the one confirmation
const busy = ref(false)
const notice = ref('')
const problem = ref('')

async function load() {
  await refresh()
  if (statusOf(error.value) === 401) return navigateTo('/sign-in')
}
if (statusOf(error.value) === 401) await navigateTo('/sign-in')

function stateOf(row: CatalogueRow) {
  return row.connection ? 'connected' : row.available ? 'not-connected' : 'unavailable'
}
function information(row: CatalogueRow) {
  if (row.connection) return `${connectionHistory(row.connection)}. ${connectionAccess(row.connection)} You can disconnect it at any time.`
  if (!row.available) return `${row.name} can’t be connected to Orbit yet. For now, Claude is the assistant you can connect.`
  return `You connect ${row.name} from ${row.name} itself, as a custom connector; it shows here as Connected once it has finished connecting. ${row.name} can then see that it’s connected to your account. It can’t see or change anything in your workspaces. A connection lasts up to 90 days, and you can disconnect it here at any time.`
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
    data.value = { ...data.value, connections: sortConnections(data.value.connections.map((c) => (c.id === ended.id ? ended : c))) }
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
</script>

<template>
  <section v-if="available" class="animate-rise card mt-6 p-6 sm:p-8" aria-labelledby="assistants" data-assistants>
    <h2 id="assistants" class="text-lg font-semibold tracking-tight text-slate-900">Personal assistants</h2>
    <p class="mt-1 text-sm text-pretty text-slate-500">
      Assistants you can connect to your Orbit account. They can’t see or change anything in your workspaces.
    </p>

    <p v-if="pending && !data" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner /> Loading your assistants…
    </p>
    <div v-else-if="loadError || !data" class="mt-6 rounded-2xl bg-slate-50 p-4 text-sm text-slate-600 ring-1 ring-slate-200/70" role="alert" data-assistants-error>
      Your assistants couldn’t be loaded.
      <button type="button" class="link ml-1" @click="load">Try again</button>
    </div>
    <template v-else>
      <ul class="mt-4 divide-y divide-slate-200/70" data-assistant-catalogue>
        <li v-for="row in rows" :key="row.key" class="py-3" :data-assistant-row="row.key" :data-assistant-state="stateOf(row)">
          <div class="flex items-center gap-3">
            <AssistantLogo :assistant="row.key" :name="row.name" />
            <div class="min-w-0 flex-1">
              <p class="flex flex-wrap items-center gap-x-2">
                <span class="font-medium" :class="row.available || row.connection ? 'text-slate-900' : 'text-slate-500'">{{ row.name }}</span>
                <span v-if="row.connection" class="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800 ring-1 ring-emerald-200" data-assistant-status>Connected</span>
              </p>
              <p class="truncate text-xs text-slate-500">{{ subline(row) }}</p>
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
