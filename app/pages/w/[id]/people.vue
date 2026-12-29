<script setup lang="ts">
// Everyone who belongs here. Everyone belongs equally; responsibilities differ, so roles are
// shown quietly and alike beside each name, and nobody is ranked by them. Those the server
// says may invite (invitationRoles) can invite, and see the pending invitations they look after.
// Loading, "out of reach" and failures are handled by the workspace layout (pages/w/[id].vue).
import type { ListedInvitation } from '~~/server/utils/invitations'

const { workspace: ws, refresh: refreshWorkspace } = useCurrentWorkspace()
useHead({ title: () => `People · ${ws.value.name} · Orbit` })

const people = computed(() => sortPeople(ws.value.members))
const together = computed(() =>
  people.value.length === 1 ? 'Just you, for now.' : `${people.value.length} people belong here.`,
)
const mayInvite = computed(() => ws.value.invitationRoles.length > 0)

// Pending invitations, only for those who look after this workspace (the API refuses anyone else).
// No default: what couldn't be loaded, first or later, must never read as an empty list.
const { data: invitations, refresh, error: invitationsError, status: invitationsStatus } = useFetch<ListedInvitation[]>(() => `/api/workspaces/${ws.value.id}/invitations`, {
  key: `invitations:${ws.value.id}`,
  immediate: ws.value.canManage,
  lazy: true, // the people don't wait for it
})
const { state: invitedState, open: openInvitations, asking, retrying, updating, retry, ask } = createInvitedList({
  data: invitations, error: invitationsError, status: invitationsStatus, refresh,
})
// Someone who comes to look after this workspace while here: nobody has asked for them yet.
watch(() => ws.value.canManage, (may) => { if (may) void ask() })

const notice = ref<{ id: string; text: string; failed?: boolean } | null>(null)
async function copyLink(invitation: ListedInvitation) {
  const ok = await copyText(invitationLink(window.location.origin, invitation.id), navigator.clipboard)
  notice.value = { id: invitation.id, text: ok ? 'Link copied.' : invitationLink(window.location.origin, invitation.id), failed: !ok }
}
const revoking = ref<string | null>(null)
async function revoke(invitation: ListedInvitation) {
  if (revoking.value) return
  revoking.value = invitation.id
  try {
    await $fetch(`/api/invitations/${invitation.id}/revoke`, { method: 'POST' })
  } catch (e: any) {
    notice.value = { id: invitation.id, text: e?.data?.statusMessage || 'That didn’t work. Please try again.', failed: true }
  } finally {
    await refresh()
    revoking.value = null
  }
}

// Changing someone's place here: offered only where the server's `actions` (and, for ownership,
// `transferable`) say so (PersonMenu), confirmed by the server before anything changes, then
// everything is loaded again as it is now (a removal also withdraws that person's pending
// invitations here; a transfer, the former owner's pending Steward invitations).
const members = createMemberActions({
  workspaceId: () => ws.value.id,
  workspaceName: () => ws.value.name,
  send: (request) => $fetch(request.path, { method: request.method, body: request.body }),
  // Current only if everything shown was loaded again: the people, and (for those who see them)
  // the pending invitations.
  refresh: async () => {
    const [people, invited] = await Promise.all([
      refreshWorkspace(),
      ws.value.canManage ? refresh().then(() => invitationsStatus.value === 'success') : true,
    ])
    return people && invited
  },
})
const { busy, removing, transferring, notice: memberNotice } = members
const hasMenu = (p: { actions: unknown[]; transferable: boolean }) => p.actions.length > 0 || p.transferable
// Rows keep one width for the role label, whether or not that person has a menu.
const anyActions = computed(() => people.value.some(hasMenu))
// The person to confirm handing ownership to, as People shows them (name and current role).
const transferTo = computed(() => people.value.find((p) => p.id === transferring.value?.id) ?? null)
</script>

