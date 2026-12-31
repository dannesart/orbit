<!--
  Writing a Knowledge document (editor.ts): a new one, or a new revision of `document`. Plain Markdown in
  a text area, with a Preview that renders it as readers will see it (the same safe renderer) without
  touching what's written. Save and Revert are explicit; nothing saves by itself.

  Two views of one document (Layout & Actions, #102): Content, the text, with as much of the window as
  there is; and Details, its title, description, icon and colour. They share one unsaved state and one
  set of actions (PageActions: Revert, Cancel, Save, and what a save answered), kept in reach however
  long the text is. Switching views changes nothing.

  Unsaved work is never lost by accident: leaving asks first (DiscardDialog, leaving.ts), and so do a
  reload, closing the tab and signing out. While a Save is with the server, the page stays. Revert asks
  before it drops anything. If someone else saved a newer revision meanwhile, the save is refused and
  every edit stays here: the person can open the newer revision in a new tab, keep editing their own
  text, or load the latest in its place (asked first, since it replaces their changes).
-->
<script setup lang="ts">
import type { Appearance } from '#shared/features/definitionAppearance'
import {
  KNOWLEDGE_DESCRIPTION_MAX, KNOWLEDGE_TITLE_MAX, knowledgeContentProblem, knowledgeDescriptionProblem, knowledgeTitleProblem,
} from '#shared/features/knowledge'
import AppearancePicker from '~/definitions/AppearancePicker.vue'
import KnowledgeTile from './KnowledgeTile.vue'
import type { KnowledgeDocumentDetail } from '~~/server/utils/knowledge'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import { statusOf } from '~/definitions/library'
import { type KnowledgeRequest, type KnowledgeSaved, createKnowledgeEditor } from './editor'
import { documentPath, knowledgePath } from './library'
import { renderMarkdown } from '#shared/features/knowledgeMarkdown'

const props = defineProps<{ workspaceId: string; document: KnowledgeDocumentDetail | null }>()

const editor = createKnowledgeEditor({
  base: props.document?.current ?? null,
  appearance: props.document?.appearance ?? null,
  setAppearance: (appearance) => $fetch<KnowledgeSaved>(`/api/workspaces/${props.workspaceId}/knowledge/${props.document!.id}`, { method: 'PATCH', body: { appearance } }),
  save: (request: KnowledgeRequest): Promise<KnowledgeSaved> => props.document
    ? $fetch<KnowledgeSaved>(`/api/workspaces/${props.workspaceId}/knowledge/${props.document.id}/revisions`, { method: 'POST', body: request })
    : $fetch<KnowledgeDocumentDetail>(`/api/workspaces/${props.workspaceId}/knowledge`, { method: 'POST', body: request }).then((document) => ({ changed: true, document })),
})
const { base, title, description, content, saving, stale, dirty, shown, canSave, appearance, appearanceChanged, contentChanged } = editor

// --- Its icon and colour: the Definitions' picker; the neutral book until someone chooses ---
const choosingLook = ref(!!props.document?.appearance)
/** Where the picker starts while it has none: a document, in neutral slate (nothing is chosen until a pick). */
const lookStart: Appearance = { icon: 'document', color: 'slate' }

// --- Content or Details: two views of one unsaved document, one Save ---
// An existing document opens on its Content, what's usually changed; a new one on its Details, since it
// can't be saved without a title. Switching never loses anything: both stay as they are, unsaved,
// until Save or Revert. A view with something to fix says so on its tab, wherever the person is.
type Panel = 'content' | 'details'
const panel = ref<Panel>(props.document ? 'content' : 'details')
const PANELS: { key: Panel; label: string }[] = [{ key: 'content', label: 'Content' }, { key: 'details', label: 'Details' }]
const flagged = (...problems: (string | null | undefined)[]) => problems.some((p) => !!p && shown.value.includes(p))
const toFix = computed<Record<Panel, boolean>>(() => ({
  content: flagged(knowledgeContentProblem(content.value)),
  details: flagged(knowledgeTitleProblem(title.value), knowledgeDescriptionProblem(description.value)),
}))
const panels = useTemplateRef<HTMLElement>('panels')
function onPanelKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  panel.value = panel.value === 'content' ? 'details' : 'content'
  nextTick(() => panels.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}

// --- The text has the room it needs: at least the window's, and it grows with what's written, so the
// page scrolls (the actions stay in reach) rather than a box inside it ---
// Where the browser can (field-sizing), it sizes the text itself, and keeps the caret in view as it
// grows. Elsewhere it's fitted here; writing at the end, the end is kept above the actions.
const writing = useTemplateRef<HTMLTextAreaElement>('writing')
function fit() {
  const el = writing.value
  if (!el || !el.offsetParent) return // hidden (Details or Preview): fitted when it's shown again
  if (CSS.supports('field-sizing', 'content')) return
  const keep = window.scrollY
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  window.scrollTo({ top: keep })
  if (document.activeElement === el && el.selectionEnd === el.value.length) {
    const room = window.innerHeight - parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom || '0')
    const below = el.getBoundingClientRect().bottom - room
    if (below > 0) window.scrollBy({ top: below })
  }
}
onMounted(() => {
  fit()
  window.addEventListener('resize', fit)
})
onBeforeUnmount(() => window.removeEventListener('resize', fit))

