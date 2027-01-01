<!--
  A Knowledge document's waiting suggestions: a sparkle and how many, in the Test suite's suggestion chip,
  leading to the newest one's review (which leads to the others). In the Library beside each document's own
  link, never inside it, and on the document. Only ever what Attention already knows is waiting for this
  person here (docs/domain/attention.md); nothing at all when nothing waits, or while that isn't known.
-->
<script setup lang="ts">
import { itemWords, knowledgeWaiting } from '~/attention/words'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'

const props = defineProps<{ workspaceId: string; documentId: string }>()
const attention = useAttention()
const words = computed(() => {
  const waiting = knowledgeWaiting(attention.entry(props.workspaceId), props.documentId)
  return waiting && itemWords(props.workspaceId, waiting)
})
</script>

<template>
  <NuxtLink
    v-if="words"
    :to="words.to"
    class="suggestion-chip tabular-nums pointer-coarse:before:absolute pointer-coarse:before:-inset-x-2 pointer-coarse:before:-inset-y-3"
    :aria-label="`Review ${words.label}`"
    :title="`${words.count} waiting for your review`"
    :data-suggestions-waiting="documentId"
  ><DefinitionsIcon name="sparkle" class="size-3.5" />{{ words.count }}</NuxtLink>
</template>
