<script setup lang="ts">
// A draft of a Definition's next version, on the Definition's own page: an exact copy of the latest
// published version to change with the ModelBuilder, what changes from it, and Save as the next
// version. It's plainly a draft, never shown as published: nothing is until the server has made it.
//
// Each draft is its own (the page mounts this anew for each), with the same protection as making a
// new Definition (leaving.ts): leaving the page, Back, going to another version or Definition, a
// reload, closing the tab and signing out all ask first when there are changes; a Save that's with
// the server holds them; a refused Save keeps the draft exactly as written. Discard draft asks too.
import { staleWords } from '#shared/features/definitionVersions'
import type { DefinitionDetail, DefinitionVersionView } from '~~/server/utils/definitions'
import type { Catalogue } from './catalogue'
import DiscardDialog from './DiscardDialog.vue'
import { type Draft, changeWords } from './draft'
import { createLeaveGuard } from './leaving'
import { versionPath } from './library'
import ModelBuilder from './ModelBuilder.vue'
import { createVersionEditor } from './versionEditor'

const props = defineProps<{ workspaceId: string; definitionId: string; base: DefinitionVersionView; catalogue: Catalogue }>()
const emit = defineEmits<{
  /** The server made the version: here it is, with every version. */
  saved: [DefinitionDetail]
  /** Discarded (or never changed): back to the published version. */
  close: []
  /** Another version was published meanwhile: what's known should be refreshed. */
  stale: []
  /** Discarded, to start a new draft from the latest version. */
  restart: []
  /** The draft as it is now: for the Preview to try, never sent from there. */
  draft: [Draft]
}>()

const editor = createVersionEditor({
  base: props.base,
  context: () => props.catalogue.context,
  publish: (request) => $fetch(`/api/workspaces/${props.workspaceId}/definitions/${props.definitionId}/versions`, { method: 'POST', body: request }),
})
const { base, draft, nextNumber, saving, stale, changes, reordered, unchanged, shown, ready } = editor

const guard = createLeaveGuard(() => ({ dirty: editor.dirty.value, saving: saving.value, saved: !!editor.saved.value }))
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
// Another version or another Definition is this same page: leaving the draft all the same.
onBeforeRouteUpdate(async () => {
  const leave = await guard.beforeLeave()
  if (leave) emit('close')
  return leave
})
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
const heading = useTemplateRef<HTMLElement>('heading')
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave) // asks before the session ends, not after
  heading.value?.focus()
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut()
})
watch(saving, (now) => { if (!now) held.value = false })
watch(draft, (now) => emit('draft', now), { immediate: true })

async function discard() {
  if (await guard.beforeLeave()) emit('close')
}
async function startOver() {
  if (await guard.beforeLeave()) emit('restart')
}
async function save() {
  const made = await editor.submit()
  if (made) return emit('saved', made)
  if (stale.value !== null) emit('stale')
  nextTick(() => document.getElementById(stale.value !== null ? 'version-stale' : 'save-problems')?.focus())
}
const latestHref = computed(() => versionPath(props.workspaceId, props.definitionId, stale.value ?? base.version))
</script>

<template>
  <form class="animate-rise mt-6 rounded-3xl border border-dashed border-amber-300 bg-white p-6 shadow-sm sm:p-8" aria-labelledby="draft-title" novalidate data-version-draft @submit.prevent="save">
    <span class="inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200" data-draft-badge>Draft · not published</span>
    <h2 id="draft-title" ref="heading" tabindex="-1" class="mt-3 text-xl font-semibold tracking-tight text-slate-900 focus:outline-none">Draft of version {{ nextNumber }}</h2>
    <p class="mt-1 text-sm text-pretty text-slate-500" data-draft-base>
      From version {{ base.version }}, the latest. Nothing is published until it’s saved.
    </p>

    <ModelBuilder class="mt-6" :draft="draft" id-prefix="next-version" :catalogue="catalogue" :workspace-id="workspaceId" @update:draft="editor.setDraft($event)" />

    <section class="mt-6 rounded-2xl bg-slate-50 px-4 py-3 text-sm ring-1 ring-slate-200/70" aria-labelledby="changes-title" data-version-changes>
      <h3 id="changes-title" class="font-semibold text-slate-900">What changes from version {{ base.version }}</h3>
      <p v-if="unchanged" class="mt-1 text-slate-500" data-no-changes>
        <template v-if="reordered">Only the order has changed. Order is for people: it doesn’t change the contract, so there’s nothing to publish yet.</template>
        <template v-else>Nothing yet, so there’s nothing to publish. Add, remove or rename a property, change its type, or whether it’s required, to make version {{ nextNumber }}.</template>
      </p>
      <ul v-else class="mt-1 list-disc pl-5 text-slate-700">
        <li v-for="(c, i) in changes" :key="i" data-change>{{ changeWords(c, catalogue.label) }}</li>
      </ul>
      <p v-if="!unchanged" class="mt-2 text-xs text-slate-500">
        Whatever uses version {{ base.version }} keeps using it: nothing moves to version {{ nextNumber }} by itself.
      </p>
    </section>

    <div v-if="stale !== null" id="version-stale" tabindex="-1" class="mt-6 rounded-2xl bg-amber-50/70 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200 outline-none" role="alert" data-version-stale>
      <p class="font-medium">Version {{ stale }} has been published meanwhile</p>
      <p class="mt-1">{{ staleWords(base.version, stale) }}</p>
      <p class="mt-1">To make the next version, start a new draft from version {{ stale }}. <a :href="latestHref" target="_blank" rel="noopener" class="link">Look at version {{ stale }}</a> (opens in a new tab).</p>
      <button type="button" class="link mt-2" data-start-over @click="startOver">Start a new draft from version {{ stale }}</button>
    </div>

    <div v-else-if="shown.length" id="save-problems" tabindex="-1" class="mt-6 rounded-2xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" aria-live="polite" data-save-problems>
      <p class="font-medium">Before it can be saved</p>
      <ul class="mt-1 list-disc pl-5">
        <li v-for="p in shown" :key="p">{{ p }}</li>
      </ul>
    </div>

    <div class="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-5">
      <p v-if="held && saving" class="mr-auto text-sm text-slate-500" role="status" data-still-saving>Still saving. You can leave once Orbit has answered.</p>
      <button type="button" class="link text-sm" data-discard-draft @click="discard">Discard draft</button>
      <button type="submit" class="btn-primary" :disabled="!ready" data-save-version :aria-busy="saving">
        <Spinner v-if="saving" />
        {{ saving ? 'Saving…' : `Save as version ${nextNumber}` }}
      </button>
    </div>

    <DiscardDialog
      :open="asking"
      :title="`Discard the draft of version ${nextNumber}?`"
      :text="`It hasn’t been published. Every existing version stays exactly as it is; discarding loses only this draft’s changes.`"
      confirm="Discard draft"
      @stay="guard.answer(false)"
      @discard="guard.answer(true)"
    />
  </form>
</template>
