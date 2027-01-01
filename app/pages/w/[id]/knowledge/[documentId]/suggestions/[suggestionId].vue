<script setup lang="ts">
// One of the person's own Knowledge suggestions (Mission 10.4.2a), to review: from Attention, or from the address
// their assistant gave them (KnowledgeReview.vue). Private: only its person can open it. Anyone else, and one that
// isn't waiting any more, finds that it isn't here; its person, also which of theirs are for this document.
// Reviewing has a small screen to itself: the navigation below steps aside there, and the way back stays in view
// (focused-review in main.css).
import type { KnowledgeDocumentDetail } from '~~/server/utils/knowledge'
import type { KnowledgeSuggestionDetail, KnowledgeSuggestionSummary } from '~~/server/utils/knowledgeSuggestions'
import { statusOf } from '~/definitions/library'
import KnowledgeReview from '~/knowledge/KnowledgeReview.vue'
import { documentPath, suggestionPath } from '~/knowledge/library'
import FocusedContext from '~/workflows/FocusedContext.vue'

const { workspace: ws } = useCurrentWorkspace()
const route = useRoute()
const account = useAccount()
const documentId = computed(() => String(route.params.documentId))
const suggestionId = computed(() => String(route.params.suggestionId))

const { data: suggestion, error, refresh } = useFetch<KnowledgeSuggestionDetail>(() => `/api/workspaces/${ws.value.id}/knowledge/${documentId.value}/suggestions/${suggestionId.value}`, {
  key: () => `knowledge-suggestion:${ws.value.id}:${suggestionId.value}`,
  getCachedData: (key, nuxtApp) => (nuxtApp.isHydrating ? nuxtApp.payload.data[key] : undefined), // read afresh, except as the server just rendered it
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
const missing = computed(() => statusOf(error.value) === 404)
const said = computed(() => (error.value as { data?: { data?: { reason?: string; others?: KnowledgeSuggestionSummary[] } } } | null)?.data?.data)
/** The document is here; the suggestion isn't waiting for this person. */
const gone = computed(() => missing.value && said.value?.reason === 'suggestion_gone')
const others = computed(() => said.value?.others ?? [])
const name = computed(() => suggestion.value?.base.title)
useHead({ title: () => `Suggested changes${name.value ? ` · ${name.value}` : ''} · ${ws.value.name} · Orbit` })

// Attention counts what's still waiting: asked again the moment this one is resolved here, or found already gone.
const attention = useAttention()
if (import.meta.client) watch(missing, (is) => { if (is) void attention.refresh(ws.value.id, 'resolved') }, { immediate: true })
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}

async function leave() {
  void attention.refresh(ws.value.id, 'resolved')
  await navigateTo(documentPath(ws.value.id, documentId.value), { replace: true })
}
async function onSaved(_document: KnowledgeDocumentDetail) {
  clearNuxtData((key) => key.startsWith(`knowledge:${ws.value.id}`)) // the Library and every view of it are fetched afresh
  await leave()
}
</script>

<template>
  <main class="px-4 sm:px-6 sm:pt-8 lg:max-w-4xl lg:px-0 lg:pb-12" :class="suggestion ? 'focused-review pt-2 pb-3' : 'pt-6 pb-24'">
    <template v-if="suggestion">
      <FocusedContext :back="documentPath(ws.id, documentId)" back-label="Back to the document" :trail="['Knowledge', 'Suggested changes']" :title="suggestion.base.title" />
      <KnowledgeReview :key="suggestion.id" class="mt-3 sm:mt-5" :workspace-id="ws.id" :suggestion="suggestion" @saved="onSaved" @dismissed="leave" />
    </template>
    <section v-else-if="gone" class="mt-6 max-w-xl card p-8" aria-labelledby="gone" data-suggestion-gone>
      <h1 id="gone" class="text-xl font-semibold tracking-tight text-slate-900">This suggestion isn’t waiting any more</h1>
      <p class="mt-2 text-pretty text-slate-500">It was saved, dismissed or replaced by a newer one.</p>
      <p v-for="o in others" :key="o.id" class="mt-3"><NuxtLink :to="suggestionPath(ws.id, documentId, o.id)" class="link" data-open-waiting>Open {{ o.suggestedBy }}’s suggestion that’s waiting</NuxtLink></p>
      <p class="mt-3"><NuxtLink :to="documentPath(ws.id, documentId)" class="link">Read the document</NuxtLink></p>
    </section>
    <section v-else-if="missing" class="mt-6 max-w-xl card p-8" aria-labelledby="not-found" data-document-not-found>
      <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This suggestion isn’t here</h1>
    </section>
    <div v-else-if="error" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-suggestion-failed>
      <p class="font-medium text-slate-900">We couldn’t load this suggestion</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>
    <div v-else class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status"><Spinner /> Opening…</div>
  </main>
</template>
