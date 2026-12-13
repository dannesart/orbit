<!--
  Where a Mapping starts when nothing says what it builds yet: one question, "What are you building?",
  answered by choosing an exact Definition version. What it reads is context here, not a step: what
  arrives at the step is said (and already read, for a brand-new Mapping), and can be changed in place.
  Choosing what it builds opens the editor straight away; Undo comes back here. Not a wizard: there is
  nothing else to answer first, and nothing after it.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionsIcon from '~/definitions/DefinitionsIcon.vue'
import ContractChooser from './ContractChooser.vue'
import DefinitionChoice from './DefinitionChoice.vue'

const props = defineProps<{
  catalogue: Catalogue
  input: DefinitionRef | null
  arriving: DefinitionRef | null
  /** The step what arrives comes from, by its title. */
  from: string | null
  editable: boolean
  /** Whether the person may create Definitions here (the owner and stewards). */
  mayCreate: boolean
  previewInput: (ref: DefinitionRef) => { setAside: readonly string[]; restored: readonly string[] }
}>()
const emit = defineEmits<{ build: [ref: DefinitionRef]; read: [ref: DefinitionRef]; create: [] }>()
const heading = useTemplateRef<HTMLElement>('heading')
onMounted(() => heading.value?.focus({ preventScroll: true }))
const readsArriving = computed(() => !!props.input && !!props.arriving && props.input.id === props.arriving.id && props.input.version === props.arriving.version)
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:py-14" data-build-question>
    <div class="mx-auto w-full max-w-2xl">
      <h2 ref="heading" tabindex="-1" class="text-2xl font-semibold tracking-tight text-slate-900 outline-none">{{ editable ? 'What are you building?' : 'Nothing is built yet' }}</h2>
      <p class="mt-1.5 text-sm text-slate-600">
        {{ editable ? 'Choose the Definition, and its exact version, that this step makes. Then make each of its properties from what arrives.' : 'This Mapping doesn’t say what it builds yet. Someone who may edit the Workflow can choose it.' }}
      </p>

      <!-- What it reads: context, changeable in place -->
      <div class="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-slate-600" data-question-reads>
        <span>It reads</span>
        <ContractChooser role="reads" compact :current="input" :catalogue="catalogue" :editable="editable" :arriving="arriving" :preview="previewInput" @choose="emit('read', $event)" />
        <span v-if="readsArriving && from" class="text-xs text-slate-500">which arrives from {{ from }}</span>
        <span v-else-if="arriving && !readsArriving" class="text-xs text-slate-500">{{ catalogue.label(arriving) }} arrives here<template v-if="from"> from {{ from }}</template></span>
        <span v-else-if="!input" class="text-xs text-slate-500">Nothing known arrives here yet, so choose what it reads.</span>
      </div>

      <section v-if="editable" class="mt-6 rounded-3xl bg-white p-2 ring-1 ring-slate-200/80 sm:p-3" aria-label="What it builds">
        <DefinitionChoice :catalogue="catalogue" :arriving="arriving" verb="Build" id-prefix="mapping-question" @choose="emit('build', $event)" />
        <!-- Nothing here is what it builds: a new, shared Definition (owner and stewards only) -->
        <button
          v-if="mayCreate"
          type="button"
          class="mt-1 flex w-full items-center gap-3 rounded-2xl border-t border-slate-100 px-2.5 py-3 text-left transition hover:bg-accent-50/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          data-create-definition-start
          @click="emit('create')"
        >
          <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-accent-50 text-accent-600" aria-hidden="true"><DefinitionsIcon name="plus" class="size-4" /></span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium text-slate-900">Create a Definition</span>
            <span class="block text-xs text-slate-500">A new Definition for the whole workspace, from scratch or from a copy of one here.</span>
          </span>
        </button>
        <p v-else class="mt-1 border-t border-slate-100 px-2.5 pt-3 pb-2 text-sm text-slate-600" data-create-definition-ask>
          Not here? Only the workspace’s owner and stewards create Definitions. Ask one of them to create it in the Definition Library, then choose it here.
        </p>
      </section>
    </div>
  </div>
</template>
