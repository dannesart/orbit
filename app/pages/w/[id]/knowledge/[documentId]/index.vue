<script setup lang="ts">
// One Knowledge document, for reading: its current revision, or an earlier one when ?revision=N asks.
// Reading is the point, so the content is rendered calmly at a readable measure (knowledgeMarkdown.ts: safe,
// nothing loaded from elsewhere), with its title and description above it and, beside it from lg up
// (below it on narrow screens), every revision: who saved it and when, the current one marked.
//
// An earlier revision says so plainly, is read-only like every revision, and leads straight back to
// the current one. Edit is offered to the owner and stewards, from the current revision only (the
// server decides: `mayEdit`). Beside each other revision in the history, a quiet button compares it with the
// one being read: ?compare=M shows what changed between the two instead (KnowledgeComparison.vue). The person's own
// suggestions waiting for the document, if any, are reached from its header as from the Library. The way
// back is the rail's on wide screens and the top left below lg.
import type { KnowledgeDocumentDetail } from '~~/server/utils/knowledge'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { statusOf } from '~/definitions/library'
import {
  askedRevision, compareWords, comparisonPath, documentKey, documentPath, editDocumentPath, momentOf, revisionLine, revisionPath, savedByWords,
} from '~/knowledge/library'
import { renderMarkdown } from '#shared/features/knowledgeMarkdown'
import KnowledgeComparison from '~/knowledge/KnowledgeComparison.vue'
import KnowledgeTile from '~/knowledge/KnowledgeTile.vue'
import SuggestionsWaiting from '~/knowledge/SuggestionsWaiting.vue'

const { workspace: ws } = useCurrentWorkspace()
const route = useRoute()
const account = useAccount()
const back = computed(() => workspaceBack(route.path, ws.value.id))
const documentId = computed(() => String(route.params.documentId))
const reading = computed(() => askedRevision(route.query.revision))
const compare = computed(() => askedRevision(route.query.compare))
// Compared, the page is about the later of the two.
const asked = computed(() => (reading.value === null ? null : Math.max(reading.value, compare.value ?? 0)))

