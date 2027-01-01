<!--
  The bell (Attention, docs/domain/attention.md): what's waiting for the signed-in person in this workspace,
  always in the header. A small accent badge counts it: 1 to 9, then "9+", with the exact count in the bell's
  name. With nothing waiting, no badge; when Orbit couldn't check, a quiet grey mark and the name says so: an
  unknown is never shown as nothing waiting.

  It holds the one Attention panel, opened from here or from Home ("See what's waiting"): asked again as it
  opens, it lists what waits by kind and place, each leading there (a Workflow's Test suite, its suggestions
  opened and read afresh, even when that suite is already the page on screen; a Knowledge document's newest
  suggestion, to review). Below sm it spans the width
  under the header; from sm, it hangs under the bell. It never reaches past the screen: its title stays and
  its list scrolls. Escape or a click outside closes it, and focus returns to whatever opened it.
-->
<script setup lang="ts">
import { callSuggestions, isThisPage } from '~/attention/follow'
import { badgeText, bellLabel, itemKey, itemWords, panelSections, unknownWaiting, unknownWords, waitingTotal } from '~/attention/words'
import type { AttentionItem } from '~~/server/utils/attention'

const props = defineProps<{ workspaceId: string }>()
const attention = useAttention()
const panel = useAttentionPanel()
const route = useRoute()
const suggestionsCall = useSuggestionsCall()
const entry = computed(() => attention.entry(props.workspaceId))
const total = computed(() => (entry.value.status === 'ready' ? waitingTotal(entry.value.view) : 0))
/** What waits that this page, loaded before a newer Orbit, has no words for: said, never left out. */
const unknown = computed(() => (entry.value.status === 'ready' ? unknownWaiting(entry.value.view) : 0))
const refreshOrbit = () => window.location.reload() // unsaved work on the page asks first, as at any reload
const sections = computed(() => (entry.value.status === 'ready' ? panelSections(entry.value.view) : []))
const root = useTemplateRef<HTMLElement>('root')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const body = useTemplateRef<HTMLElement>('body')
const ids = useId()
const retrying = ref(false)

// Opened, from here or from Home: asked again at once, and focus moves into it.
watch(panel.open, async (open) => {
  if (!open) return
  void attention.refresh(props.workspaceId, 'open')
  await nextTick()
  body.value?.focus()
})

function toggle() {
  if (panel.open.value) panel.close()
  else panel.show(trigger.value)
}
async function retry() {
  retrying.value = true
  await attention.refresh(props.workspaceId, 'retry')
  retrying.value = false
}
// A row's link leads to its suite. When that suite is already this page, the link can't move the person, so
// the suite is called to open its suggestions and read them again. (A new tab or window opens them itself.)
function follow(event: MouseEvent, item: AttentionItem) {
  panel.close(false)
  const here = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  if (item.kind === 'test_case_suggestions' && here && isThisPage(route.path, itemWords(props.workspaceId, item).to)) callSuggestions(suggestionsCall, item.workflow.id)
}
function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !panel.open.value) return
  event.preventDefault()
  panel.close()
}
function onClickOutside(event: MouseEvent) {
  const target = event.target as Node
  if (panel.open.value && !root.value?.contains(target) && !panel.opener()?.contains(target)) panel.close(false)
}
onMounted(() => document.addEventListener('click', onClickOutside))
onBeforeUnmount(() => document.removeEventListener('click', onClickOutside))
</script>

