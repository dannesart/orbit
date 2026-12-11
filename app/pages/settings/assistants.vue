<!--
  Personal settings → Assistants (/settings/assistants): the Personal assistants catalogue
  (PersonalAssistants.vue), with room for its rows and, under each connected one, its Workspace access. Only where assistant connections are available
  in this deployment: otherwise it isn't offered in the navigation, and this address is not found.
-->
<script setup lang="ts">
import { statusOf } from '~/definitions/library'

useHead({ title: 'Assistants · Personal settings · Orbit' })
const back = usePersonalBack() // shown here below lg; the rail carries it from lg up

const { error } = await useAssistantConnections()
if (statusOf(error.value) === 404) throw createError({ statusCode: 404, statusMessage: 'Page not found', fatal: true })
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-3xl lg:px-0 lg:pb-12">
    <BackLink v-bind="back" class="mb-4 lg:hidden" />
    <h1 id="assistants" class="page-title flex min-h-12 items-center">Assistants</h1>
    <p class="mt-1 text-sm text-pretty text-slate-500">
      Assistants you can connect to your Orbit account. Connecting one gives it no access to your workspaces: you choose
      below the workspaces each may take part in, and each workspace decides what assistants may read there. They can’t change anything.
    </p>
    <PersonalAssistants />
  </main>
</template>
