<!--
  One change in a Knowledge document, in words and never by colour alone: what was removed or added, or a piece
  before and after (shared/features/knowledgeComparison.ts), with what rendering would hide said beneath it. Or a
  changed title or description (`line`). The same in a comparison and in a suggestion's review.
-->
<script setup lang="ts">
import type { ComparedLine, ComparedPart } from '#shared/features/knowledgeComparison'

defineProps<{ parts?: readonly ComparedPart[]; line?: ComparedLine & { name: string } }>()

const SAID: Record<ComparedPart['kind'], string> = { removed: 'Removed', added: 'Added', before: 'Before', after: 'After' }
const gone = (kind: ComparedPart['kind']) => kind === 'removed' || kind === 'before'
/** "Title before", "Title after"; or, with nothing on the other side, "Description added". */
const lineSaid = (name: string, kind: 'before' | 'after', alone: boolean) => `${name} ${alone ? (kind === 'before' ? 'removed' : 'added') : kind}`
</script>

<template>
  <template v-if="line">
    <template v-for="kind in (['before', 'after'] as const)" :key="kind">
      <div v-if="line[kind].length" class="knowledge-part" :data-part="kind" :data-gone="gone(kind) || undefined">
        <p class="knowledge-part-label">{{ lineSaid(line.name, kind, !line[kind === 'before' ? 'after' : 'before'].length) }}</p>
        <p class="[overflow-wrap:anywhere] text-slate-800" :class="line.name === 'Title' ? 'font-semibold' : ''">
          <template v-for="(t, k) in line[kind]" :key="k"><component :is="kind === 'before' ? 'del' : 'ins'" v-if="t.changed">{{ t.text }}</component><template v-else>{{ t.text }}</template></template>
        </p>
      </div>
    </template>
  </template>
  <div v-for="(p, k) in parts" :key="k" class="knowledge-part" :data-part="p.kind" :data-gone="gone(p.kind) || undefined">
    <p class="knowledge-part-label">{{ SAID[p.kind] }}</p>
    <!-- eslint-disable-next-line vue/no-v-html -- rendered with Orbit's safe renderer (knowledgeMarkdown.ts) -->
    <div class="knowledge-prose" v-html="p.html" />
    <ul v-if="p.notes.length" class="mt-2 space-y-1 text-sm [overflow-wrap:anywhere] text-slate-600" data-change-notes>
      <li v-for="(note, m) in p.notes" :key="m">{{ note }}</li>
    </ul>
  </div>
</template>
