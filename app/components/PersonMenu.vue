<!--
  A quiet menu beside someone in People, offering only what the server says the viewer may do
  for them (`actions`, and Transfer ownership when `transferable`). Shown only when there is at
  least one; never for yourself or the owner, because the server offers nothing there.
-->
<script setup lang="ts">
import type { MembershipAction } from '~~/server/utils/authority'
import type { PersonChoice } from '~/utils/memberActions'

const props = defineProps<{ name: string | null; actions: MembershipAction[]; transferable: boolean; busy: boolean }>()
const emit = defineEmits<{ choose: [choice: PersonChoice] }>()
const choices = computed(() => menuChoices(props))
</script>

<template>
  <OptionsMenu v-slot="{ close }" :label="`Options for ${name ?? 'this person'}`" :busy="busy">
    <MenuItem v-for="choice in choices" :key="choice" @click="close(); emit('choose', choice)">{{ choiceLabel[choice] }}</MenuItem>
  </OptionsMenu>
</template>
