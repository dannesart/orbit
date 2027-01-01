<!--
  Reviewing a suggested revision of a Knowledge document (review.ts): what an assistant suggested to the person,
  for them to keep, change, put back or dismiss. docs/domain/knowledge.md, Suggested changes.

  Three views of one working text: Changes (the document as it would read, each change beside the original, with
  one quiet action to reject it, and then to undo that), Edit (its title, description and Markdown) and Preview (as readers would see it). Switching
  changes nothing. What Changes shows is always what saving would change.

  Saving makes an ordinary revision, the person's own, and says beforehand that members will see which
  assistant contributed. Orbit never says a change was reviewed: only what was saved. When it can't be saved any more, that's
  said, the text stays to read and copy, and Dismiss remains. Leaving asks first when there's something to lose.
-->
<script setup lang="ts">
import { KNOWLEDGE_DESCRIPTION_MAX, KNOWLEDGE_TITLE_MAX } from '#shared/features/knowledge'
import { renderMarkdown } from '#shared/features/knowledgeMarkdown'
import { ASSISTANT_CATALOGUE } from '~/utils/assistantConnections'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import type { KnowledgeDocumentDetail } from '~~/server/utils/knowledge'
import type { KnowledgeSuggestionDetail } from '~~/server/utils/knowledgeSuggestions'
import KnowledgeParts from './KnowledgeParts.vue'
import { useChangeSteps } from './changeSteps'
import { changeCount, documentPath, momentOf, revisionPath, suggestionPath } from './library'
import { REJECTED, RESTORED, type ReviewLine, UNDO_REJECTION, changeAction, closedWords, createKnowledgeReview } from './review'

const props = defineProps<{ workspaceId: string; suggestion: KnowledgeSuggestionDetail }>()
const emit = defineEmits<{ saved: [document: KnowledgeDocumentDetail]; dismissed: [] }>()

const s = toRaw(props.suggestion)
const document_ = `/api/workspaces/${props.workspaceId}/knowledge/${s.documentId}`
const url = `${document_}/suggestions/${s.id}`
const review = createKnowledgeReview({
  suggestion: s,
  save: (body) => $fetch<{ document: KnowledgeDocumentDetail }>(`${url}/save`, { method: 'POST', body }),
  dismiss: () => $fetch(url as string, { method: 'DELETE' }),
  look: () => $fetch<KnowledgeSuggestionDetail>(url),
  read: () => $fetch<KnowledgeDocumentDetail>(document_),
})
const { title, description, content, lines, compared, segments, count, unchanged, dirty, shown, busy, saving, dismissing, saved, dismissed, closed, said, stuck, open, canSave } = review
/** How much is suggested, as it was made: before anything is changed here. */
const suggested = count.value !== null ? changeCount(count.value) : compared.value.kind === 'rewritten' ? 'rewriting most of this' : 'many changes'
const by = s.suggestedBy
const ATTRIBUTION = `Members will see you as the author and ${by} as the contributor.`
const logo = ASSISTANT_CATALOGUE.find((a) => a.name === by)?.key ?? ''
const closing = computed(() => closed.value && closedWords(closed.value, s.baseRevision))

// --- About the suggestion: good to know, but not needed to decide ---
const informing = ref(false)
const information = useTemplateRef<HTMLElement>('information')
const informer = useTemplateRef<HTMLButtonElement>('informer')
function onInformationKey(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !informing.value) return
  event.preventDefault()
  informing.value = false
  informer.value?.focus()
}
/** A click elsewhere, or focus moving on, closes it. */
function onElsewhere(event: Event) {
  const to = event instanceof FocusEvent ? event.relatedTarget : event.target
  if (to && !information.value?.contains(to as Node)) informing.value = false
}

// --- Changes, Edit or Preview: the same text ---
type View = 'changes' | 'edit' | 'preview'
const view = ref<View>('changes')
const VIEWS = computed<{ key: View; label: string }[]>(() => [{ key: 'changes', label: 'Changes' }, { key: 'edit', label: closed.value ? 'Text' : 'Edit' }, { key: 'preview', label: 'Preview' }])
const views = useTemplateRef<HTMLElement>('views')
function onViewKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  const keys = VIEWS.value.map((v) => v.key)
  view.value = keys[(keys.indexOf(view.value) + step + keys.length) % keys.length]!
  nextTick(() => views.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}
const preview = computed(() => (content.value.trim() ? renderMarkdown(content.value) : ''))