// --- Write or Preview: the same text either way ---
type Mode = 'write' | 'preview'
const mode = ref<Mode>('write')
const MODES: { key: Mode; label: string }[] = [{ key: 'write', label: 'Write' }, { key: 'preview', label: 'Preview' }]
const preview = computed(() => (mode.value === 'preview' ? renderMarkdown(content.value) : ''))
// The text is fitted again when it's typed, reverted or replaced by the latest, or shown again after Details or Preview.
watch([content, panel, mode], () => nextTick(fit), { flush: 'post' })
const modes = useTemplateRef<HTMLElement>('modes')
function onModeKey(event: KeyboardEvent) {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
  mode.value = mode.value === 'write' ? 'preview' : 'write'
  nextTick(() => modes.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}

// --- Leaving, reloading and signing out ask before unsaved work is lost ---
const guard = createLeaveGuard(() => ({ dirty: dirty.value, saving: saving.value, saved: !!editor.saved.value }))
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut()
})
watch(saving, (now) => { if (!now) held.value = false })

const cancelTo = computed(() => (props.document ? documentPath(props.workspaceId, props.document.id) : knowledgePath(props.workspaceId)))

async function save() {
  const answer = await editor.submit()
  if (!answer) {
    if (shown.value.length) nextTick(() => document.getElementById('knowledge-problems')?.focus())
    return
  }
  // The Library and every view of this document are fetched afresh.
  clearNuxtData((key) => key.startsWith(`knowledge:${props.workspaceId}`))
  await navigateTo(documentPath(props.workspaceId, answer.document.id))
}

// Revert asks first: it drops every edit since the revision being edited.
const confirmingRevert = ref(false)
function revert() {
  confirmingRevert.value = false
  editor.revert()
  guard.rearm()
}

// A stale save: load the latest in place of these edits (asked first), or keep them.
const confirmingLatest = ref(false)
const loadingLatest = ref(false)
const latestProblem = ref('')
async function loadLatest() {
  confirmingLatest.value = false
  if (!props.document) return
  loadingLatest.value = true
  latestProblem.value = ''
  try {
    const latest = await $fetch<KnowledgeDocumentDetail>(`/api/workspaces/${props.workspaceId}/knowledge/${props.document.id}`)
    editor.rebase(latest.current)
    guard.rearm()
  } catch (error) {
    latestProblem.value = statusOf(error) === 404 ? 'This document can’t be found any more.' : 'The latest revision couldn’t be loaded. Your changes are still here.'
  } finally {
    loadingLatest.value = false
  }
}