<template>
  <!-- Below sm the panel is placed against the header (relative), so it can span its width. -->
  <div ref="root" class="sm:relative" @keydown="onKeydown">
    <button
      ref="trigger"
      type="button"
      class="btn-icon relative text-slate-500 hover:text-slate-800"
      :aria-label="bellLabel(entry)"
      :aria-expanded="panel.open.value"
      :aria-controls="`${ids}-panel`"
      :aria-busy="entry.status === 'loading'"
      data-attention-bell
      :data-attention-state="entry.status"
      :data-attention-total="entry.status === 'ready' ? total : undefined"
      @click="toggle"
    >
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="size-5" aria-hidden="true">
        <path d="M10 3.25a4.75 4.75 0 0 0-4.75 4.75v2.4c0 .6-.2 1.2-.55 1.7L3.9 13.25c-.3.45 0 1 .55 1h11.1c.55 0 .85-.55.55-1l-.8-1.15a3 3 0 0 1-.55-1.7V8A4.75 4.75 0 0 0 10 3.25Z" />
        <path d="M8.25 16.25a1.9 1.9 0 0 0 3.5 0" />
      </svg>
      <span
        v-if="total"
        class="absolute -top-0.5 -right-0.5 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-accent-600 px-1 text-[10px] leading-none font-semibold text-white ring-2 ring-white"
        aria-hidden="true"
        data-attention-badge
      >{{ badgeText(total) }}</span>
      <span
        v-else-if="entry.status === 'failed'"
        class="absolute top-1 right-1 size-2 rounded-full bg-slate-400 ring-2 ring-white"
        aria-hidden="true"
        data-attention-unknown
      />
    </button>

    <div
      v-if="panel.open.value"
      :id="`${ids}-panel`"
      ref="body"
      tabindex="-1"
      role="region"
      :aria-labelledby="`${ids}-title`"
      class="absolute inset-x-4 top-full z-10 mt-2 flex max-h-[calc(100dvh-5.5rem-env(safe-area-inset-bottom))] flex-col surface-menu p-3 focus:outline-none sm:inset-x-auto sm:right-0 sm:w-80"
      data-attention-panel
    >
      <h2 :id="`${ids}-title`" class="shrink-0 px-1.5 text-sm font-semibold text-slate-900">Waiting for you</h2>

      <p v-if="entry.status === 'loading'" class="mt-2 flex items-center gap-2 px-1.5 pb-1 text-sm text-slate-500" role="status" data-attention-checking>
        <Spinner /> Checking…
      </p>
      <div v-else-if="entry.status === 'failed'" class="mt-1.5 px-1.5 pb-1 text-sm text-slate-600" role="alert" data-attention-failed>
        <p>Couldn’t check what’s waiting for you.</p>
        <p class="mt-1"><button type="button" class="link" :disabled="retrying" @click="retry">{{ retrying ? 'Trying again…' : 'Try again' }}</button></p>
      </div>
      <p v-else-if="!sections.length && !unknown" class="mt-1.5 px-1.5 pb-1 text-sm text-slate-500" data-attention-empty>Nothing is waiting for you here.</p>
      <!-- More than fits: the list scrolls under the title (room kept for the rows' focus rings) -->
      <div v-else class="-mx-1 mt-2 min-h-0 overflow-y-auto overscroll-contain px-1 pb-0.5" data-attention-list>
        <section v-for="s in sections" :key="s.kind" class="mt-2 first:mt-0" :aria-labelledby="`${ids}-${s.kind}`" :data-attention-section="s.kind">
          <h3 :id="`${ids}-${s.kind}`" class="px-1.5 text-xs font-medium text-slate-500">{{ s.title }}</h3>
          <ul class="mt-1">
            <li v-for="item in s.items" :key="itemKey(item)">
              <NuxtLink
                :to="itemWords(workspaceId, item).to"
                class="flex items-center gap-3 rounded-xl px-1.5 py-2 transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                :aria-label="itemWords(workspaceId, item).label"
                data-attention-item
                @click="follow($event, item)"
              >
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium text-slate-900">{{ itemWords(workspaceId, item).place }}</span>
                  <span v-if="itemWords(workspaceId, item).detail" class="mt-0.5 block text-xs text-pretty text-slate-500" data-attention-detail>{{ itemWords(workspaceId, item).detail }}</span>
                </span>
                <span class="shrink-0 rounded-full bg-accent-50 px-2 py-0.5 text-xs font-semibold text-accent-700" aria-hidden="true">{{ itemWords(workspaceId, item).count }}</span>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="size-3.5 shrink-0 text-slate-400" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
              </NuxtLink>
            </li>
          </ul>
        </section>
        <div v-if="unknown" class="px-1.5 pb-1 text-sm text-slate-600" :class="sections.length ? 'mt-3 border-t border-slate-100 pt-3' : ''" data-attention-newer>
          <p>{{ unknownWords(unknown, sections.length > 0) }}</p>
          <p class="mt-1"><button type="button" class="link" data-attention-refresh @click="refreshOrbit">Refresh Orbit</button></p>
        </div>
      </div>
    </div>
  </div>
</template>