// --- From change to change; and focus kept where something was put back or undone ---
const root = useTemplateRef<HTMLElement>('root')
const { at, between, announced, show, stand, forget } = useChangeSteps(root)
/** To the button that reverses what was just done: focus, and the position where it stands. */
const goTo = (selector: string) => nextTick(() => {
  const button = root.value?.querySelector<HTMLElement>(selector)
  button?.focus()
  const place = button?.closest<HTMLElement>('[data-change], [data-kept]')
  if (place) stand(place)
})
function step(direction: 'next' | 'previous') {
  said.value = ''
  show(direction)
}
watch(view, () => {
  forget()
  said.value = ''
})
const contentAction = (parts: readonly { kind: 'removed' | 'added' | 'before' | 'after' }[]) => changeAction(parts.map((p) => p.kind))
const lineAction = (line: { before: readonly unknown[]; after: readonly unknown[] }) => changeAction([...(line.before.length ? ['before' as const] : []), ...(line.after.length ? ['after' as const] : [])])
function putBack(own: number) {
  const id = review.putBack(own)
  if (id === null) return
  forget()
  goTo(`[data-undo="${id}"]`)
}
function undo(id: number, own: number) {
  if (!review.undo(id)) return
  forget()
  goTo(`[data-put-back="${own}"]`)
}
function putBackLine(key: ReviewLine) {
  review.putBackLine(key)
  forget()
  goTo(`[data-undo="${key}"]`)
}
function undoLine(key: ReviewLine) {
  review.undoLine(key)
  forget()
  goTo(`[data-put-back="${key}"]`)
}
/** How many of the content's changes come before segment `i`: where one undone there will be. */
const ownBefore = (i: number) => segments.value.slice(0, i).filter((x) => x.kind === 'change').length
/** A changed line's place among the changes. */
const lineNumber = (i: number) => lines.value.slice(0, i).filter((l) => !l.kept).length

// --- Text to copy, once it can't be saved ---
const writing = useTemplateRef<HTMLTextAreaElement>('writing')
const copied = ref('')
async function copy() {
  try {
    await navigator.clipboard.writeText(content.value)
    copied.value = 'Copied'
  } catch {
    writing.value?.select()
    copied.value = 'Selected: copy it with your keyboard'
  }
}
// Sized as the editor's is where the browser can't do it itself (KnowledgeEditor.vue).
function fit() {
  const el = writing.value
  if (!el || !el.offsetParent || CSS.supports('field-sizing', 'content')) return
  const keep = window.scrollY
  el.style.height = 'auto'
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  window.scrollTo({ top: keep })
}
watch([content, view], () => nextTick(fit), { flush: 'post' })

// --- Leaving, reloading and signing out ask before what was changed here is lost ---
const guard = createLeaveGuard(() => ({ dirty: dirty.value, saving: saving.value, saved: !!saved.value || dismissed.value }))
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
onBeforeRouteUpdate((to, from) => (to.path === from.path ? true : guard.beforeLeave())) // to another suggestion: the same page
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
// Back from another tab or the assistant: how the suggestion stands now.
const onReturn = () => { if (document.visibilityState === 'visible') void review.check() }
let stopAskingAtSignOut = () => {}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  document.addEventListener('visibilitychange', onReturn)
  window.addEventListener('focus', onReturn)
  document.addEventListener('click', onElsewhere)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  document.removeEventListener('visibilitychange', onReturn)
  window.removeEventListener('focus', onReturn)
  document.removeEventListener('click', onElsewhere)
  stopAskingAtSignOut()
})
watch(saving, (now) => { if (!now) held.value = false })
// Closed while being reviewed elsewhere: Attention counts what's still waiting.
const attention = useAttention()
watch(() => closed.value?.kind, (kind) => { if (kind) void attention.refresh(props.workspaceId, 'resolved') })

async function save() {
  const document = await review.submit()
  if (document) emit('saved', document)
  else if (shown.value.length) nextTick(() => root.value?.querySelector<HTMLElement>('[data-review-problems]')?.focus())
}
const confirmingDismiss = ref(false)
async function dismiss() {
  confirmingDismiss.value = false
  if (await review.dismiss()) emit('dismissed')
}

