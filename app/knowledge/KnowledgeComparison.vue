<!--
  What changed between two revisions of a Knowledge document (docs/domain/knowledge.md, Comparing
  revisions): the later one, complete and rendered as for reading, with each change in its place.

  What was added is quietly green and what was removed quietly red, and never by colour alone: each says so
  in a word, with a sign, and changed words are underlined or struck through. A changed
  piece is shown before and after. What rendering would hide (where a link goes) is said beneath it. A
  changed title or description comes first. Text that didn't change looks as it always does.

  The server compares (shared/features/knowledgeComparison.ts), always from the earlier revision to the later.
  When it can't usefully show change by change, this says so and leads to both revisions, complete.

  Previous and Next bring each change into view. Focus stays on them, so they can be pressed again; where
  they lead is announced. They go from where the person is reading once they've scrolled away.
-->
<script setup lang="ts">
import type { KnowledgeComparison, KnowledgeDocumentDetail } from '~~/server/utils/knowledge'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { statusOf } from '~/definitions/library'
import KnowledgeParts from './KnowledgeParts.vue'
import { useChangeSteps } from './changeSteps'
import { changeCount, comparisonKey, comparisonPath, dayOf, documentPath, revisionPath } from './library'

/** `reading`: the revision being read; `compare`: the one it's compared with, earlier or later. Both exist. */
const props = defineProps<{ workspaceId: string; document: KnowledgeDocumentDetail; reading: number; compare: number }>()
const account = useAccount()

