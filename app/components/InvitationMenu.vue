<!--
  The same quiet menu beside an invitation in People: its link to share, and withdrawing it only
  where the server says the viewer may (`revocable`).
-->
<script setup lang="ts">
import type { InvitationChoice } from '~/utils/invitations'

const props = defineProps<{ email: string; revocable: boolean; busy: boolean }>()
const emit = defineEmits<{ choose: [choice: InvitationChoice] }>()
const choices = computed(() => invitationChoices(props))
</script>

<template>
  <OptionsMenu v-slot="{ close }" :label="`Invitation options for ${email}`" :busy="busy">
    <MenuItem v-for="choice in choices" :key="choice" @click="close(); emit('choose', choice)">{{ invitationChoiceLabel[choice] }}</MenuItem>
  </OptionsMenu>
</template>
