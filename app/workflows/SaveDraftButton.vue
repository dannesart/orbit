<!--
  Save draft, in the Designer's toolbar: one click saves, as ever. Beside it, joined to it, a small menu with
  the one other way: Save with comment, which asks for a few words first, kept with the save in the
  Workflow's Save history. Offered only when this save is one history keeps (`commentable`: not when only
  the Input's sample changed). A comment written for a save that didn't go through is still here for the next.
-->
<script setup lang="ts">
import { SAVE_COMMENT_MAX } from '#shared/features/workflowSaves'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'

const props = defineProps<{ ready: boolean; saving: boolean; commentable: boolean; save: (comment?: string) => Promise<boolean> }>()

const { open, root, trigger, menu, close, toggle, onKeydown } = useMenu()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const text = useTemplateRef<HTMLTextAreaElement>('text')
const comment = ref('')
const writing = ref(false)
async function write() {
  close()
  writing.value = true
  dialog.value?.showModal()
  await nextTick()
  text.value?.focus()
}
const mayComment = computed(() => props.ready && props.commentable)
async function saveWithComment() {
  if (!comment.value.trim() || !mayComment.value) return
  // Saved or not, the Designer is where it's said.
  const saved = await props.save(comment.value.trim())
  dialog.value?.close()
  if (saved) comment.value = ''
}
function onCancel(event: Event) {
  if (props.saving) event.preventDefault() // it's with the server: its answer closes this
}
watch(mayComment, (now) => { if (!now && open.value) close(false) })
</script>

<template>
  <div ref="root" class="relative ml-1 flex shrink-0">
    <!-- (Two halves of one button: neither rises on its own.) -->
    <button type="button" class="btn-primary btn-compact rounded-l-full rounded-r-none pr-3 hover:translate-none! focus-visible:z-10" :disabled="!ready" :aria-busy="saving" data-save-draft @click="save()">
      <Spinner v-if="saving" />
      <template v-if="saving">Saving…</template>
      <template v-else><span class="sm:hidden">Save</span><span class="hidden sm:inline">Save draft</span></template>
    </button>
    <button
      ref="trigger"
      type="button"
      class="btn-primary btn-compact rounded-l-none rounded-r-full border-l-white/30 pr-2.5 pl-2 hover:translate-none! focus-visible:z-10"
      aria-label="More ways to save"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? 'save-draft-menu' : undefined"
      :disabled="!mayComment"
      data-save-more
      @click="toggle"
    >
      <DefinitionsIcon name="down" class="size-4" />
    </button>
    <div v-if="open" id="save-draft-menu" ref="menu" role="menu" aria-label="More ways to save" class="absolute top-full right-0 z-40 mt-2.5 w-52 animate-rise surface-menu" @keydown="onKeydown">
      <MenuItem data-save-with-comment @click="write">
        <template #icon><DefinitionsIcon name="comment" class="size-4" /></template>
        Save with comment
      </MenuItem>
    </div>

    <dialog ref="dialog" aria-labelledby="save-comment-title" class="surface-dialog" data-save-comment-dialog @cancel="onCancel" @close="writing = false">
      <form v-if="writing" class="p-6" novalidate @submit.prevent="saveWithComment">
        <label id="save-comment-title" for="save-comment" class="flex items-baseline justify-between gap-3">
          <span class="text-lg font-semibold tracking-tight text-slate-900">Save with comment</span>
          <span class="text-xs text-slate-400" aria-hidden="true">{{ [...comment].length }}/{{ SAVE_COMMENT_MAX }}</span>
        </label>
        <textarea
          id="save-comment"
          ref="text"
          v-model="comment"
          rows="3"
          :maxlength="SAVE_COMMENT_MAX"
          :readonly="saving"
          class="field mt-3 resize-none"
          placeholder="What changed, or why"
          data-save-comment-text
        />
        <div class="mt-5 flex flex-wrap items-center justify-end gap-3">
          <button type="button" class="btn-secondary" :disabled="saving" data-save-comment-cancel @click="dialog?.close()">Cancel</button>
          <button type="submit" class="btn-primary" :disabled="!comment.trim() || !mayComment" :aria-busy="saving" data-save-comment-save>
            <Spinner v-if="saving" />
            {{ saving ? 'Saving…' : 'Save draft' }}
          </button>
        </div>
      </form>
    </dialog>
  </div>
</template>