const tab = 'inline-flex h-9 items-center justify-center rounded-full px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <form ref="root" novalidate class="flex flex-col" data-knowledge-review @submit.prevent="save">
    <!-- Who suggests what, and why; the rest under the information button -->
    <section class="flex items-start gap-2.5 rounded-2xl bg-accent-50/60 px-3 py-2.5 ring-1 ring-accent-100 sm:px-4" aria-label="The suggestion" data-review-about>
      <AssistantLogo :assistant="logo" :name="by" small class="mt-0.5" />
      <div class="min-w-0 flex-1 text-sm">
        <div ref="information" class="relative flex items-center gap-1" @keydown="onInformationKey" @focusout="onElsewhere">
          <p class="min-w-0 py-1 font-medium text-pretty text-slate-900" data-review-count>{{ by }} suggests {{ suggested }}</p>
          <button
            ref="informer"
            type="button"
            class="btn-icon btn-sm tap-target relative -my-1"
            aria-label="About this suggestion"
            title="About this suggestion"
            :aria-expanded="informing"
            aria-controls="review-information"
            data-review-info
            @click="informing = !informing"
          ><DefinitionsIcon name="info" class="size-4" /></button>
          <div v-show="informing" id="review-information" class="absolute top-full left-0 z-10 mt-1 w-88 max-w-full surface-menu px-4 py-3 text-slate-600" data-review-information>
            <p>Suggested {{ momentOf(s.suggestedAt) }}, for revision {{ s.baseRevision }}.</p>
            <p class="mt-1.5 text-pretty">Only you can see this suggestion and its reason.</p>
          </div>
        </div>
        <p class="whitespace-pre-line text-pretty [overflow-wrap:anywhere] text-slate-600" data-review-reason><span class="sr-only">{{ by }}’s reason: </span>{{ s.reason }}</p>
        <p v-if="s.others.length" class="mt-1 flex flex-wrap gap-x-4">
          <NuxtLink v-for="o in s.others" :key="o.id" :to="suggestionPath(workspaceId, s.documentId, o.id)" class="link py-1" data-review-other>See {{ o.suggestedBy }}’s suggestion</NuxtLink>
        </p>
      </div>
    </section>

    <!-- It can't be saved any more: what happened, and what's still possible -->
    <div v-if="closed && closing" class="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="alert" :data-review-closed="closed.kind">
      <p class="font-medium">{{ closing.title }}</p>
      <p class="mt-0.5 text-pretty">{{ closing.text }}</p>
      <p v-if="closed.kind !== 'may_not'" class="mt-1.5 flex flex-wrap gap-x-4 gap-y-1">
        <NuxtLink v-if="closed.kind === 'replaced'" :to="suggestionPath(workspaceId, s.documentId, closed.by.id)" class="link" data-open-newer>Open the newer one</NuxtLink>
        <a v-else :href="documentPath(workspaceId, s.documentId)" target="_blank" rel="noopener" class="link">Read the document<span class="sr-only"> in a new tab</span></a>
      </p>
    </div>

    <div ref="views" class="mt-4 flex self-start rounded-full sm:mt-6 bg-slate-200/60 p-1" role="tablist" aria-label="The document" @keydown="onViewKey">
      <button
        v-for="v in VIEWS"
        :id="`review-tab-${v.key}`"
        :key="v.key"
        type="button"
        role="tab"
        :aria-selected="view === v.key"
        :aria-controls="`review-${v.key}-panel`"
        :tabindex="view === v.key ? 0 : -1"
        :class="[tab, view === v.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
        :data-review-view="v.key"
        @click="view = v.key"
      >{{ v.label }}</button>
    </div>

    <!-- Changes: the document as it would read, each change beside the original -->
    <div v-if="view === 'changes'" id="review-changes-panel" role="tabpanel" aria-labelledby="review-tab-changes" class="mt-3 card px-5 py-6 sm:mt-4 sm:px-10 sm:py-10" data-review-changes>
      <template v-for="(l, i) in lines" :key="l.key">
        <div v-if="l.kept" class="knowledge-kept" data-kept>
          <button v-if="!closed" type="button" class="btn-icon btn-sm knowledge-action tap-target" :disabled="busy" :aria-label="`${UNDO_REJECTION}: ${l.name.toLowerCase()}`" :data-tip="UNDO_REJECTION" :data-undo="l.key" @click="undoLine(l.key)"><DefinitionsIcon name="redo" class="size-4" /></button>
          <p class="knowledge-kept-said">{{ s.base[l.key] ? `Original ${l.name.toLowerCase()} restored` : `${l.name} rejected` }}</p>
        </div>
        <div v-else class="knowledge-change" role="group" :aria-label="`Change ${lineNumber(i) + 1}${count ? ` of ${count}` : ''}: ${l.name.toLowerCase()}`" :data-current="at === lineNumber(i) || undefined" :data-change="lineNumber(i)">
          <KnowledgeParts :line="{ ...l.line, name: l.name }" />
          <button v-if="!closed" type="button" class="btn-icon btn-sm knowledge-action tap-target" :disabled="busy" :aria-label="`${lineAction(l.line).words}: ${l.name.toLowerCase()}`" :data-tip="lineAction(l.line).words" :data-put-back="l.key" @click="putBackLine(l.key)"><DefinitionsIcon :name="lineAction(l.line).icon" class="size-4" /></button>
        </div>
      </template>

      <div v-if="compared.kind !== 'compared'" class="max-w-xl" data-review-fallback>
        <p class="font-medium text-slate-900">{{ compared.kind === 'rewritten' ? 'Most of the text is rewritten' : 'Too much is different to show piece by piece' }}</p>
        <p class="mt-1 text-pretty text-slate-600">
          Read it under Preview, beside <a :href="revisionPath(workspaceId, s.documentId, s.baseRevision)" target="_blank" rel="noopener" class="link">revision {{ s.baseRevision }}<span class="sr-only"> in a new tab</span></a>.
        </p>
      </div>
      <template v-else>
        <p v-if="!count" class="mb-6 rounded-2xl bg-slate-50 px-4 py-3 text-sm text-slate-600" data-review-same>
          {{ unchanged ? `The same as revision ${s.baseRevision}. There’s nothing to save.` : 'This reads the same as the original. Only how it’s typed differs.' }}
        </p>
        <p v-else-if="compared.retyped" class="mb-6 text-sm text-slate-500">Some other text is typed differently too, but it reads the same, so it isn’t marked.</p>
        <div class="knowledge-comparison">
          <template v-for="(g, i) in segments" :key="i">
            <!-- eslint-disable-next-line vue/no-v-html -- rendered with Orbit's safe renderer (knowledgeMarkdown.ts) -->
            <div v-if="g.kind === 'same'" class="knowledge-prose" v-html="g.html" />
            <div v-else-if="g.kind === 'kept'" class="knowledge-kept" role="group" :aria-label="g.html ? RESTORED : REJECTED" data-kept>
              <button v-if="!closed" type="button" class="btn-icon btn-sm knowledge-action tap-target" :disabled="busy" :aria-label="UNDO_REJECTION" :data-tip="UNDO_REJECTION" :data-undo="g.id" @click="undo(g.id, ownBefore(i))"><DefinitionsIcon name="redo" class="size-4" /></button>
              <!-- eslint-disable-next-line vue/no-v-html -- as above -->
              <div v-if="g.html" class="knowledge-prose" v-html="g.html" />
              <p v-else class="knowledge-kept-said">{{ REJECTED }}</p>
            </div>
            <div v-else class="knowledge-change" role="group" :aria-label="`Change ${g.n + 1} of ${count}`" :data-current="at === g.n || undefined" :data-change="g.n">
              <KnowledgeParts :parts="g.parts" />
              <button v-if="!closed" type="button" class="btn-icon btn-sm knowledge-action tap-target" :disabled="busy" :aria-label="`${contentAction(g.parts).words}, change ${g.n + 1}`" :data-tip="contentAction(g.parts).words" :data-put-back="g.own" @click="putBack(g.own)"><DefinitionsIcon :name="contentAction(g.parts).icon" class="size-4" /></button>
            </div>
          </template>
          <p v-if="!segments.length" class="text-sm text-slate-500">There’s a title and description only.</p>
        </div>
      </template>
    </div>

    <!-- Edit: the same text, to change; or, once it can't be saved, to read and copy -->
    <div v-else-if="view === 'edit'" id="review-edit-panel" role="tabpanel" aria-labelledby="review-tab-edit" class="mt-3 card p-4 sm:mt-4 sm:p-6" data-review-edit>
      <label for="review-title" class="block text-sm font-medium text-slate-700">Title</label>
      <input id="review-title" :value="title" type="text" :maxlength="KNOWLEDGE_TITLE_MAX" autocomplete="off" class="field" :readonly="!open" data-review-title @input="review.edit({ title: ($event.target as HTMLInputElement).value })">
      <label for="review-description" class="mt-5 block text-sm font-medium text-slate-700">Description <span class="font-normal text-slate-400">Optional</span></label>
      <input id="review-description" :value="description" type="text" :maxlength="KNOWLEDGE_DESCRIPTION_MAX" autocomplete="off" class="field" :readonly="!open" data-review-description @input="review.edit({ description: ($event.target as HTMLInputElement).value })">
      <div class="mt-5 flex flex-wrap items-baseline justify-between gap-x-4">
        <label for="review-content" class="text-sm font-medium text-slate-700">Content</label>
        <p v-if="closed" class="flex items-baseline gap-3 text-sm"><span class="text-slate-500" role="status">{{ copied }}</span><button type="button" class="link" data-review-copy @click="copy">Copy the content</button></p>
      </div>
      <textarea
        id="review-content"
        ref="writing"
        :value="content"
        spellcheck="true"
        :readonly="!open"
        class="field min-h-[max(20rem,calc(100dvh-26rem))] resize-none overflow-hidden [field-sizing:content] font-mono text-sm leading-6"
        data-review-content
        @input="review.edit({ content: ($event.target as HTMLTextAreaElement).value })"
      />
      <p class="mt-2 px-1 text-xs text-slate-500">Markdown. {{ closed ? '' : 'What you change here shows under Changes too.' }}</p>
    </div>

    <!-- Preview: exactly what would be saved, as readers will see it -->
    <div v-else id="review-preview-panel" role="tabpanel" aria-labelledby="review-tab-preview" class="mt-3 card px-5 py-6 sm:mt-4 sm:px-10 sm:py-10" data-review-preview>
      <p class="text-2xl font-semibold tracking-tight text-balance [overflow-wrap:anywhere] text-slate-900" role="heading" aria-level="2">{{ title.trim() || 'No title yet' }}</p>
      <p v-if="description.trim()" class="mt-1 text-pretty [overflow-wrap:anywhere] text-slate-600">{{ description }}</p>
      <!-- eslint-disable-next-line vue/no-v-html -- as above -->
      <div v-if="preview" class="knowledge-prose mt-6" v-html="preview" />
      <p v-else class="mt-6 text-sm text-slate-500">There’s a title and description only.</p>
    </div>

    <PageActions>
      <template v-if="shown.length || stuck" #notice>
        <p v-if="!shown.length" class="text-sm text-slate-700" data-review-stuck>{{ said }}</p>
        <div v-else tabindex="-1" class="rounded-xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" role="alert" data-review-problems>
          <p v-for="p in shown" :key="p">{{ p }}</p>
        </div>
      </template>
      <template #status>
        <p v-if="held && saving" role="status">Still saving. You can leave once Orbit has answered.</p>
        <div v-else-if="view === 'changes' && count" class="flex items-center">
          <button type="button" class="btn-icon btn-compact -ml-2 pointer-coarse:size-11" aria-label="Previous change" title="Previous change" :disabled="at === 0 || between === 0" data-previous-change @click="step('previous')"><DefinitionsIcon name="up" class="size-4" /></button>
          <button type="button" class="btn-icon btn-compact pointer-coarse:size-11" aria-label="Next change" title="Next change" :disabled="at === count - 1 || between === count" data-next-change @click="step('next')"><DefinitionsIcon name="down" class="size-4" /></button>
          <!-- Only while the change they're at is in view; the room it takes stays -->
          <span class="ml-1 min-w-10 whitespace-nowrap tabular-nums" data-change-place>{{ at === null ? '' : `${at + 1} of ${count}` }}</span>
        </div>
        <p class="sr-only" role="status">{{ said || announced }}</p>
      </template>
      <div class="flex gap-2 sm:gap-3">
        <button type="button" class="btn-secondary px-3.5 sm:px-4" :disabled="busy" :aria-busy="dismissing" data-review-dismiss @click="confirmingDismiss = true">
          <Spinner v-if="dismissing" />{{ dismissing ? 'Dismissing…' : 'Dismiss' }}
        </button>
        <button v-if="!closed" type="submit" class="btn-primary px-4 sm:px-5" :disabled="!canSave" :aria-busy="saving" data-review-save>
          <Spinner v-if="saving" /><template v-if="saving">Saving…</template><span v-else>Save<span class="max-sm:sr-only"> as revision {{ s.baseRevision + 1 }}</span></span>
        </button>
      </div>
      <!-- What saving says about the person and the assistant, before they do -->
      <p v-if="!closed" class="basis-full text-right text-xs text-pretty text-slate-500" data-review-attribution>{{ ATTRIBUTION }}</p>
    </PageActions>

    <DiscardDialog :open="asking" title="Leave without saving?" text="What you changed here is lost. The suggestion keeps waiting, as it was made." confirm="Leave" @stay="guard.answer(false)" @discard="guard.answer(true)" />
    <DiscardDialog
      :open="confirmingDismiss"
      title="Dismiss this suggestion?"
      :text="`It’s removed for good${dirty ? ', with what you changed here' : ''}. The document stays as it is.`"
      confirm="Dismiss"
      stay="Keep it"
      @stay="confirmingDismiss = false"
      @discard="dismiss"
    />
  </form>
</template>
