<script setup lang="ts">
// One Definition, as it is: its name, and its version with every property (what it holds, and
// whether it's required). Versions never change, so there's nothing to edit here. A Definition that
// isn't in this workspace is simply not found; loading and failure are said as what they are.
import type { FieldType } from '#shared/features/definitions'
import type { DefinitionDetail } from '~~/server/utils/definitions'
import { typeWords } from '~/definitions/draft'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import NameText from '~/definitions/NameText.vue'
import { libraryPath, propertyCount, statusOf } from '~/definitions/library'

const { workspace: ws } = useCurrentWorkspace()
const route = useRoute()
const account = useAccount()
const id = computed(() => String(route.params.definitionId))

const { data: definition, pending, error, refresh } = useFetch<DefinitionDetail>(() => `/api/workspaces/${ws.value.id}/definitions/${id.value}`, {
  key: () => `definition:${ws.value.id}:${id.value}`,
  lazy: true,
})
watch(error, (e) => {
  if (statusOf(e) === 401) {
    account.value = null
    showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
  }
})
const notFound = computed(() => statusOf(error.value) === 404)
const latest = computed(() => definition.value?.versions.at(-1) ?? null)
useHead({ title: () => `${definition.value?.name ?? 'Definition'} · ${ws.value.name} · Orbit` })
const retrying = ref(false)
async function retry() {
  retrying.value = true
  await refresh()
  retrying.value = false
}
</script>

<template>
  <main class="mx-auto max-w-2xl px-4 pt-10 pb-20 sm:px-6 sm:pt-14">
    <NuxtLink :to="libraryPath(ws.id)" class="link text-sm">‹ Definitions</NuxtLink>

    <div v-if="!definition && pending" class="mt-6 flex items-center gap-2 text-sm text-slate-500" role="status">
      <Spinner />
      Loading…
    </div>

    <section v-else-if="notFound" class="mt-6 rounded-3xl border border-slate-200/80 bg-white p-8 shadow-sm" aria-labelledby="not-found" data-definition-not-found>
      <h1 id="not-found" class="text-xl font-semibold tracking-tight text-slate-900">This Definition isn’t here</h1>
      <p class="mt-2 text-slate-500">It isn’t one of {{ ws.name }}’s Definitions.</p>
    </section>

    <div v-else-if="!definition || !latest" class="mt-6 rounded-2xl bg-white px-5 py-4 ring-1 ring-slate-200/70" role="alert" data-definition-failed>
      <p class="font-medium text-slate-900">We couldn’t load this Definition</p>
      <p class="mt-1 text-sm text-slate-500">Nothing was changed.</p>
      <button type="button" :disabled="retrying" class="link mt-3 text-sm" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button>
    </div>

    <section v-else class="animate-rise mt-6 rounded-3xl border border-slate-200/80 bg-white p-6 shadow-sm sm:p-8" aria-labelledby="definition-name" data-definition-detail>
      <div class="flex items-start gap-3">
        <span class="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-600">
          <DefinitionsIcon name="definition" class="size-5" />
        </span>
        <div class="min-w-0">
          <h1 id="definition-name" class="text-2xl font-semibold tracking-tight [overflow-wrap:anywhere] text-slate-900">{{ definition.name }}</h1>
          <p class="mt-1 text-sm text-slate-500" data-definition-version>Version {{ latest.version }} · {{ propertyCount(latest.fields.length) }}</p>
        </div>
      </div>

      <h2 class="mt-8 text-xs font-medium text-slate-500">Properties</h2>
      <ul class="mt-2 flex flex-col divide-y divide-slate-100 rounded-2xl ring-1 ring-slate-200/80" data-definition-properties>
        <li v-for="f in latest.fields" :key="f.name" class="flex items-center gap-3 px-4 py-3" :data-property="f.name">
          <span class="grid size-7 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600">
            <DefinitionsIcon :name="f.type as FieldType" class="size-4" />
          </span>
          <span class="min-w-0 flex-1 font-mono text-sm [overflow-wrap:anywhere] text-slate-900"><NameText :name="f.name" /></span>
          <span class="hidden shrink-0 text-xs text-slate-500 sm:inline">{{ typeWords[f.type] }}</span>
          <span class="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium" :class="f.optional ? 'bg-slate-100 text-slate-500' : 'bg-accent-50 text-accent-700'">{{ f.optional ? 'Optional' : 'Required' }}</span>
        </li>
      </ul>
      <p class="mt-4 text-sm text-pretty text-slate-500">A version never changes: whatever relies on version {{ latest.version }} can always rely on exactly this.</p>
    </section>
  </main>
</template>
