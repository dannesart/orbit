<!--
  An information button and what it explains: good to know, but not needed to decide. Opened by the button;
  closed by it, Escape (focus returns to the button), a click elsewhere or focus moving on. It opens under the
  nearest positioned element around it, never wider than that (`end`: from its right edge).
  Attributes go to the button.
-->
<script setup lang="ts">
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'

defineOptions({ inheritAttrs: false })
defineProps<{ label: string; end?: boolean }>()

const open = ref(false)
const id = useId()
const root = useTemplateRef<HTMLElement>('root')
const button = useTemplateRef<HTMLButtonElement>('button')
function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !open.value) return
  event.preventDefault()
  open.value = false
  button.value?.focus()
}
function onElsewhere(event: Event) {
  const to = event instanceof FocusEvent ? event.relatedTarget : event.target
  if (to && !root.value?.contains(to as Node)) open.value = false
}
onMounted(() => document.addEventListener('click', onElsewhere))
onBeforeUnmount(() => document.removeEventListener('click', onElsewhere))
</script>

<template>
  <span ref="root" class="contents" @keydown="onKey" @focusout="onElsewhere">
    <button
      ref="button"
      type="button"
      class="btn-icon btn-sm tap-target relative"
      :aria-label="label"
      :title="label"
      :aria-expanded="open"
      :aria-controls="id"
      v-bind="$attrs"
      @click="open = !open"
    ><DefinitionsIcon name="info" class="size-4" /></button>
    <div v-show="open" :id="id" class="absolute top-full z-10 mt-1 w-88 max-w-full surface-menu px-4 py-3 text-sm font-normal text-pretty text-slate-600" :class="end ? 'right-0' : 'left-0'" data-information><slot /></div>
  </span>
</template>