const tab = 'inline-flex h-9 items-center justify-center rounded-full px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <form novalidate class="flex flex-col" data-knowledge-editor @submit.prevent="save">
    <!-- Content or Details; Write or Preview (Content only) on the same line -->
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div ref="panels" class="flex rounded-full bg-slate-200/60 p-1" role="tablist" aria-label="Document" @keydown="onPanelKey">
        <button
          v-for="p in PANELS"
          :id="`knowledge-tab-${p.key}`"
          :key="p.key"
          type="button"
          role="tab"
          :aria-selected="panel === p.key"
          :aria-controls="`knowledge-${p.key}-panel`"
          :tabindex="panel === p.key ? 0 : -1"
          :class="[tab, panel === p.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
          :data-knowledge-panel="p.key"
          @click="panel = p.key"
        >
          {{ p.label }}
          <span v-if="toFix[p.key]" class="ml-1.5 size-1.5 rounded-full bg-red-500" aria-hidden="true" data-knowledge-to-fix />
          <span v-if="toFix[p.key]" class="sr-only">(something to fix)</span>
        </button>
      </div>
      <div v-show="panel === 'content'" ref="modes" class="flex rounded-full bg-slate-100 p-1" role="tablist" aria-label="Content" @keydown="onModeKey">
        <button
          v-for="m in MODES"
          :id="`knowledge-${m.key}`"
          :key="m.key"
          type="button"
          role="tab"
          :aria-selected="mode === m.key"
          :aria-controls="`knowledge-${m.key}-panel`"
          :tabindex="mode === m.key ? 0 : -1"
          :class="[tab, mode === m.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
          :data-knowledge-mode="m.key"
          @click="mode = m.key"
        >
          {{ m.label }}
        </button>
      </div>
    </div>

    <!-- Content: as much of the window as there is to give it -->
    <div v-show="panel === 'content'" id="knowledge-content-panel" role="tabpanel" aria-labelledby="knowledge-tab-content" class="mt-4 card p-3 sm:p-4" data-knowledge-content-panel>
      <span id="knowledge-content-label" class="sr-only">Content</span>
      <div v-show="mode === 'write'" id="knowledge-write-panel" role="tabpanel" aria-labelledby="knowledge-write">
        <textarea
          ref="writing"
          :value="content"
          aria-labelledby="knowledge-content-label"
          aria-describedby="knowledge-markdown-hint"
          spellcheck="true"
          class="field mt-0 min-h-[max(20rem,calc(100dvh-26rem))] resize-none overflow-hidden [field-sizing:content] font-mono text-sm leading-6"
          placeholder="Write in Markdown…"
          data-knowledge-content
          @input="editor.edit({ content: ($event.target as HTMLTextAreaElement).value })"
        />
        <p id="knowledge-markdown-hint" class="mt-2 px-1 text-xs text-slate-500">
          Markdown: <code class="font-mono"># Heading</code>, <code class="font-mono">**bold**</code>, <code class="font-mono">- lists</code>, <code class="font-mono">[links](https://…)</code>, <code class="font-mono">`code`</code> and tables.
        </p>
      </div>
      <div v-show="mode === 'preview'" id="knowledge-preview-panel" role="tabpanel" aria-labelledby="knowledge-preview" class="min-h-[max(20rem,calc(100dvh-24.5rem))] rounded-2xl bg-white px-4 py-4 sm:px-6" data-knowledge-preview>
        <!-- eslint-disable-next-line vue/no-v-html -- renderMarkdown escapes all HTML and allows only safe links (knowledgeMarkdown.ts) -->
        <div v-if="content.trim()" class="knowledge-prose" v-html="preview" />
        <p v-else class="text-sm text-slate-500">Nothing to preview yet.</p>
      </div>
    </div>

    <!-- Details: what it's called, what it's about, and how it looks in the Library -->
    <div v-show="panel === 'details'" id="knowledge-details-panel" role="tabpanel" aria-labelledby="knowledge-tab-details" class="mt-4 card p-4 sm:p-8" data-knowledge-details-panel>
      <label for="knowledge-title" class="block text-sm font-medium text-slate-700">Title</label>
      <input
        id="knowledge-title"
        :value="title"
        type="text"
        :maxlength="KNOWLEDGE_TITLE_MAX"
        autocomplete="off"
        placeholder="e.g. How we onboard new employees"
        class="field"
        data-knowledge-title
        @input="editor.edit({ title: ($event.target as HTMLInputElement).value })"
      >
      <label for="knowledge-description" class="mt-5 flex items-baseline justify-between text-sm font-medium text-slate-700">
        <span>Description <span class="font-normal text-slate-400">Optional</span></span>
        <span class="text-xs font-normal text-slate-400" aria-hidden="true">{{ [...description].length }}/{{ KNOWLEDGE_DESCRIPTION_MAX }}</span>
      </label>
      <input
        id="knowledge-description"
        :value="description"
        type="text"
        :maxlength="KNOWLEDGE_DESCRIPTION_MAX"
        autocomplete="off"
        placeholder="What it’s about, in a sentence"
        class="field"
        data-knowledge-description
        @input="editor.edit({ description: ($event.target as HTMLInputElement).value })"
      >

      <!-- Icon and colour: presentation only, never part of a revision -->
      <div class="mt-5" data-knowledge-look>
        <div class="flex flex-wrap items-center gap-3">
          <span class="text-sm font-medium text-slate-700">Icon and colour <span class="font-normal text-slate-400">Optional</span></span>
          <KnowledgeTile size="sm" :appearance="appearance" />
          <button v-if="!choosingLook" type="button" class="link text-sm" data-knowledge-look-choose @click="choosingLook = true">Choose</button>
          <button v-else-if="appearance" type="button" class="link text-sm text-slate-500" data-knowledge-look-book @click="editor.setLook(null)">Use the book</button>
        </div>
        <div v-if="choosingLook" class="mt-3 rounded-2xl bg-slate-50 p-4">
          <AppearancePicker :model-value="appearance ?? lookStart" id-prefix="knowledge-look" @update:model-value="editor.setLook($event)" />
          <p class="mt-3 text-xs text-slate-500">{{ document ? 'Changing only this saves no new revision.' : 'It helps tell documents apart in the Library.' }}</p>
        </div>
      </div>
    </div>

    <!-- One set of actions for both views: the same unsaved document -->
    <PageActions>
      <template v-if="stale !== null && document" #notice>
        <div class="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="alert" data-knowledge-stale>
          <p class="font-medium">Revision {{ stale }} was saved while you were editing</p>
          <p class="mt-1">Nothing of yours was saved, and your changes are still here. Read revision {{ stale }} before deciding what to keep.</p>
          <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1">
            <a :href="documentPath(workspaceId, document.id)" target="_blank" rel="noopener" class="link" data-open-latest>Open revision {{ stale }} in a new tab</a>
            <button type="button" class="link" :disabled="loadingLatest" data-load-latest @click="confirmingLatest = true">{{ loadingLatest ? 'Loading…' : 'Replace my changes with it' }}</button>
          </div>
          <p v-if="latestProblem" class="mt-2" role="status">{{ latestProblem }}</p>
        </div>
      </template>
      <template v-else-if="shown.length" #notice>
        <div id="knowledge-problems" tabindex="-1" class="rounded-xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" role="alert" data-knowledge-problems>
          <p class="font-medium">Before it can be saved</p>
          <ul class="mt-1 list-disc pl-5">
            <li v-for="p in shown" :key="p">{{ p }}</li>
          </ul>
        </div>
      </template>
      <template #status>
        <p v-if="held && saving" role="status" data-still-saving>Still saving. You can leave once Orbit has answered.</p>
        <p v-else-if="base" class="hidden sm:block" data-knowledge-base>{{ appearanceChanged && !contentChanged ? `Only its icon and colour changed: revision ${base.revision} stays current` : `Editing revision ${base.revision}` }}</p>
      </template>
      <button type="button" class="btn-secondary" :disabled="!dirty || saving" data-knowledge-revert @click="confirmingRevert = true">Revert</button>
      <NuxtLink :to="cancelTo" class="link text-sm">Cancel</NuxtLink>
      <button type="submit" class="btn-primary" :disabled="!canSave" :aria-busy="saving" data-knowledge-save>
        <Spinner v-if="saving" />
        {{ saving ? 'Saving…' : document ? 'Save' : 'Create document' }}
      </button>
    </PageActions>

    <DiscardDialog
      :open="asking"
      :title="document ? 'Discard your changes?' : 'Discard this new document?'"
      :text="document ? 'They haven’t been saved. Discarding them keeps the document as it was.' : 'It hasn’t been saved. Discarding it loses everything written here.'"
      @stay="guard.answer(false)"
      @discard="guard.answer(true)"
    />
    <DiscardDialog
      :open="confirmingRevert"
      :title="document ? 'Revert your changes?' : 'Clear this new document?'"
      :text="document ? `Everything changed since revision ${base?.revision} is removed here. Nothing saved is touched.` : 'Everything written here is removed.'"
      :confirm="document ? 'Revert' : 'Clear'"
      @stay="confirmingRevert = false"
      @discard="revert"
    />
    <DiscardDialog
      :open="confirmingLatest"
      :title="`Replace your changes with revision ${stale}?`"
      :text="`Your unsaved changes here are replaced by revision ${stale}. Copy anything you want to keep first.`"
      confirm="Replace"
      @stay="confirmingLatest = false"
      @discard="loadLatest"
    />
  </form>
</template>
