<!--
  An illustration standing on OrbitStage's card (its `art` slot): centred between the wordmark and the
  card, with what it shows resting on the card's top edge, about 6 px over it.

  `src` is a transparent 2:1 WebP, shown at up to `width` pixels. `ground` is the transparent strip below
  the figures, as a share of the illustration's width (rows below them ÷ its natural width), so they rest
  on the card at any size. Its box is reserved from the first paint, so nothing moves when it arrives.
  Anything in the slot is laid over it, placed against the whole illustration; the slot's sizes can use
  `cqw`, a hundredth of the illustration's width.

  Decorative: hidden from assistive technology. The page's own heading and labels say what it's for.
-->
<script setup lang="ts">
defineProps<{ src: string; width: number; ground: number }>()
</script>

<template>
  <div class="mx-auto w-full" :style="{ maxWidth: `${width}px` }" aria-hidden="true">
    <!-- The margin's percentage is of the outer box's width, which is the illustration's. -->
    <div class="@container relative z-10" :style="{ marginBottom: `calc(-6px - ${ground * 100}%)` }">
      <img
        :src="src"
        alt=""
        width="960"
        height="480"
        decoding="async"
        draggable="false"
        class="block aspect-2/1 h-auto w-full select-none"
      >
      <slot />
    </div>
  </div>
</template>
