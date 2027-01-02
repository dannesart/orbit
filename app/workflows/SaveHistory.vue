<!--
  A Workflow's Save history, opened beside its Draft's metadata: a clock that opens every save in a drawer
  (a sheet on phones), newest first, in the language of Knowledge's revision history. Read only. Each row
  is what was saved, when and by whom. Orbit's own account of what changed is the row's plain heading;
  what a person said about it is set apart below as their words, so the two are never taken for each
  other. A save has no number here: none of them is a version of the Workflow.
  Read when it's opened, so it's always the latest.
-->
<script setup lang="ts">
defineOptions({ inheritAttrs: false }) // (its class is the clock's)
import type { SaveHistory } from '~~/server/utils/workflowSaves'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import { momentOf, personWords } from '~/executions/words'

const props = defineProps<{ workspaceId: string; workflowId: string; name: string }>()

const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const open = ref(false)
const history = ref<SaveHistory | null>(null)
const failed = ref(false)
let asked = 0
async function load() {
  const mine = ++asked
  failed.value = false
  try {
    const answer = await $fetch<SaveHistory>(`/api/workspaces/${props.workspaceId}/workflows/${props.workflowId}/saves`)
    if (mine === asked) history.value = answer
  } catch {
    if (mine === asked) failed.value = true
  }
}
function show() {
  open.value = true
  history.value = null
  dialog.value?.showModal() // (focus returns to the clock when it closes: the browser's own)
  void load()
}
const hide = () => dialog.value?.close()
// Pressed and released on the backdrop, never a drag that only ends there.
let pressedBackdrop = false
const onPointerDown = (event: PointerEvent) => { pressedBackdrop = event.target === dialog.value }
const onClick = (event: MouseEvent) => { if (pressedBackdrop && event.target === dialog.value) hide() }
</script>

<template>
  <button type="button" v-bind="$attrs" class="btn-icon btn-sm tap-target relative" aria-label="Save history" title="Save history" aria-haspopup="dialog" data-open-save-history @click="show">
    <DefinitionsIcon name="history" class="size-4" />
  </button>
  <dialog
    ref="dialog"
    aria-labelledby="save-history-title"
    class="surface-drawer sm:w-[min(28rem,calc(100vw-1.5rem))]"
    data-save-history
    @close="open = false"
    @pointerdown="onPointerDown"
    @click="onClick"
  >
    <div class="flex items-start gap-3 border-b border-slate-100 px-5 pt-4 pb-3 sm:px-6">
      <div class="min-w-0 flex-1">
        <h2 id="save-history-title" class="text-base font-semibold text-slate-900">Save history</h2>
        <p class="mt-0.5 truncate text-xs text-slate-500">{{ name }}</p>
      </div>
      <button type="button" class="btn-icon btn-sm shrink-0" aria-label="Close" title="Close" data-save-history-close @click="hide">
        <span aria-hidden="true" class="text-lg leading-none">×</span>
      </button>
    </div>

    <div v-if="open" class="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-4">
      <p v-if="failed" class="px-3 py-2.5 text-sm text-slate-600" role="alert" data-save-history-failed>
        Its Save history couldn’t be loaded. <button type="button" class="link" @click="load">Try again</button>
      </p>
      <div v-else-if="!history" class="flex items-center gap-2 px-3 py-2.5 text-sm text-slate-500" role="status"><Spinner />Loading its saves…</div>
      <template v-else>
        <ol>
          <li v-for="(s, i) in history.saves" :key="s.id" class="rounded-xl px-3 py-2.5 text-sm" :data-save="s.id">
            <p class="flex items-start gap-2">
              <span class="min-w-0 text-pretty" :class="s.savedBy ? 'font-medium text-slate-800' : 'text-slate-600'" data-save-activity>{{ s.activity }}</span>
              <span v-if="i === 0" class="rounded-full bg-accent-50 px-2 py-0.5 text-xs font-semibold text-accent-700" data-save-current>Current</span>
            </p>
            <p class="mt-0.5 text-xs [overflow-wrap:anywhere] text-slate-500">
              {{ momentOf(s.savedAt) }}<template v-if="s.savedBy"> · {{ personWords(s.savedBy) }}</template><template v-else> · Earlier saves weren’t kept</template>
            </p>
            <blockquote v-if="s.comment" class="mt-2 border-l-2 border-accent-200 pl-3 text-pretty whitespace-pre-line [overflow-wrap:anywhere] text-slate-700" data-save-comment>{{ s.comment }}</blockquote>
          </li>
        </ol>
        <p v-if="history.more" class="px-3 pt-2 pb-1 text-xs text-slate-500" data-save-history-more>The latest {{ history.saves.length }} saves. Earlier ones are kept too.</p>
      </template>
    </div>
  </dialog>
</template>
