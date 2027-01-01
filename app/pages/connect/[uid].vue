<!--
  Connecting an assistant to the person's Orbit account: Orbit's own consent, behind Orbit's own
  sign-in (the auth middleware sends someone signed out to sign in first, and back here). The assistant
  is named by Orbit, from the verified web address it connects from, never by a name it gives itself.
  What it may do is said plainly: connecting grants no workspace access; the person then chooses the
  workspaces it may take part in (Personal settings), and there it may use only what each allows
  assistants (reading, and private suggestions only the person can save); it changes nothing. What that can be at
  most is shown by place, apart from what connecting itself gives, so neither is taken for the other.

  States: loading; ready (Connect / Cancel); unavailable (not an assistant Orbit connects with); expired (start
  again from the assistant); answering (on to the assistant). Each request is answered once.
  The server side is /connect/<uid>/{details,approve,deny} (server/assistant/consent.ts).
-->
<script setup lang="ts">
import type { ConsentDetails } from '~~/server/assistant/consent'
import { ALL_CAPABILITIES } from '~/utils/assistantPermissions'

useHead({ title: 'Connect an assistant · Orbit' })

const route = useRoute()
const account = useAccount()
const uid = computed(() => String(route.params.uid ?? ''))
const details = ref<ConsentDetails | null>(null)
const loadError = ref(false)
const answering = ref<'approve' | 'deny' | null>(null)
const problem = ref('')
const everything = ALL_CAPABILITIES.map((capability) => ({ capability }))

async function load() {
  loadError.value = false
  try {
    details.value = await $fetch<ConsentDetails>(`/connect/${encodeURIComponent(uid.value)}/details`)
  } catch (e: any) {
    const status = e?.statusCode ?? e?.response?.status
    if (status === 401) return navigateTo(signInPath(route.fullPath))
    loadError.value = true
  }
}
onMounted(load)

async function answer(choice: 'approve' | 'deny') {
  const current = details.value
  if (current?.state !== 'ready' || answering.value) return
  answering.value = choice
  problem.value = ''
  try {
    const { redirectTo } = await $fetch<{ redirectTo: string }>(`/connect/${encodeURIComponent(uid.value)}/${choice}`, { method: 'POST', body: { token: current.token } })
    window.location.assign(redirectTo) // on to the assistant; the button keeps saying so until then
  } catch (e: any) {
    answering.value = null
    const status = e?.statusCode ?? e?.response?.status
    if (status === 401) return navigateTo(signInPath(route.fullPath))
    if (status === 410) details.value = { state: 'expired' }
    else if (status === 409) problem.value = 'This request has already been answered. Go back to your assistant.'
    else problem.value = 'That didn’t work. Please try again.'
  }
}
</script>

<template>
  <OrbitStage>
    <div v-if="!details && !loadError" class="flex items-center justify-center gap-2 py-10 text-sm text-slate-500" role="status">
      <Spinner /> Loading…
    </div>

    <div v-else-if="loadError" class="text-center" role="alert" data-connect-error>
      <h1 class="text-2xl font-semibold tracking-tight text-slate-900">Something went wrong</h1>
      <p class="mx-auto mt-2 max-w-xs text-balance text-slate-500">This request couldn’t be loaded.</p>
      <button type="button" class="btn-primary btn-block mt-8" @click="load">Try again</button>
    </div>

    <div v-else-if="details?.state === 'expired'" class="text-center" data-connect-expired>
      <h1 class="text-2xl font-semibold tracking-tight text-slate-900">This request has expired</h1>
      <p class="mx-auto mt-2 max-w-xs text-balance text-slate-500">Go back to your assistant and connect it again.</p>
      <NuxtLink to="/" class="btn-secondary btn-block mt-8">Go to Orbit</NuxtLink>
    </div>

    <div v-else-if="details?.state === 'unavailable'" class="text-center" data-connect-unavailable>
      <h1 class="text-2xl font-semibold tracking-tight text-slate-900">Can’t connect this assistant</h1>
      <p class="mx-auto mt-2 max-w-xs text-balance text-slate-500">Orbit doesn’t connect with this assistant.</p>
      <NuxtLink to="/" class="btn-secondary btn-block mt-8">Go to Orbit</NuxtLink>
    </div>

    <div v-else-if="details?.state === 'ready'" data-connect-ready>
      <div class="flex justify-center" aria-hidden="true">
        <span class="grid size-14 place-items-center rounded-2xl bg-accent-50 text-xl font-semibold text-accent-700 ring-1 ring-accent-100">{{ details.assistant.name.charAt(0).toUpperCase() }}</span>
      </div>
      <h1 class="mt-5 text-center text-2xl font-semibold tracking-tight text-balance text-slate-900">Connect {{ details.assistant.name }} to Orbit?</h1>
      <p class="mx-auto mt-2 max-w-xs text-center text-balance text-slate-500">
        {{ details.assistant.name }} from <span class="font-medium text-slate-700" data-connect-website>{{ details.assistant.website }}</span>
        wants to connect to your Orbit account<template v-if="account?.name">, {{ account.name }}</template>.
      </p>

      <ul class="mt-8 space-y-3 rounded-2xl bg-slate-50 p-4 text-sm text-slate-700 ring-1 ring-slate-200/70" data-connect-access>
        <li class="flex gap-3">
          <span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-emerald-100 text-emerald-700" aria-hidden="true">✓</span>
          <span>It can see that it’s connected to your account.</span>
        </li>
        <li class="flex gap-3">
          <span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-slate-200 text-slate-600" aria-hidden="true">✕</span>
          <span>Connecting gives it no access to your workspaces.</span>
        </li>
        <li class="flex gap-3">
          <span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-slate-200 text-slate-600" aria-hidden="true">✕</span>
          <span>It can’t change anything in your workspaces.</span>
        </li>
        <li class="flex gap-3">
          <span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-slate-200 text-slate-600" aria-hidden="true">↺</span>
          <span>You can disconnect it at any time in Personal settings.</span>
        </li>
      </ul>

      <!-- What it may come to do, once given access: never part of what's agreed to here -->
      <section class="mt-6 px-4 text-sm text-slate-600" aria-labelledby="connect-later" data-connect-later>
        <h2 id="connect-later" class="font-semibold text-slate-900">Later, in workspaces you choose</h2>
        <p class="mt-1 text-pretty">You give it access in Personal settings. There it can only use what each workspace allows assistants, within your own permissions. At most:</p>
        <PermissionSummary :permissions="everything" class="mt-3 flex-col" />
        <p class="mt-3 text-pretty" data-connect-suggestions>Suggestions are private: only you see them, and only you can save them.</p>
      </section>

      <button type="button" class="btn-primary btn-block mt-8" :disabled="!!answering" :aria-busy="answering === 'approve'" data-connect-approve @click="answer('approve')">
        <Spinner v-if="answering === 'approve'" />
        {{ answering === 'approve' ? `Connecting ${details.assistant.name}…` : `Connect ${details.assistant.name}` }}
      </button>
      <button type="button" class="link mx-auto mt-4 block px-1 py-2" :disabled="!!answering" data-connect-deny @click="answer('deny')">
        {{ answering === 'deny' ? 'Cancelling…' : 'Cancel' }}
      </button>
      <p class="mt-3 min-h-5 text-center text-sm text-red-700" role="status" aria-live="polite" data-connect-problem>{{ problem }}</p>
      <p v-if="details.returnsTo" class="text-center text-xs text-slate-400">Either way, you’ll go back to {{ details.returnsTo }}.</p>
    </div>
  </OrbitStage>
</template>
