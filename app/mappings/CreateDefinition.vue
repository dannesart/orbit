<!--
  "Create a Definition", from "What are you building?": a real, shared workspace Definition, made the
  one way Definitions are made (DefinitionCreator: the same checks, permissions and publication as the
  New Definition page), without leaving the Workflow. It's an action of its own, never part of the
  Mapping's draft: once created it stays, whatever then happens to the Mapping (a failed save, a
  conflict, Discard or Undo), and that's said beside Create. Only the owner and stewards are offered it.

  Where it starts: from scratch, or from a copy of an exact version of another of this workspace's
  Definitions (what arrives at the step is suggested). A copy is only a starting point (draftFrom): a
  new Definition with its own identity, its references to exactly the versions they named, and nothing
  linking it to where it started. Changing the starting point once its properties have been changed
  says so first, in place.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import type { Catalogue } from '~/definitions/catalogue'
import DefinitionCreator from '~/definitions/DefinitionCreator.vue'
import { type Draft, blankDraft, draftFrom } from '~/definitions/draft'

const props = defineProps<{
  workspaceId: string
  workspaceName: string
  catalogue: Catalogue
  /** What arrives at the step: suggested as a starting point. */
  arriving: DefinitionRef | null
  held?: boolean
}>()
const emit = defineEmits<{ created: [ref: DefinitionRef]; cancel: [] }>()

const creator = useTemplateRef<InstanceType<typeof DefinitionCreator>>('creator')
const key = (r: DefinitionRef) => `${r.id}@${r.version}`
const versions = computed(() => props.catalogue.blocks.flatMap((b) => [...b.versions].reverse().map((v) => ({ ref: { id: b.id, version: v.version }, words: props.catalogue.label({ id: b.id, version: v.version }) }))))
const suggested = computed(() => (props.arriving && props.catalogue.resolve(props.arriving) ? props.arriving : null))

// --- Where it starts ---
type Start = { kind: 'scratch' } | { kind: 'copy'; ref: DefinitionRef }
const start = ref<Start>({ kind: 'scratch' })
const draftOf = (s: Start): Draft => {
  const version = s.kind === 'copy' ? props.catalogue.resolve(s.ref) : null
  return version ? draftFrom(version) : blankDraft()
}
/** The properties as the starting point gave them: changed since, changing it asks first. */
let given = JSON.stringify(draftOf(start.value).fields)
const asking = ref<Start | null>(null)
function startFrom(next: Start, sure = false) {
  const now = creator.value?.editor.draft.value
  if (!sure && now && JSON.stringify(now.fields) !== given) return (asking.value = next)
  asking.value = null
  start.value = next
  const draft = draftOf(next)
  given = JSON.stringify(draft.fields)
  creator.value?.editor.setDraft(draft)
}
const startKey = computed(() => (start.value.kind === 'copy' ? key(start.value.ref) : 'scratch'))
function chooseOther(value: string) {
  const ref = versions.value.find((v) => key(v.ref) === value)?.ref
  if (ref) startFrom({ kind: 'copy', ref })
}

/** Made: version 1 of a new Definition, exactly. */
const created = (made: { id: string }) => emit('created', { id: made.id, version: 1 })
const dirty = computed(() => !!creator.value?.editor.dirty.value)
const saving = computed(() => !!creator.value?.editor.saving.value)
defineExpose({ dirty, saving })
const choice = 'flex cursor-pointer items-center gap-2 rounded-full px-3 py-1.5 text-sm ring-1 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500'
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 sm:py-8" data-create-definition>
    <div class="mx-auto w-full max-w-6xl">
      <button type="button" class="link text-sm" data-create-back @click="emit('cancel')">‹ What are you building?</button>
      <p class="mt-3 max-w-2xl text-sm text-slate-600">
        A new Definition for the whole of {{ workspaceName }}: made here, used by this step once it’s created, and in the Definition Library for everyone.
      </p>

      <!-- Where it starts -->
      <fieldset class="mt-4" data-create-start>
        <legend class="text-xs font-medium text-slate-500">Start</legend>
        <div class="mt-1.5 flex flex-wrap items-center gap-2">
          <label :class="[choice, startKey === 'scratch' ? 'bg-accent-50 text-accent-800 ring-accent-300' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50']" data-start="scratch">
            <input type="radio" class="sr-only" name="create-start" :checked="startKey === 'scratch'" @change="startFrom({ kind: 'scratch' })">
            From scratch
          </label>
          <label v-if="suggested" :class="[choice, startKey === key(suggested) ? 'bg-accent-50 text-accent-800 ring-accent-300' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-50']" data-start="arriving">
            <input type="radio" class="sr-only" name="create-start" :checked="startKey === key(suggested)" @change="startFrom({ kind: 'copy', ref: suggested })">
            <span>From a copy of {{ catalogue.label(suggested) }}<span class="text-xs opacity-75">, which arrives here</span></span>
          </label>
          <span v-if="versions.length > (suggested ? 1 : 0)" class="flex items-center gap-2 text-sm text-slate-600">
            <span>{{ suggested ? 'or of' : 'From a copy of' }}</span>
            <select :value="start.kind === 'copy' && (!suggested || startKey !== key(suggested)) ? startKey : ''" class="field-compact w-auto pr-8" aria-label="Start from a copy of another Definition version" data-start-other @change="chooseOther(($event.target as HTMLSelectElement).value)">
              <option value="" disabled>another Definition…</option>
              <option v-for="v in versions" :key="key(v.ref)" :value="key(v.ref)">{{ v.words }}</option>
            </select>
          </span>
        </div>
        <p v-if="start.kind === 'copy'" class="mt-1.5 text-xs text-slate-500">Its properties are copied as a starting point, references to exactly the versions they name. The new Definition is its own: nothing links it to {{ catalogue.label(start.ref) }}.</p>
        <p v-if="asking" class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert" data-start-replace>
          This replaces the properties you’ve changed.
          <button type="button" class="link text-sm" data-start-replace-confirm @click="startFrom(asking, true)">Replace them</button>
          <button type="button" class="link text-sm text-slate-600" @click="asking = null">Keep them</button>
        </p>
      </fieldset>

      <DefinitionCreator
        ref="creator"
        class="mt-6"
        heading="h2"
        id-prefix="mapping-new"
        :workspace-id="workspaceId"
        :workspace-name="workspaceName"
        :catalogue="catalogue"
        :existing-names="catalogue.blocks.map((b) => b.name)"
        :held="held"
        @created="created"
      >
        <template #notice>
          <p class="mr-auto max-w-xl text-xs text-slate-500" data-create-publishes>
            Create publishes version 1 to {{ workspaceName }}’s Definition Library, for everyone here. It stays there even if this Mapping is abandoned or undone: Definitions can’t be deleted yet.
          </p>
        </template>
        <template #cancel>
          <button type="button" class="link text-sm" data-create-cancel @click="emit('cancel')">Cancel</button>
        </template>
      </DefinitionCreator>
    </div>
  </div>
</template>
