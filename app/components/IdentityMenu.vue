<!-- The person in the header: their initial and name, opening a small menu. -->
<script setup lang="ts">
const route = useRoute()
const account = useAccount()
const { open, root, trigger, menu, toggle, onKeydown } = useMenu()
const ids = useId()

const name = computed(() => account.value?.name ?? account.value?.email ?? '')

// Personal settings belongs to the account, not to the workspace it's opened from; it only
// remembers that place as the way back (validated there by safeDestination). From inside the
// personal area it keeps the way back it already has (personalNav.ts: personalSettingsLink).
function openPersonalSettings() {
  open.value = false
  const to = personalSettingsLink(route)
  if (to) navigateTo(to)
}

// Closed first: if the page asks (unsaved work) and the answer is to stay, the menu isn't left open.
function chooseSignOut() {
  open.value = false
  signOut()
}
</script>

<template>
  <div ref="root" class="relative">
    <button
      ref="trigger"
      type="button"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="`${name}, account menu`"
      class="flex items-center gap-2.5 rounded-full py-1 pr-1 pl-1 text-sm font-medium text-slate-700 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 sm:pr-3"
      @click="toggle"
    >
      <WorkspaceAvatar :name="name" class="size-8 rounded-full text-sm" />
      <span class="hidden max-w-40 truncate sm:inline">{{ name }}</span>
    </button>

    <Transition
      enter-from-class="opacity-0 -translate-y-1" leave-to-class="opacity-0 -translate-y-1"
      enter-active-class="transition duration-150" leave-active-class="transition duration-100"
    >
      <div
        v-if="open"
        ref="menu"
        role="menu"
        :aria-label="`${name}, account`"
        :aria-describedby="account?.name && account.email ? `${ids}-email` : undefined"
        class="absolute right-0 z-10 mt-2 w-64 overflow-hidden surface-menu"
        @keydown="onKeydown"
      >
        <div class="px-3 py-2.5">
          <p class="truncate font-medium text-slate-900">{{ name }}</p>
          <p :id="`${ids}-email`" class="truncate text-sm text-slate-500">{{ account?.email }}</p>
        </div>
        <div class="mx-1.5 my-1.5 border-t border-slate-100" role="separator" />
        <MenuItem @click="openPersonalSettings">
          <template #icon>
            <!-- A person: settings that belong to you, not to a workspace. -->
            <svg viewBox="0 0 16 16" class="size-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="8" cy="5.5" r="2.5" /><path d="M3 13.5c.6-2.4 2.6-3.8 5-3.8s4.4 1.4 5 3.8" />
            </svg>
          </template>
          Personal settings
        </MenuItem>
        <MenuItem @click="chooseSignOut">
          <template #icon>
            <svg viewBox="0 0 16 16" class="size-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M6.5 13.5h-3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3M10.5 11 13.5 8l-3-3M13.5 8H6" />
            </svg>
          </template>
          Sign out
        </MenuItem>
      </div>
    </Transition>
  </div>
</template>
