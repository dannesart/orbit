<!--
  Part of a Workflow's story (story.ts), as running text: a Definition is its icon and name, and opens
  exactly that version; what a step does opens its Mapping or its Feature. References read as words of
  the sentence, so only the quiet underline (or the icon) says there's more behind them.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { Appearance } from '~/definitions/appearance'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import { versionPath } from '~/definitions/library'
import { designerPath } from './library'
import { featureSpecPath } from './steps'
import type { StoryPart } from './story'

const props = defineProps<{
  parts: readonly StoryPart[]
  workspaceId: string
  workflowId: string
  label: (ref: DefinitionRef) => string
  appearance: (ref: DefinitionRef) => Appearance | null
}>()
type Action = Extract<StoryPart, { kind: 'action' }>
/** The icon stays on its name's line: kept with the first word, unless that word alone could fill a phone's. */
const firstWord = (name: string) => { const first = name.split(' ')[0]!; return first.length <= 20 ? first : '' }
const actionPath = (p: Action) => (p.opens === 'mapping' ? designerPath(props.workspaceId, props.workflowId, p.stepId) : featureSpecPath(props.workspaceId, p.feature))
</script>

<template>
  <template v-for="(p, i) in parts" :key="i">
    <template v-if="p.kind === 'text'">{{ p.text }}</template>
    <NuxtLink
      v-else-if="p.kind === 'definition'"
      :to="versionPath(workspaceId, p.definition.id, p.definition.version)"
      class="story-ref font-medium text-slate-900 no-underline hover:underline"
      :title="label(p.definition)"
      :data-story-definition="`${p.definition.id}@${p.definition.version}`"
    ><span class="whitespace-nowrap"><DefinitionTile :appearance="appearance(p.definition)" size="xs" class="mr-1.5 !inline-grid align-middle" />{{ firstWord(p.text) }}</span>{{ p.text.slice(firstWord(p.text).length) }}</NuxtLink>
    <NuxtLink v-else :to="actionPath(p)" class="story-ref underline" :title="p.opens === 'mapping' ? 'Open its Mapping' : 'About this Feature'" :data-story-action="p.opens">{{ p.text }}</NuxtLink>
  </template>
</template>
