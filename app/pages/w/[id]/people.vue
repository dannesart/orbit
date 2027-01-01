<script setup lang="ts">
// Everyone who belongs here, in the Libraries' language: a compact header (who's here, what the roles
// mean for those who wonder, and Invite someone), then the people. Everyone belongs equally;
// responsibilities differ, so roles are shown quietly and alike under each name, and nobody is ranked
// by them. Those the server says may invite (invitationRoles) can invite. Those who look after the
// workspace also see the pending invitations, apart from the people: an envelope instead of an avatar,
// and "Invited as". With none waiting there's no such section; loading and failure are said.
// Loading, "out of reach" and failures are handled by the workspace layout (pages/w/[id].vue).
import type { ListedInvitation } from '~~/server/utils/invitations'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import type { InvitationChoice } from '~/utils/invitations'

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
const chooseFor = (invitation: ListedInvitation, choice: InvitationChoice) => (choice === 'copy' ? copyLink(invitation) : revoke(invitation))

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
const anyActions = computed(() => people.value.some(hasMenu))
// The person to confirm handing ownership to, as People shows them (name and current role).
const transferTo = computed(() => people.value.find((p) => p.id === transferring.value?.id) ?? null)
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:px-0 lg:pb-12">
    <!-- Header: compact, as the Libraries', with who's here where they count. On phones that's a line of its
         own under the title, and the information opens across the whole header. -->
    <div class="relative flex flex-wrap items-center gap-x-2 gap-y-3 sm:static sm:gap-x-4">
      <div class="flex min-w-0 flex-1 flex-wrap items-center sm:relative sm:gap-x-1">
        <h1 id="people" class="page-title">People</h1>
        <InfoPopover label="About roles" class="sm:order-last" data-people-roles>
          Everyone here belongs equally. The <span class="font-medium text-slate-900">owner</span> is ultimately responsible for {{ ws.name }},
          <span class="font-medium text-slate-900">stewards</span> help look after it, and everyone takes part.
        </InfoPopover>
        <p class="w-full text-sm text-slate-500 sm:mt-1 sm:ml-2 sm:w-auto sm:text-base" data-people-count>{{ together }}</p>
      </div>
      <InviteDialog v-if="mayInvite" :workspace-id="ws.id" :roles="ws.invitationRoles" @created="refresh()" />
    </div>

    <ul class="mt-6 flex flex-col divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white" aria-labelledby="people" data-people-list>
      <li v-for="person in people" :key="person.id" class="flex items-center gap-3 px-4 py-3">
        <WorkspaceAvatar :name="person.name ?? '?'" class="size-10 shrink-0 rounded-full text-sm" />
        <!-- Long names wrap rather than being cut short -->
        <div class="min-w-0 flex-1">
          <p class="[overflow-wrap:anywhere]">
            <span :class="person.name ? 'font-semibold text-slate-900' : 'text-slate-500'">{{ person.name ?? 'No name yet' }}</span>
            <span v-if="person.you" class="ml-1.5 text-sm text-slate-500">(you)</span>
          </p>
          <p class="text-sm text-slate-500">{{ standingOf(person) }}</p>
        </div>
        <PersonMenu
          v-if="hasMenu(person)"
          :name="person.name"
          :actions="person.actions"
          :transferable="person.transferable"
          :busy="busy === person.id"
          @choose="(action) => members.choose(person, action)"
        />
      </li>
    </ul>
    <p v-if="memberNotice" class="mt-3 text-sm text-pretty" :class="memberNotice.problem ? 'text-slate-700' : 'text-slate-500'" role="status">
      {{ memberNotice.text }}
    </p>

    <!-- Left out only when the latest answer has none waiting; never for what isn't known. -->
    <section v-if="ws.canManage && invitedState !== 'empty'" class="mt-10" aria-labelledby="invitations" :aria-busy="asking" data-invitations>
      <div class="flex items-baseline justify-between gap-4">
        <h2 id="invitations" class="text-lg font-semibold tracking-tight text-slate-900">
          Invitations
          <span v-if="invitedState === 'listed'" class="ml-1 text-sm font-normal text-slate-500">{{ openInvitations.length }}</span>
        </h2>
        <!-- What's listed is from before the latest change, and says so until the answer is here. -->
        <p v-if="updating" class="text-sm text-slate-500" role="status" data-invitations-updating>Updating…</p>
      </div>
      <p v-if="invitedState === 'loading'" class="mt-3 flex items-center gap-2 text-sm text-slate-500" role="status" data-invitations-loading>
        <Spinner />
        Loading invitations…
      </p>
      <!-- The request failed: never left out as if there were none -->
      <div v-else-if="invitedState === 'failed'" class="mt-3 max-w-md rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-invitations-failed>
        <p class="text-sm text-pretty text-slate-600">The invitations couldn’t be loaded, so there may be some waiting.</p>
        <button type="button" :disabled="retrying" class="link mt-3 text-sm" data-invitations-retry @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
      </div>
      <p v-else-if="invitedState === 'idle'" class="mt-3 text-sm text-slate-500" data-invitations-idle>
        The invitations haven’t been loaded yet. <button type="button" class="link" @click="ask">Load them</button>
      </p>
      <ul v-else class="mt-3 flex flex-col divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-white" aria-labelledby="invitations" data-invitations-list>
        <li v-for="invitation in openInvitations" :key="invitation.id" class="flex items-center gap-3 px-4 py-3">
          <span class="grid size-10 shrink-0 place-items-center rounded-full border border-dashed border-slate-300 bg-slate-50 text-slate-500" aria-hidden="true">
            <DefinitionsIcon name="envelope" class="size-5" />
          </span>
          <div class="min-w-0 flex-1 text-sm text-slate-500">
            <!-- The whole address stays readable: it's who may accept -->
            <p class="text-base font-medium text-slate-900 [overflow-wrap:anywhere]">{{ invitation.email }}</p>
            <p>Invited as {{ roleName(invitation.role) }}</p>
            <p v-if="!invitation.acceptable">Can no longer be accepted as offered.</p>
            <p
              v-if="notice?.id === invitation.id"
              class="mt-1 [overflow-wrap:anywhere]"
              :class="{ 'text-slate-700 select-all': notice.failed }"
              aria-live="polite"
            >
              {{ notice.text }}
            </p>
          </div>
          <InvitationMenu :email="invitation.email" :revocable="invitation.revocable" :busy="revoking === invitation.id" @choose="(choice) => chooseFor(invitation, choice)" />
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