const { data: comparison, pending, error, refresh } = useFetch<KnowledgeComparison>(() => `/api/workspaces/${props.workspaceId}/knowledge/${props.document.id}/comparison`, {
  key: computed(() => comparisonKey(props.workspaceId, props.document.id, props.reading, props.compare)),
  query: computed(() => ({ revision: String(props.reading), compare: String(props.compare) })),
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}

const earlier = computed(() => Math.min(props.reading, props.compare))
const later = computed(() => Math.max(props.reading, props.compare))
const revisionTo = (n: number) => (n === props.document.current.revision ? documentPath(props.workspaceId, props.document.id) : revisionPath(props.workspaceId, props.document.id, n))
const others = computed(() => props.document.revisions.filter((r) => r.revision !== props.reading))
const choose = (event: Event) => navigateTo(comparisonPath(props.workspaceId, props.document.id, props.reading, Number((event.target as HTMLSelectElement).value)))

/** The title and description, when they changed: the first changes. */
const lines = computed(() => {
  const c = comparison.value
  return c ? ([['Title', c.title], ['Description', c.description]] as const).flatMap(([name, line]) => (line ? [{ name, ...line }] : [])) : []
})
const content = computed(() => (comparison.value?.content.kind === 'compared' ? comparison.value.content : null))
/** The content's segments, each change with its place among them all. */
const segments = computed(() => {
  let n = lines.value.length
  return (content.value?.segments ?? []).map((s) => (s.kind === 'change' ? { ...s, n: n++ } : { ...s, n: -1 }))
})
const count = computed(() => lines.value.length + segments.value.filter((s) => s.kind === 'change').length)

// --- Previous and Next ---
const root = useTemplateRef<HTMLElement>('root')
const { at, announced, show, forget } = useChangeSteps(root)
watch(() => [props.reading, props.compare], () => {
  forget()
  announced.value = ''
})
</script>

<template>
  <div ref="root" data-comparison>
    <div class="mt-6 rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" data-comparison-header>
      <div class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <h2 class="text-pretty font-semibold text-slate-900">What changed from revision {{ earlier }} to revision {{ later }}</h2>
        <NuxtLink :to="revisionTo(reading)" class="link text-sm" data-comparison-close>Back to reading</NuxtLink>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-slate-600">
        <label :for="`compare-${document.id}`">Compare revision {{ reading }} with</label>
        <select :id="`compare-${document.id}`" class="field-compact w-auto max-w-full pr-8" :value="compare" data-compare-with @change="choose">
          <option v-for="r in others" :key="r.revision" :value="r.revision">Revision {{ r.revision }} · {{ dayOf(r.createdAt) }}{{ r.revision === document.current.revision ? ' · Current' : '' }}</option>
        </select>
      </div>
    </div>

    <p v-if="!comparison && pending" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status" data-comparison-loading>
      <Spinner /> Comparing…
    </p>
    <div v-else-if="!comparison" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-comparison-failed>
      <p class="font-medium text-slate-900">We couldn’t compare these revisions</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed, and you can still read each of them.</p>
      <p class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <button type="button" :disabled="retrying" class="link" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
        <NuxtLink :to="revisionTo(earlier)" class="link">Read revision {{ earlier }}</NuxtLink>
        <NuxtLink :to="revisionTo(later)" class="link">Read revision {{ later }}</NuxtLink>
      </p>
    </div>

    <div v-else class="mt-4 card px-5 py-6 sm:px-10 sm:py-10" data-comparison-body>
      <!-- Its title and description, before and after -->
      <div
        v-for="(line, i) in lines"
        :key="line.name"
        class="knowledge-change"
        role="group"
        :aria-label="content ? `Change ${i + 1} of ${count}` : `${line.name} changed`"
        :data-current="at === i || undefined"
        :data-change="i"
      >
        <KnowledgeParts :line="line" />
      </div>

      <div v-if="!content" class="max-w-xl" data-comparison-fallback>
        <p class="font-medium text-slate-900">{{ comparison.content.kind === 'rewritten' ? 'Most of the text was rewritten' : 'Too much is different to show piece by piece' }}</p>
        <p class="mt-1 text-pretty text-slate-600">
          {{ comparison.content.kind === 'rewritten' ? `Little of revision ${earlier} is left in revision ${later}, so marking each change wouldn’t help.` : 'The text did change, but Orbit hasn’t worked out each change in it.' }}
          Both revisions are here to read, complete.
        </p>
        <div class="mt-5 flex flex-wrap gap-3">
          <NuxtLink :to="revisionTo(earlier)" class="btn-secondary" data-read-earlier>Read revision {{ earlier }}</NuxtLink>
          <NuxtLink :to="revisionTo(later)" class="btn-secondary" data-read-later>Read revision {{ later }}</NuxtLink>
        </div>
      </div>
      <template v-else>
        <p v-if="!count" class="mb-6 rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-600" data-comparison-same>
          {{ content.retyped ? 'These revisions read the same. Some of the text was typed differently, in a way that doesn’t show.' : 'These revisions say exactly the same.' }}
        </p>
        <p v-else-if="content.retyped" class="mb-6 text-sm text-slate-500" data-comparison-retyped>Some other text was typed differently too, but it reads the same, so it isn’t marked.</p>
        <div class="knowledge-comparison">
          <template v-for="(s, i) in segments" :key="i">
            <!-- eslint-disable-next-line vue/no-v-html -- rendered by the server with Orbit's safe renderer (knowledgeMarkdown.ts) -->
            <div v-if="s.kind === 'same'" class="knowledge-prose" v-html="s.html" />
            <div v-else class="knowledge-change" role="group" :aria-label="`Change ${s.n + 1} of ${count}`" :data-current="at === s.n || undefined" :data-change="s.n">
              <KnowledgeParts :parts="s.parts" />
            </div>
          </template>
          <p v-if="!segments.length" class="text-sm text-slate-500">Both revisions have a title and description only.</p>
        </div>
      </template>
    </div>

    <PageActions v-if="content && count">
      <template #status>
        <p data-change-place><template v-if="at === null">{{ changeCount(count) }}</template><template v-else><span class="max-sm:sr-only">Change </span>{{ at + 1 }} of {{ count }}</template></p>
        <p class="sr-only" role="status" data-change-announced>{{ announced }}</p>
      </template>
      <!-- One row, on the narrowest phone too -->
      <div class="flex gap-2 sm:gap-4">
        <button type="button" class="btn-secondary px-3 sm:px-4" :disabled="at === 0" data-previous-change @click="show('previous')">
          <DefinitionsIcon name="up" class="size-4 max-sm:hidden" /> Previous
        </button>
        <button type="button" class="btn-secondary px-3 sm:px-4" :disabled="at === count - 1" data-next-change @click="show('next')">
          <DefinitionsIcon name="down" class="size-4 max-sm:hidden" /> Next
        </button>
      </div>
    </PageActions>
  </div>
</template>
