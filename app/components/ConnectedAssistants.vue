<!--
  Personal settings → Connected assistants: the assistants the person has connected to their own
  account (in this deployment), what each can do, and Disconnect with one confirmation. Shown only
  when assistant connections are available (the list answers 404 otherwise, and the section isn't
  rendered at all). States: couldn't load (with a retry), empty, connected, disconnected.

  Whether the section exists is decided once, by the server, before the page is first shown: the list
  is read during server rendering and carried into hydration, so the section never appears and then
  vanishes (nor the reverse). Only "not available" (404) removes it; any other failure keeps the
  section and says the list couldn't be loaded.
-->
<script setup lang="ts">
import { statusOf } from '~/definitions/library'
import { type AssistantConnection, connectionAccess, connectionHistory, connectionStatus, sortConnections } from '~/utils/assistantConnections'

const { data: connections, error, pending, refresh } = await useFetch<AssistantConnection[]>('/api/assistant-connections', {
  key: 'assistant-connections',
  transform: sortConnections,
})
const available = computed(() => statusOf(error.value) !== 404) // not available in this deployment: no section at all
const loadError = computed(() => !!error.value && statusOf(error.value) !== 404)
const choosing = ref<AssistantConnection | null>(null)
const busy = ref(false)
const notice = ref('')
const problem = ref('')

async function load() {
  await refresh()
  if (statusOf(error.value) === 401) return navigateTo('/sign-in')
}
if (statusOf(error.value) === 401) await navigateTo('/sign-in')

async function disconnect() {
  const target = choosing.value
  if (!target || busy.value) return
  busy.value = true
  problem.value = ''
  try {
    const ended = await $fetch<AssistantConnection>(`/api/assistant-connections/${target.id}/disconnect`, { method: 'POST' })
    connections.value = sortConnections((connections.value ?? []).map((c) => (c.id === ended.id ? ended : c)))
    notice.value = `${ended.name} is disconnected.`
    choosing.value = null
  } catch (e: any) {
    const status = e?.statusCode ?? e?.response?.status
    if (status === 401) return navigateTo('/sign-in')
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
    <h2 id="assistants" class="text-lg font-semibold tracking-tight text-slate-900">Connected assistants</h2>
    <p class="mt-1 text-sm text-pretty text-slate-500">
      Assistants you’ve connected to your Orbit account. They can’t see or change anything in your workspaces.
    </p>

    <p v-if="pending && !connections" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner /> Loading your assistants…
    </p>
    <div v-else-if="loadError" class="mt-6 rounded-2xl bg-slate-50 p-4 text-sm text-slate-600 ring-1 ring-slate-200/70" role="alert" data-assistants-error>
      Your assistants couldn’t be loaded.
      <button type="button" class="link ml-1" @click="load">Try again</button>
    </div>
    <p v-else-if="!connections?.length" class="mt-6 rounded-2xl bg-slate-50 px-4 py-5 text-sm text-pretty text-slate-600 ring-1 ring-slate-200/70" data-assistants-empty>
      No assistants are connected. When you connect one, such as Claude, it appears here.
    </p>
    <ul v-else class="mt-4 divide-y divide-slate-200/70" data-assistants-list>
      <li v-for="c in connections" :key="c.id" class="flex items-start gap-4 py-4" :data-assistant="c.status">
        <span
          class="grid size-11 shrink-0 place-items-center rounded-2xl text-base font-semibold"
          :class="c.status === 'connected' ? 'bg-accent-50 text-accent-700 ring-1 ring-accent-100' : 'bg-slate-100 text-slate-400'"
          aria-hidden="true"
        >{{ c.name.charAt(0).toUpperCase() }}</span>
        <div class="min-w-0 flex-1">
          <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span class="font-medium" :class="c.status === 'connected' ? 'text-slate-900' : 'text-slate-600'">{{ c.name }}</span>
            <span
              class="rounded-full px-2 py-0.5 text-xs font-semibold ring-1"
              :class="c.status === 'connected' ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : c.status === 'expired' ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-slate-100 text-slate-600 ring-slate-200'"
              data-assistant-status
            >{{ connectionStatus(c) }}</span>
          </p>
          <p class="mt-0.5 text-sm text-slate-500 [overflow-wrap:anywhere]">{{ c.website }} · {{ connectionHistory(c) }}</p>
          <p class="mt-2 text-sm text-pretty text-slate-600" data-assistant-access>{{ connectionAccess(c) }}</p>
        </div>
        <button
          v-if="c.status === 'connected'"
          type="button"
          class="btn-secondary btn-sm shrink-0"
          :aria-label="`Disconnect ${c.name}`"
          data-assistant-disconnect
          @click="notice = ''; problem = ''; choosing = c"
        >Disconnect</button>
      </li>
    </ul>
    <p class="mt-3 min-h-5 text-sm" :class="problem ? 'text-red-700' : 'text-slate-500'" role="status" aria-live="polite" data-assistants-notice>{{ problem || notice }}</p>

    <DisconnectAssistantDialog :assistant="choosing" :busy="busy" @confirm="disconnect" @cancel="choosing = null" />
  </section>
</template>
