<script setup lang="ts">
// Writing a new Knowledge document: its first revision (KnowledgeEditor). Only the owner and stewards
// may (the server's `mayEdit`, from the Library itself); everyone else is told so, and where to read.
import type { KnowledgeLibrary } from '~~/server/utils/knowledge'
import { statusOf } from '~/definitions/library'
import KnowledgeEditor from '~/knowledge/KnowledgeEditor.vue'
import { knowledgeKey, knowledgePath } from '~/knowledge/library'

const { workspace: ws } = useCurrentWorkspace()
const back = computed(() => workspaceBack(useRoute().path, ws.value.id))
useHead({ title: () => `New document · ${ws.value.name} · Orbit` })
const account = useAccount()

const { data: library, pending, error, refresh } = useFetch<KnowledgeLibrary>(() => `/api/workspaces/${ws.value.id}/knowledge`, {
  key: knowledgeKey(ws.value.id),
  lazy: true,
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  } else if (statusOf(e) === 404) {
    showError({ statusCode: 404, statusMessage: 'Workspace not found', fatal: true })
  }
})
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

    <div v-if="!library && pending" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner />
      Loading…
    </div>

    <div v-else-if="!library" class="mt-6 max-w-xl rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-new-failed>
      <p class="font-medium text-slate-900">We couldn’t reach this workspace’s Knowledge</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <section v-else-if="!library.mayEdit" class="mt-6 max-w-xl card p-8" aria-labelledby="not-yours" data-may-not-edit>
      <h1 id="not-yours" class="text-xl font-semibold tracking-tight text-slate-900">Only the owner and stewards write Knowledge here</h1>
      <p class="mt-2 text-slate-500">You can read every document in {{ ws.name }} in <NuxtLink :to="knowledgePath(ws.id)" class="link">Knowledge</NuxtLink>.</p>
    </section>

    <template v-else>
      <h1 class="page-title">New document</h1>
      <p class="mt-1 text-sm text-slate-500">Saving it makes revision 1.</p>
      <KnowledgeEditor class="mt-6" :workspace-id="ws.id" :document="null" />
    </template>
  </main>
</template>