<template>
  <main class="mx-auto max-w-xl px-4 pt-10 pb-20 sm:px-6 sm:pt-14">
    <section class="animate-rise card p-8" aria-labelledby="people">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 id="people" class="page-title">People</h1>
          <p class="mt-2 text-slate-500">{{ together }}</p>
        </div>
        <InviteDialog v-if="mayInvite" :workspace-id="ws.id" :roles="ws.invitationRoles" @created="refresh()" />
      </div>

      <ul class="mt-6 flex flex-col divide-y divide-slate-100">
        <li v-for="person in people" :key="person.id" class="flex items-center gap-3.5 py-3.5">
          <WorkspaceAvatar :name="person.name ?? '?'" class="size-10 shrink-0 rounded-full text-sm" />
          <p class="min-w-0 flex-1 truncate">
            <span :class="person.name ? 'font-medium text-slate-900' : 'text-slate-500'">{{ person.name ?? 'No name yet' }}</span>
            <span v-if="person.you" class="ml-1.5 text-sm text-slate-500">(you)</span>
          </p>
          <span class="shrink-0 text-sm text-slate-500">{{ standingOf(person) }}</span>
          <PersonMenu
            v-if="hasMenu(person)"
            :name="person.name"
            :actions="person.actions"
            :transferable="person.transferable"
            :busy="busy === person.id"
            @choose="(action) => members.choose(person, action)"
          />
          <span v-else-if="anyActions" class="size-8 shrink-0" aria-hidden="true" />
        </li>
      </ul>
      <p v-if="memberNotice" class="mt-3 text-sm text-pretty" :class="memberNotice.problem ? 'text-slate-700' : 'text-slate-500'" role="status">
        {{ memberNotice.text }}
      </p>

      <p class="mt-6 border-t border-slate-100 pt-5 text-sm/6 text-pretty text-slate-500">
        Everyone here belongs equally. The <span class="font-medium text-slate-700">owner</span> is ultimately responsible for {{ ws.name }},
        <span class="font-medium text-slate-700">stewards</span> help look after it, and everyone takes part.
      </p>
    </section>

    <section
      v-if="ws.canManage"
      class="animate-rise mt-6 card p-8 [animation-delay:120ms]"
      aria-labelledby="pending"
      :aria-busy="asking"
    >
      <div class="flex items-baseline justify-between gap-4">
        <h2 id="pending" class="text-lg font-semibold tracking-tight text-slate-900">Invited</h2>
        <!-- What's listed is from before the latest change, and says so until the answer is here. -->
        <p v-if="updating" class="text-sm text-slate-500" role="status" data-invitations-updating>Updating…</p>
      </div>
      <p v-if="invitedState === 'loading'" class="mt-2 flex items-center gap-2 text-sm text-slate-500" role="status" data-invitations-loading>
        <Spinner />
        Loading invitations…
      </p>
      <!-- The request failed: never "No open invitations." -->
      <div v-else-if="invitedState === 'failed'" class="mt-2 text-sm" role="alert" data-invitations-failed>
        <p class="text-pretty text-slate-500">The invitations couldn’t be loaded, so there may be some waiting.</p>
        <button type="button" :disabled="retrying" class="link mt-2" data-invitations-retry @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
      </div>
      <p v-else-if="invitedState === 'idle'" class="mt-2 text-sm text-slate-500" data-invitations-idle>
        The invitations haven’t been loaded yet. <button type="button" class="link" @click="ask">Load them</button>
      </p>
      <p v-else-if="invitedState === 'empty'" class="mt-2 text-sm text-slate-500" data-invitations-empty>No open invitations.</p>
      <ul v-else class="mt-4 flex flex-col divide-y divide-slate-100">
        <li v-for="invitation in openInvitations" :key="invitation.id" class="py-3.5">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <!-- The whole address stays readable on a phone: its own line, actions below it. -->
            <p class="w-full min-w-0 [overflow-wrap:anywhere] sm:w-auto sm:flex-1">
              <span class="font-medium text-slate-900">{{ invitation.email }}</span>
              <span class="ml-2 text-sm text-slate-500">{{ roleName(invitation.role) }}</span>
            </p>
            <div class="flex shrink-0 items-center gap-4 text-sm">
              <button type="button" class="link" @click="copyLink(invitation)">Copy link</button>
              <button v-if="invitation.revocable" type="button" class="link" :disabled="revoking === invitation.id" @click="revoke(invitation)">
                {{ revoking === invitation.id ? 'Withdrawing…' : 'Withdraw' }}
              </button>
            </div>
          </div>
          <p v-if="!invitation.acceptable" class="mt-1 text-sm text-slate-500">Can no longer be accepted as offered.</p>
          <p
            v-if="notice?.id === invitation.id"
            class="mt-1 text-sm break-all"
            :class="notice.failed ? 'text-slate-700 select-all' : 'text-slate-500'"
            aria-live="polite"
          >
            {{ notice.text }}
          </p>
        </li>
      </ul>
    </section>

    <RemovePersonDialog
      v-if="anyActions"
      :person="removing"
      :workspace-name="ws.name"
      :busy="!!busy"
      @confirm="members.confirmRemoval()"
      @cancel="members.cancelRemoval()"
    />
    <!-- Stays mounted while a transfer is pending: afterwards the former owner may have no menus at all. -->
    <TransferOwnershipDialog
      v-if="anyActions || transferring"
      :person="transferTo"
      :workspace-name="ws.name"
      :busy="!!busy"
      @confirm="members.confirmTransfer()"
      @cancel="members.cancelTransfer()"
    />
  </main>
</template>
