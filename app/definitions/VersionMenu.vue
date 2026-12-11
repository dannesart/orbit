<!--
  Which published version the Model card shows: its heading, as a compact menu of every version,
  newest first, with property counts; the latest is marked. Choosing one goes to its exact address
  (`?version=n`, none for the latest), replacing the history entry as the version list did, so
  Back still leaves the Definition. Shared with the Feature Library, where `detail` says what each
  version shows beside it instead of its property count. Orbit's small-menu behaviour (useMenu): focus moves to the
  version shown, arrow keys move, Escape closes and returns focus; a long history scrolls inside.
-->
<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import { propertyCount } from './library'
import DefinitionsIcon from './DefinitionsIcon.vue'

const props = defineProps<{
  versions: readonly { version: number; fields?: readonly unknown[] }[]
  shown: number
  latest: number
  to: (version: number) => RouteLocationRaw
  /** What shows beside each version; its property count when not given. */
  detail?: (version: number) => string
  /** The heading's id, for the card's aria-labelledby. */
  headingId: string
}>()

const { open, root, trigger, menu, close, onKeydown } = useMenu()
const newestFirst = computed(() => [...props.versions].reverse())

async function toggle() {
  if (open.value) return close()
  open.value = true
  await nextTick()
  // Start where you are, not at the top of a long history.
  menu.value?.querySelector<HTMLElement>('[aria-current="page"]')?.focus()
}
</script>

<template>
  <div ref="root" class="relative">
    <h2 :id="headingId" class="text-lg font-semibold tracking-tight text-slate-900" data-definition-version>
      <button
        ref="trigger"
        type="button"
        aria-haspopup="menu"
        :aria-expanded="open"
        class="-ml-2 inline-flex items-center gap-2 rounded-xl px-2 py-1 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        data-version-menu
        @click="toggle"
      >
        Version {{ shown }}
        <span v-if="shown === latest" class="rounded-full bg-accent-50 px-2 py-0.5 text-xs font-semibold text-accent-700" data-version-latest>Latest</span>
        <DefinitionsIcon name="down" class="size-4 shrink-0 text-slate-400 transition" :class="{ 'rotate-180': open }" />
      </button>
    </h2>

    <Transition
      enter-from-class="opacity-0 -translate-y-1" leave-to-class="opacity-0 -translate-y-1"
      enter-active-class="transition duration-150" leave-active-class="transition duration-100"
    >
      <div
        v-if="open"
        ref="menu"
        role="menu"
        :aria-label="`Versions (${versions.length})`"
        class="absolute top-full left-0 z-20 mt-2 max-h-80 w-[min(18rem,calc(100vw-3rem))] overflow-y-auto surface-menu"
        data-version-history
        @keydown="onKeydown"
      >
        <NuxtLink
          v-for="v in newestFirst"
          :key="v.version"
          :to="to(v.version)"
          replace
          role="menuitem"
          :aria-current="v.version === shown ? 'page' : undefined"
          class="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-sm transition outline-none hover:bg-accent-50 hover:text-accent-700 focus-visible:bg-accent-50 focus-visible:text-accent-700"
          :class="v.version === shown ? 'font-semibold text-accent-800' : 'font-medium text-slate-700'"
          :data-version-link="v.version"
          @click="close(false)"
        >
          <span class="flex items-center gap-2">
            Version {{ v.version }}
            <span v-if="v.version === latest" class="rounded-full bg-accent-50 px-2 py-0.5 text-xs font-semibold text-accent-700">Latest</span>
          </span>
          <span class="shrink-0 text-xs font-normal text-slate-500">{{ detail ? detail(v.version) : propertyCount(v.fields?.length ?? 0) }}</span>
        </NuxtLink>
      </div>
    </Transition>
  </div>
</template>
