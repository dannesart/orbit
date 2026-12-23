<!--
  Creating a workspace (CreateWorkspaceForm's pages): two colleagues finishing its badge, standing on
  the card. The badge's centre is left blank in the artwork and filled here, at its centre (50% across,
  60% down the whole illustration): Orbit's mark while there's no name yet, then the name's initial as
  it's typed, the same initial its badge shows once it exists (workspaceInitial), and the mark again if
  the name is cleared. The letter is live text, sized to the illustration (16% of its width).
-->
<script setup lang="ts">
import workspaceArt from '~/assets/illustrations/orbit-workspace.webp'

const props = defineProps<{ name: string }>()
const initial = computed(() => workspaceInitial(props.name))
</script>

<template>
  <!-- The badge's foot is 11 of the illustration's 960 px above its bottom edge. -->
  <OrbitStageArt :src="workspaceArt" :width="298" :ground="11 / 960">
    <span class="absolute top-[60%] left-1/2 grid -translate-x-1/2 -translate-y-1/2 place-items-center text-white">
      <Transition
        mode="out-in"
        enter-from-class="scale-50 opacity-0" leave-to-class="scale-50 opacity-0"
        enter-active-class="transition duration-200" leave-active-class="transition duration-150"
      >
        <span v-if="initial" :key="initial" data-workspace-initial class="text-[16cqw] leading-none font-semibold">{{ initial }}</span>
        <OrbitSymbol v-else key="mark" mono data-workspace-mark class="size-[20cqw]" />
      </Transition>
    </span>
  </OrbitStageArt>
</template>
