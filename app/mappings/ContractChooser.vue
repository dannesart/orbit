<!--
  What a Mapping reads, or what it builds: an exact Definition version of this workspace, shown as the
  Library shows it, and chosen with the Designer's own Definition picker. Changing it is never silent:
  when the change would set properties aside, the chooser says which first, in place, and nothing moves
  until "Use it" (Undo still brings everything back). A change that moves nothing happens at once.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import DefinitionPicker from '~/workflows/DefinitionPicker.vue'

const props = defineProps<{
  role: 'reads' | 'builds'
  current: DefinitionRef | null
  catalogue: Catalogue
  editable: boolean
  /** What choosing `ref` would set aside and bring back (switching.ts), before anything moves. */
  preview: (ref: DefinitionRef) => { setAside: readonly string[]; restored: readonly string[] }
}>()
const emit = defineEmits<{ choose: [ref: DefinitionRef] }>()

const open = ref(false)
const root = useTemplateRef<HTMLElement>('root')
const trigger = useTemplateRef<HTMLButtonElement>('trigger')
const pending = ref<{ ref: DefinitionRef; setAside: readonly string[]; restored: readonly string[] } | null>(null)
const title = computed(() => (props.role === 'reads' ? 'Reads' : 'Builds'))
const words = computed(() => (props.current ? props.catalogue.label(props.current) : 'Choose…'))

function close(focus = true) {
  open.value = false
  pending.value = null
  if (focus) trigger.value?.focus()
}
function choose(ref: DefinitionRef) {
  const what = props.preview(ref)
  if (what.setAside.length) return (pending.value = { ref, ...what })
  emit('choose', ref)
  close()
}
function confirm() {
  if (pending.value) emit('choose', pending.value.ref)
  close()
}
const names = (list: readonly string[]) => (list.length <= 3 ? list.join(', ') : `${list.slice(0, 3).join(', ')} and ${list.length - 3} more`)
function onClickOutside(event: MouseEvent) {
  // The path as clicked: what was clicked may be gone by now (the panel's content changes as you choose).
  if (open.value && root.value && !event.composedPath().includes(root.value)) close(false)
}
onMounted(() => document.addEventListener('click', onClickOutside))
onBeforeUnmount(() => document.removeEventListener('click', onClickOutside))
</script>

<template>
  <div ref="root" class="relative min-w-0" :data-contract="role">
    <button
      ref="trigger"
      type="button"
      class="flex max-w-full min-w-0 items-center gap-2 rounded-2xl bg-white py-1.5 pr-2.5 pl-1.5 text-left ring-1 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:cursor-default"
      :class="current ? 'ring-slate-200 hover:ring-slate-300' : 'ring-amber-300 hover:ring-amber-400'"
      :disabled="!editable"
      :aria-expanded="open"
      :aria-label="`${title}: ${current ? words : 'nothing chosen yet'}${editable ? '. Change' : ''}`"
      :data-contract-trigger="role"
      @click="open ? close() : (open = true)"
    >
      <DefinitionTile v-if="current" :appearance="catalogue.find(current.id)?.appearance ?? null" size="xs" />
      <span v-else class="grid size-6 place-items-center rounded-md bg-amber-50 text-amber-600" aria-hidden="true"><DefinitionsIcon name="definition" class="size-3.5" /></span>
      <span class="min-w-0">
        <span class="block text-[10px] leading-tight font-medium tracking-wide text-slate-400 uppercase">{{ title }}</span>
        <span class="block truncate text-sm leading-tight font-medium" :class="current ? 'text-slate-900' : 'text-amber-700'">{{ words }}</span>
      </span>
      <DefinitionsIcon v-if="editable" name="down" class="size-3.5 shrink-0 text-slate-400" />
    </button>
    <div
      v-if="open"
      class="absolute top-full left-0 z-50 mt-2 w-[min(24rem,calc(100vw-2rem))] animate-rise rounded-3xl border border-slate-200/80 bg-white p-4 shadow-float"
      role="dialog"
      :aria-label="role === 'reads' ? 'Choose what it reads' : 'Choose what it builds'"
      data-contract-panel
      @keydown.escape.stop="close()"
    >
      <template v-if="pending">
        <p class="text-sm font-semibold text-slate-900">Use {{ catalogue.label(pending.ref) }}?</p>
        <p class="mt-1.5 text-sm text-slate-600" data-contract-moves>
          {{ pending.setAside.length === 1 ? `${pending.setAside[0]} doesn’t fit it, so it’s set aside: kept in the draft, listed under Builds, and back when something it fits is chosen again.` : `${names(pending.setAside)} don’t fit it, so they’re set aside: kept in the draft, listed under Builds, and back when something they fit is chosen again.` }}
          <template v-if="pending.restored.length"> {{ names(pending.restored) }} {{ pending.restored.length === 1 ? 'comes' : 'come' }} back.</template>
        </p>
        <div class="mt-3 flex items-center gap-3">
          <button type="button" class="btn-primary btn-compact" data-contract-confirm @click="confirm">Use it</button>
          <button type="button" class="link text-sm" @click="pending = null">Back</button>
        </div>
      </template>
      <template v-else>
        <p class="mb-3 text-sm text-slate-600">{{ role === 'reads' ? 'The exact Definition version it reads.' : 'The exact Definition version it builds.' }}</p>
        <DefinitionPicker :catalogue="catalogue" :current="current" :id-prefix="`mapping-${role}`" @choose="choose" @cancel="close()" />
        <button v-if="!current" type="button" class="link mt-2 text-sm" @click="close()">Cancel</button>
      </template>
    </div>
  </div>
</template>
