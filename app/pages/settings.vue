<!--
  Personal settings: the signed-in account's own place, independent of any workspace. People belong to
  workspaces, but workspaces don't own people, so this page needs no membership, shows no workspace
  navigation, and works the same for someone with one workspace, many, or none.

  Profile: the account's avatar and name (changed through the existing PUT /api/me, the same
  validation and authority as the first-time question) and the email they sign in with, read-only.
  Save is offered only for a real, valid change; a refused or failed save keeps what was typed.
  Unsaved changes are protected like any unsaved work (definitions/leaving.ts): leaving, reloading,
  closing the tab and signing out ask first.

  Personal assistants (PersonalAssistants.vue): the assistants this account can connect, and has, when
  assistant connections are available in this deployment; nothing at all otherwise.

  The way back is where Personal settings was opened from (`back`, validated by safeDestination),
  named after its workspace when it's one of theirs; otherwise Orbit's arrival (`/`).
-->
<script setup lang="ts">
import type { WorkspaceView } from '~~/server/utils/workspaces'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'

useHead({ title: 'Personal settings · Orbit' })

const route = useRoute()
const account = useAccount()

const back = computed(() => safeDestination(route.query.back) ?? '/')
// Only to name the way back: the list is the server's, so a remembered id never names anything else.
const { data: workspaces } = useFetch<WorkspaceView[]>('/api/workspaces', { lazy: true, server: false })
const backLabel = computed(() => {
  const id = back.value.match(/^\/w\/([^/?#]+)/)?.[1]
  const workspace = id ? workspaces.value?.find((w) => w.id === id) : undefined
  return workspace ? workspace.name : 'Back'
})

const NAME_MAX = 80 // as the server's parseName
const saved = computed(() => account.value?.name ?? '')
const name = ref(saved.value)
const saving = ref(false)
const error = ref('')
const status = ref('')

// Compared tidied, as the server stores it, so stray spaces aren't a change.
const tidy = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ')
const dirty = computed(() => tidy(name.value) !== saved.value)
const problem = computed(() => {
  const value = tidy(name.value)
  if (!value) return 'Tell us what to call you.'
  if ([...value].length > NAME_MAX) return `Keep it under ${NAME_MAX} characters.`
  if (/\p{Cc}/u.test(value)) return 'That name has characters we can’t use.'
  return ''
})
const canSave = computed(() => dirty.value && !problem.value && !saving.value)

async function save() {
  if (!canSave.value) return
  error.value = ''
  status.value = ''
  saving.value = true
  try {
    account.value = await $fetch<SignedInAccount>('/api/me', { method: 'PUT', body: { name: name.value } })
    name.value = account.value.name ?? ''
    status.value = 'Saved.'
  } catch (e: any) {
    if (e?.statusCode === 401 || e?.response?.status === 401) {
      account.value = null
      return navigateTo('/sign-in')
    }
    // The draft stays exactly as typed.
    error.value = e?.data?.statusMessage || 'That didn’t save. Please try again.'
  } finally {
    saving.value = false
  }
}

const guard = createLeaveGuard(() => ({ dirty: dirty.value, saving: saving.value, saved: false }))
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut()
})
watch(saving, (now) => { if (!now) held.value = false })
watch(dirty, (now) => {
  if (now) {
    guard.rearm()
    status.value = ''
  }
})
</script>

<template>
  <div class="min-h-dvh">
    <!-- Orbit and the person, with no workspace in between: this page belongs to the account. -->
    <header class="relative z-20 border-b border-slate-200/70 bg-white/70 backdrop-blur">
      <div class="orbit-frame flex h-16 items-center justify-between gap-4">
        <div class="flex min-w-0 items-center gap-3">
          <OrbitMark />
          <span class="text-slate-300" aria-hidden="true">/</span>
          <span class="truncate text-sm font-medium text-slate-700">Personal settings</span>
        </div>
        <IdentityMenu class="shrink-0" />
      </div>
    </header>

    <main class="mx-auto max-w-xl px-4 pt-8 pb-20 sm:px-6 sm:pt-10">
      <NuxtLink :to="back" class="back-link" data-settings-back>
        <DefinitionsIcon name="chevron" class="size-4 shrink-0 rotate-180" />
        {{ backLabel }}
      </NuxtLink>
      <h1 class="page-title mt-3">Personal settings</h1>
      <p class="mt-1 text-sm text-slate-500">Yours, in every workspace you belong to.</p>

      <section class="animate-rise card mt-6 p-6 sm:p-8" aria-labelledby="profile">
        <h2 id="profile" class="text-lg font-semibold tracking-tight text-slate-900">Profile</h2>

        <form class="mt-6 flex flex-col" novalidate data-profile @submit.prevent="save">
          <div class="flex items-center gap-4">
            <WorkspaceAvatar :name="saved || account?.email || ''" class="size-14 shrink-0 rounded-full text-xl" />
            <div class="min-w-0">
              <p class="truncate font-medium text-slate-900" data-profile-shown-name>{{ saved }}</p>
              <p class="truncate text-sm text-slate-500">How you appear to the people you work with.</p>
            </div>
          </div>

          <label for="profile-name" class="mt-8 text-sm font-medium text-slate-700">Name</label>
          <input
            id="profile-name"
            v-model="name"
            type="text"
            :maxlength="NAME_MAX"
            autocomplete="name"
            autocapitalize="words"
            spellcheck="false"
            :aria-invalid="dirty && !!problem"
            aria-describedby="profile-name-problem"
            class="field"
            data-profile-name
            @input="error = ''"
          >
          <p id="profile-name-problem" class="mt-2 min-h-5 text-sm text-red-700" aria-live="polite">{{ (dirty && problem) || error }}</p>

          <p class="mt-4 text-sm font-medium text-slate-700" id="profile-email-label">Sign-in email</p>
          <p class="mt-2 rounded-2xl bg-slate-50 px-4 py-3 text-base text-slate-700 ring-1 ring-slate-200/70 [overflow-wrap:anywhere]" aria-labelledby="profile-email-label" data-profile-email>{{ account?.email }}</p>
          <p class="mt-2 text-sm text-slate-500">Orbit sends your sign-in codes here.</p>

          <div class="mt-8 flex flex-wrap items-center gap-3">
            <button type="submit" class="btn-primary" :disabled="!canSave" :aria-busy="saving" data-profile-save>
              <Spinner v-if="saving" />
              {{ saving ? 'Saving…' : 'Save' }}
            </button>
            <p v-if="held && saving" class="text-sm text-slate-500" role="status">Still saving. You can leave once Orbit has answered.</p>
            <p v-else class="text-sm text-slate-500" role="status" aria-live="polite" data-profile-status>{{ status }}</p>
          </div>
        </form>
      </section>

      <PersonalAssistants />
    </main>

    <DiscardDialog
      :open="asking"
      title="Discard your changes?"
      text="Your new name hasn’t been saved. Discarding keeps your name as it was."
      @stay="guard.answer(false)"
      @discard="guard.answer(true)"
    />
  </div>
</template>
