<!--
  A page's actions, kept in reach (Layout & Actions, #102): a small floating bar that stays at the
  bottom of the window while the page is longer than it, and rests in its place at the page's end
  otherwise (.page-actions in main.css: above the phone's bottom pill, clear of the window's edge,
  never sticky on very short windows).

  Presentation only. The page owns its actions, their state and their checks, and puts them here:
    default  the actions, right-aligned, the primary one last (Cancel, then Save or Run)
    status   a quiet line on the left: what is being edited, or what's happening
    notice   what an action answered (a refusal, a problem to fix): shown in the bar, where the person
             pressed it, rather than wherever the page ends. It scrolls if it's long, so the actions
             stay in view.
  A page's form controls can live here: it's rendered where it's placed, so a submit button here is
  still inside the page's own form.
-->
<template>
  <div class="page-actions z-[5] mt-6" data-page-actions>
    <div class="rounded-2xl surface-glass px-4 py-3 sm:px-5">
      <div v-if="$slots.notice" class="mb-3 max-h-[min(40dvh,16rem)] overflow-y-auto" data-page-actions-notice>
        <slot name="notice" />
      </div>
      <div class="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
        <div v-if="$slots.status" class="mr-auto min-w-0 text-sm text-slate-500"><slot name="status" /></div>
        <slot />
      </div>
    </div>
  </div>
</template>