const { data: doc, pending, error, refresh } = useFetch<KnowledgeDocumentDetail>(() => `/api/workspaces/${ws.value.id}/knowledge/${documentId.value}`, {
  key: computed(() => documentKey(ws.value.id, documentId.value, asked.value)),
  query: computed(() => (asked.value === null ? {} : { revision: String(asked.value) })),
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
const missing = computed(() => statusOf(error.value) === 404)
const shown = computed(() => doc.value?.shown ?? null)
/** The two revisions compared, when that's asked for (a revision with itself is just read). */
const pair = computed(() => {
  const from = reading.value ?? doc.value?.current.revision
  return from && compare.value !== null && compare.value !== from ? { reading: from, compare: compare.value } : null
})
/** A revision asked for that this document doesn't have. */
const absent = computed(() => {
  const all = doc.value?.revisions
  if (!all) return null
  return [reading.value, compare.value].find((n) => n !== null && !all.some((r) => r.revision === n)) ?? null
})
/** The revision being read; while comparing, the one the other is compared with (and Back to reading returns to). */
const own = computed(() => pair.value?.reading ?? shown.value?.revision ?? 0)
// The history is below the document on narrow screens: a comparison chosen there is brought into view, clear of the page
// header, and again when the later revision's title and author arrive above it.
const comparison = useTemplateRef<{ $el: HTMLElement }>('comparison')
watch(() => pair.value && `${pair.value.reading} ${pair.value.compare} ${shown.value?.revision}`, () => {
  const el = comparison.value?.$el
  if (!el) return
  const { top } = el.getBoundingClientRect()
  if (top < 80 || top > window.innerHeight * 0.75) el.scrollIntoView({ block: 'start' })
}, { flush: 'post' })
const isCurrent = computed(() => !!doc.value && !!shown.value && shown.value.revision === doc.value.current.revision)
const html = computed(() => (shown.value?.content.trim() ? renderMarkdown(shown.value.content) : ''))
useHead({ title: () => `${pair.value ? 'What changed · ' : ''}${shown.value?.title ?? doc.value?.current.title ?? 'Knowledge'} · ${ws.value.name} · Orbit` })

const revisionTo = (n: number) => (doc.value && n === doc.value.current.revision ? documentPath(ws.value.id, doc.value.id) : revisionPath(ws.value.id, documentId.value, n))
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-6xl lg:px-0 lg:pb-12">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />

    <div v-if="!doc && pending" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status" data-document-loading>
      <Spinner />
      Loading…
    </div>

    <section v-else-if="missing" class="mt-6 max-w-xl card p-8" aria-labelledby="not-found" data-document-not-found>
      <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This document isn’t here</h1>
      <p class="mt-2 text-slate-500">It isn’t one of {{ ws.name }}’s documents.</p>
    </section>

    <div v-else-if="!doc" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-document-failed>
      <p class="font-medium text-slate-900">We couldn’t load this document</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <section v-else-if="!shown || absent !== null" class="mt-6 max-w-xl card p-8" data-revision-not-found>
      <h1 class="text-xl font-semibold tracking-tight text-slate-900">There’s no revision {{ absent ?? asked }}</h1>
      <NuxtLink :to="documentPath(ws.id, doc.id)" class="link mt-3 inline-block text-sm">Read revision {{ doc.current.revision }}, the current one</NuxtLink>
    </section>

    <div v-else class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-8">
      <article class="min-w-0" aria-labelledby="document-title" data-document>
        <!-- An earlier revision: said plainly, with the way back to the current one -->
        <div v-if="!isCurrent && !pair" class="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="note" data-historical>
          <span class="font-medium">You’re reading revision {{ shown.revision }} of {{ doc.current.revision }}, an earlier revision.</span>
          <span>It can’t be changed.</span>
          <NuxtLink :to="documentPath(ws.id, doc.id)" class="link" data-read-current>Read the current revision</NuxtLink>
        </div>

        <header class="flex flex-wrap items-start gap-x-4 gap-y-3" data-document-header>
          <div class="flex min-w-0 flex-1 basis-72 items-start gap-3">
            <KnowledgeTile size="lg" :appearance="doc.appearance" />
            <div class="min-w-0">
              <h1 id="document-title" class="page-title text-balance [overflow-wrap:anywhere]">{{ shown.title }}</h1>
              <p v-if="shown.description" class="mt-1 text-pretty text-slate-600" data-document-description>{{ shown.description }}</p>
              <p class="mt-1 text-sm [overflow-wrap:anywhere] text-slate-500" data-document-revision>{{ revisionLine(shown.revision, shown.createdAt, shown.author, shown.suggestedBy) }}</p>
            </div>
          </div>
          <div class="flex items-center gap-3 empty:hidden">
            <SuggestionsWaiting :workspace-id="ws.id" :document-id="doc.id" class="relative max-sm:order-last" />
            <NuxtLink v-if="doc.mayEdit && isCurrent && !pair" :to="editDocumentPath(ws.id, doc.id)" class="btn-secondary" data-edit-document>
              <DefinitionsIcon name="pencil" class="size-4" />
              Edit
            </NuxtLink>
          </div>
        </header>

        <KnowledgeComparison v-if="pair" ref="comparison" class="scroll-mt-20" :workspace-id="ws.id" :document="doc" :reading="pair.reading" :compare="pair.compare" />
        <div v-else class="mt-6 card px-5 py-6 sm:px-10 sm:py-10" data-document-body>
          <!-- eslint-disable-next-line vue/no-v-html -- renderMarkdown escapes all HTML and allows only safe links (knowledgeMarkdown.ts) -->
          <div v-if="html" class="knowledge-prose" data-document-content v-html="html" />
          <p v-else class="text-sm text-slate-500" data-document-no-content>This revision has a title and description only.</p>
        </div>
      </article>

      <!-- Every revision, newest first: its name opens it, the button beside it compares it with the one being read -->
      <aside class="min-w-0 lg:pt-1" aria-labelledby="history-title" data-revision-history>
        <h2 id="history-title" class="text-sm font-semibold text-slate-900">Revision history <span class="font-normal text-slate-400">{{ doc.revisions.length }}</span></h2>
        <ol class="mt-3 max-h-[28rem] overflow-y-auto rounded-2xl border border-slate-200/80 bg-white p-1.5">
          <li v-for="r in doc.revisions" :key="r.revision" class="flex items-center gap-1">
            <NuxtLink
              :to="revisionTo(r.revision)"
              :aria-current="r.revision === own ? 'page' : undefined"
              class="block min-w-0 flex-1 rounded-xl px-3 py-2.5 text-sm transition hover:bg-accent-50 focus-visible:bg-accent-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="r.revision === own ? 'bg-slate-50' : ''"
              :data-revision-link="r.revision"
            >
              <span class="flex items-center gap-2">
                <span :class="r.revision === own ? 'font-semibold text-accent-800' : 'font-medium text-slate-800'">Revision {{ r.revision }}</span>
                <span v-if="r.revision === doc.current.revision" class="rounded-full bg-accent-50 px-2 py-0.5 text-xs font-semibold text-accent-700" data-revision-current>Current</span>
              </span>
              <span class="mt-0.5 block text-xs [overflow-wrap:anywhere] text-slate-500">{{ momentOf(r.createdAt) }} · {{ savedByWords(r.author, r.suggestedBy) }}</span>
            </NuxtLink>
            <NuxtLink
              v-if="r.revision !== own"
              :to="comparisonPath(ws.id, doc.id, own, r.revision)"
              :aria-current="pair?.compare === r.revision ? 'true' : undefined"
              class="btn-icon btn-compact pointer-coarse:size-11"
              :class="pair?.compare === r.revision ? 'bg-accent-50 text-accent-700' : ''"
              :aria-label="compareWords(own, r.revision)"
              :title="compareWords(own, r.revision)"
              :data-compare-revision="r.revision"
            >
              <DefinitionsIcon name="compare" class="size-4" />
            </NuxtLink>
          </li>
        </ol>
      </aside>
    </div>
  </main>
</template>
