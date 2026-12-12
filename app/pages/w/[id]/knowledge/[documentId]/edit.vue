<script setup lang="ts">
// Writing a new revision of a Knowledge document, from its current one (KnowledgeEditor). Fetched once,
// fresh: what's edited here is the revision current when the page opened, and Save says so, so a newer
// revision saved meanwhile is never written over. Only the owner and stewards may (`mayEdit`).
import type { KnowledgeDocumentDetail } from '~~/server/utils/knowledge'
import { statusOf } from '~/definitions/library'
import KnowledgeEditor from '~/knowledge/KnowledgeEditor.vue'
import { documentPath } from '~/knowledge/library'

const { workspace: ws } = useCurrentWorkspace()
const route = useRoute()
const back = computed(() => workspaceBack(route.path, ws.value.id))
const account = useAccount()
const documentId = String(route.params.documentId)

const { data: doc, pending, error, refresh } = useFetch<KnowledgeDocumentDetail>(() => `/api/workspaces/${ws.value.id}/knowledge/${documentId}`, {
  key: `knowledge:${ws.value.id}:${documentId}:edit`,
  watch: false,
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
useHead({ title: () => `Edit ${doc.value?.current.title ?? 'document'} · ${ws.value.name} · Orbit` })
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-4xl lg:px-0 lg:pb-12">
    <BackLink v-if="back" v-bind="back" class="mb-4 lg:hidden" />

    <div v-if="!doc && pending" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner />
      Loading…
    </div>

    <section v-else-if="statusOf(error) === 404" class="mt-6 max-w-xl card p-8" aria-labelledby="not-found" data-document-not-found>
      <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This document isn’t here</h1>
      <p class="mt-2 text-slate-500">It isn’t one of {{ ws.name }}’s documents.</p>
    </section>

    <div v-else-if="!doc" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-document-failed>
      <p class="font-medium text-slate-900">We couldn’t load this document</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <section v-else-if="!doc.mayEdit" class="mt-6 max-w-xl card p-8" aria-labelledby="not-yours" data-may-not-edit>
      <h1 id="not-yours" class="text-xl font-semibold tracking-tight text-slate-900">Only the owner and stewards write Knowledge here</h1>
      <p class="mt-2 text-slate-500"><NuxtLink :to="documentPath(ws.id, doc.id)" class="link">Read {{ doc.current.title }}</NuxtLink></p>
    </section>

    <template v-else>
      <h1 class="page-title text-balance [overflow-wrap:anywhere]">Edit {{ doc.current.title }}</h1>
      <p class="mt-1 text-sm text-slate-500">Saving makes a new revision. Every earlier revision stays as it was.</p>
      <KnowledgeEditor :key="doc.id" class="mt-6" :workspace-id="ws.id" :document="doc" />
    </template>
  </main>
</template>
