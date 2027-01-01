<!--
  What assistants may do, by place, said compactly and never as a control: "Knowledge  Read, Suggest changes".
  Where a person decides where an assistant takes part (Personal settings, connecting one). Workspace Settings,
  where what's allowed is decided, shows the same groups with their switches (WorkspaceAssistants).
-->
<script setup lang="ts">
import { permissionGroups } from '~/utils/assistantPermissions'

const props = defineProps<{ permissions: readonly { capability: string; label?: string }[] }>()
const groups = computed(() => permissionGroups(props.permissions))
</script>

<template>
  <ul class="flex flex-wrap gap-x-5 gap-y-1.5 text-xs" data-permission-summary>
    <li v-for="g in groups" :key="g.key" class="flex items-center gap-1.5" :data-permission-group="g.key">
      <WorkspaceNavIcon :name="g.icon" class="size-4 shrink-0 text-slate-500" />
      <span class="text-slate-500"><span class="font-medium text-slate-800">{{ g.name }}<span class="sr-only">:</span></span> {{ g.permissions.map((p) => p.name).join(', ') }}</span>
    </li>
  </ul>
</template>
