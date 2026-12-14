<!--
  Orbit's place navigation (concept E3, "The Workspace Frame"): a few places in a small floating glass
  object, with a pink moon that glides to where you are. Used by the workspace (WorkspaceNav) and by
  the personal area (pages/settings.vue): one navigation, in two contexts.

    rail  From lg up: a slim icon-only rail in Orbit’s frame, directly beneath the logo; each
          place’s name is its accessible name and a tooltip on hover and keyboard focus. It lives
          in its area's layout, so it stays mounted between pages and the moon glides rather than
          jumps. Pages are kept clear of it by .workspace-stage.
    pill  Below lg: the same places, labelled (touch has no hover), in a bottom pill, above the
          safe area (a little tighter below sm, so six places fit a 360px screen; with seven, the workspace's,
          labels are 10px, unpadded and a little tighter below sm, so each still fits its slot there). .workspace-stage
          reserves its height so it never covers the end of a page;
          it steps aside while you type, so it can't cover a focused field or the keyboard's edge.

  The way back (`back`, rail only): Orbit's convention is the rail where one is shown, and the page's
  top left everywhere else (BackLink): pages without a rail, and every page below lg, where the rail
  is the pill. In the rail it's an accent arrow first, divided from the places (it leaves, they move
  within); its accessible name and tooltip say where it leads. It's a plain link, so a page's own
  unsaved-change protection asks before it's followed.

  Only one of the two is ever displayed, so only one navigation landmark exists at a time.
  With reduced motion, neither the entrance nor the moon moves.
-->
<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { NavIconName } from './WorkspaceNavIcon.vue'

export interface NavPlace {
  key: string
  label: string
  to: RouteLocationRaw
  icon: NavIconName
}

const props = defineProps<{
  variant: 'rail' | 'pill'
  label: string
  places: NavPlace[]
  current: string
  back?: { to: RouteLocationRaw; label: string }
}>()
const index = computed(() => props.places.findIndex((p) => p.key === props.current))
const tooltip = 'pointer-events-none absolute top-1/2 left-full z-20 ml-3 -translate-x-1 -translate-y-1/2 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-float transition duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100'
const ring = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2'
</script>

<template>
  <!-- Rail: a lane over the whole stage, laid out by the same frame as the header. -->
  <div v-if="variant === 'rail'" class="pointer-events-none absolute inset-0 z-10 hidden lg:block">
    <div class="orbit-frame h-full pt-14">
      <nav :aria-label="label" class="pointer-events-auto sticky top-6 flex w-fit animate-rail-in flex-col gap-3 rounded-[1.75rem] surface-glass p-3">
        <template v-if="back">
          <NuxtLink :to="back.to" class="group relative grid size-12 place-items-center rounded-2xl text-accent-600 transition-colors hover:bg-accent-50 hover:text-accent-700" :class="ring" data-nav-back>
            <WorkspaceNavIcon name="back" class="size-[22px]" />
            <span class="sr-only">{{ back.label }}</span>
            <span aria-hidden="true" :class="tooltip" data-nav-tooltip>{{ back.label }}</span>
          </NuxtLink>
          <div class="mx-2 h-px bg-slate-900/10" aria-hidden="true" />
        </template>
        <!--
          Icon only: each place's name is its link's accessible name (visually hidden), and shows as a
          tooltip to the right on hover and keyboard focus. The pill below keeps visible labels, since
          touch has no hover.
        -->
        <ul class="relative flex flex-col gap-3">
          <li
            aria-hidden="true"
            class="pointer-events-none absolute inset-x-0 top-0 size-12 rounded-2xl bg-accent-600 shadow-md shadow-accent-600/30 transition-transform duration-500 ease-[cubic-bezier(0.22,0.8,0.24,1)]"
            :style="{ transform: `translateY(calc(${index} * (100% + 0.75rem)))` }"
          />
          <li v-for="p in places" :key="p.key" class="relative">
            <NuxtLink
              :to="p.to"
              :aria-current="p.key === current ? 'page' : undefined"
              class="group grid size-12 place-items-center rounded-2xl transition-colors duration-500"
              :class="[ring, p.key === current ? 'text-white' : 'text-slate-500 hover:bg-slate-900/[0.05] hover:text-slate-800 hover:duration-150']"
              :data-nav-place="p.key"
            >
              <WorkspaceNavIcon :name="p.icon" class="size-[22px]" />
              <span class="sr-only">{{ p.label }}</span>
              <span aria-hidden="true" :class="tooltip" data-nav-tooltip>{{ p.label }}</span>
            </NuxtLink>
          </li>
        </ul>
      </nav>
    </div>
  </div>

  <!-- Pill: phones and narrow windows. -->
  <nav
    v-else
    :aria-label="label"
    class="workspace-pill fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-10 flex animate-pill-in justify-center px-2 sm:px-4 lg:hidden"
  >
    <ul class="relative grid rounded-full surface-glass p-1" :style="{ gridTemplateColumns: `repeat(${places.length}, minmax(0, 1fr))` }">
      <li
        aria-hidden="true"
        class="pointer-events-none absolute inset-y-1 left-1 rounded-full bg-accent-600 shadow-md shadow-accent-600/30 transition-transform duration-500 ease-[cubic-bezier(0.22,0.8,0.24,1)]"
        :style="{ width: `calc((100% - 0.5rem) / ${places.length})`, transform: `translateX(${index * 100}%)` }"
      >
      </li>
      <li v-for="p in places" :key="p.key" class="relative">
        <NuxtLink
          :to="p.to"
          :aria-current="p.key === current ? 'page' : undefined"
          class="flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full py-2 font-medium transition-colors duration-500 sm:min-w-16 sm:px-1.5 sm:text-xs sm:tracking-normal"
          :class="[ring, places.length > 6 ? 'px-0 text-[10px] tracking-tighter' : 'px-0.5 text-[11px] tracking-tight', p.key === current ? 'text-white' : 'text-slate-500 hover:bg-slate-900/[0.04] hover:text-slate-800']"
        >
          <WorkspaceNavIcon :name="p.icon" class="size-[18px]" />
          <!-- More than seven places don't fit a phone's width with every label: there, only the current place is named (the others still are, to assistive technology). -->
          <span :class="places.length > 7 && p.key !== current ? 'sr-only sm:not-sr-only' : 'whitespace-nowrap'">{{ p.label }}</span>
        </NuxtLink>
      </li>
    </ul>
  </nav>
</template>
