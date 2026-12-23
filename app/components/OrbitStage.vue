<!--
  Centered card on the ambient orbit backdrop, shared by sign-in and workspace creation. A page that
  was stepped into from somewhere (`back`) has its way back at the top left (BackLink): there's no
  navigation rail here to carry it. A page can stand an illustration on the card (the `art` slot,
  OrbitStageArt), between the wordmark and the card.
-->
<script setup lang="ts">
defineProps<{ back?: { to: string; label: string } }>()
</script>

<template>
  <main class="relative grid min-h-dvh place-items-center overflow-hidden px-4 py-12">
    <BackLink v-if="back" v-bind="back" class="absolute top-5 left-4 z-10 sm:top-6 sm:left-6" />
    <div class="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden="true">
      <div class="absolute size-120 rounded-full bg-accent-200/40 blur-3xl" />
      <div class="absolute size-152 rounded-full border border-accent-100" />
      <div class="absolute size-224 rounded-full border border-accent-100/70" />
      <div class="absolute size-152 animate-orbit">
        <span class="absolute -top-1.5 left-1/2 size-3 rounded-full bg-accent-300" />
      </div>
      <div class="absolute size-224 animate-orbit [animation-direction:reverse] [animation-duration:40s]">
        <span class="absolute top-1/2 -left-1 size-2 rounded-full bg-violet-300" />
      </div>
    </div>

    <div class="relative w-full max-w-md animate-rise">
      <div class="flex justify-center" :class="$slots.art ? 'mb-5' : 'mb-10'">
        <OrbitMark class="text-lg" />
      </div>
      <slot name="art" />
      <div class="rounded-3xl border border-white bg-white/80 p-8 shadow-xl shadow-accent-900/5 backdrop-blur">
        <slot />
      </div>
      <div class="mt-6 text-center text-sm text-slate-400">
        <slot name="footer" />
      </div>
    </div>
  </main>
</template>
