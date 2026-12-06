<!--
  The selected step, minimally: what it is (its exact identity), that it isn't set up yet, and its
  connections, with only what can be done today. Those who may edit can connect it onward (the
  keyboard's way to connect, besides dragging), disconnect, and remove it. Removing a connected step
  says first which connections go with it. Floating beside the canvas; a sheet on phones.
-->
<script setup lang="ts">
import { type WorkflowGraph, checkConnection, stepLabel } from '#shared/features/workflowGraph'
import StepIcon from './StepIcon.vue'
import { iconOf, stepCard, stepLinks } from './steps'

const props = defineProps<{ graph: WorkflowGraph; id: string; editable: boolean }>()
const emit = defineEmits<{ close: []; connect: [target: string]; disconnect: [key: string]; remove: [] }>()

const step = computed(() => props.graph.steps.find((s) => s.id === props.id)!)
const card = computed(() => stepCard(props.graph, step.value))
const links = computed(() => stepLinks(props.graph, props.id))
/** Where it may hand on to now, by Orbit's rules (none while it already hands on). */
const targets = computed(() => props.graph.steps
  .filter((s) => checkConnection(props.graph, { source: props.id, target: s.id }).ok)
  .map((s) => ({ id: s.id, label: stepLabel(props.graph, s.id) })))
const choice = ref('')
function connectChosen() {
  if (!choice.value) return
  emit('connect', choice.value)
  choice.value = ''
}
</script>

<template>
  <aside
    :aria-label="`${card.title}: inspector`"
    class="fixed inset-x-0 bottom-0 z-20 flex max-h-[60dvh] animate-rise flex-col overflow-y-auto rounded-t-3xl border border-slate-200/80 bg-white shadow-2xl shadow-slate-900/15 lg:absolute lg:inset-x-auto lg:top-4 lg:right-4 lg:bottom-auto lg:max-h-[calc(100%-2rem)] lg:w-[22rem] lg:rounded-3xl lg:shadow-xl lg:shadow-slate-900/10"
    data-step-inspector
    @keydown.escape="emit('close')"
  >
    <div class="mx-auto mt-2 h-1 w-10 rounded-full bg-slate-200 lg:hidden" aria-hidden="true" />
    <div class="flex items-start gap-3 px-5 pt-3 lg:pt-4">
      <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600" aria-hidden="true"><StepIcon :name="iconOf(step)" class="size-4" /></span>
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-semibold text-slate-900" data-inspector-title>{{ card.title }}</h2>
        <p class="truncate text-xs text-slate-500" data-inspector-identity>{{ card.identity ? `${card.kind} · ${card.identity}` : card.kind }}</p>
      </div>
      <button type="button" class="grid size-8 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-slate-100 hover:text-slate-700" aria-label="Close" data-close-inspector @click="emit('close')">
        <StepIcon name="close" class="size-4" />
      </button>
    </div>

    <div class="px-5 pt-3 pb-5 text-sm">
      <p class="text-slate-600" data-inspector-note>Not set up yet. {{ step.kind === 'example' ? 'Its example information' : 'What it works with' }} is chosen in a later step of the Designer.</p>

      <dl class="mt-4 grid gap-2 border-t border-slate-100 pt-4" data-inspector-links>
        <div class="flex items-center gap-2">
          <dt class="w-24 shrink-0 text-xs text-slate-500">Receives from</dt>
          <dd class="flex min-w-0 flex-1 items-center gap-2">
            <span class="truncate text-slate-900">{{ step.kind === 'example' ? 'Nothing: it starts the flow' : links.from?.label ?? 'Nothing yet' }}</span>
            <button v-if="editable && links.from" type="button" class="link ml-auto shrink-0 text-xs" data-disconnect="from" @click="emit('disconnect', links.from.key)">Disconnect</button>
          </dd>
        </div>
        <div class="flex items-center gap-2">
          <dt class="w-24 shrink-0 text-xs text-slate-500">Hands on to</dt>
          <dd class="flex min-w-0 flex-1 items-center gap-2">
            <span class="truncate text-slate-900">{{ links.to?.label ?? 'Nothing yet' }}</span>
            <button v-if="editable && links.to" type="button" class="link ml-auto shrink-0 text-xs" data-disconnect="to" @click="emit('disconnect', links.to.key)">Disconnect</button>
          </dd>
        </div>
      </dl>

      <!-- Connecting from the keyboard (or instead of dragging) -->
      <form v-if="editable && !links.to && targets.length" class="mt-3 flex items-center gap-2" data-connect-form @submit.prevent="connectChosen">
        <label for="connect-to" class="sr-only">Hand on to</label>
        <select id="connect-to" v-model="choice" class="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-accent-500 focus:ring-2 focus:ring-accent-100" data-connect-select>
          <option value="">Hand on to…</option>
          <option v-for="t in targets" :key="t.id" :value="t.id">{{ t.label }}</option>
        </select>
        <button type="submit" class="btn-primary w-auto shrink-0 rounded-full px-4 py-2 text-sm" :disabled="!choice" data-connect-submit>Connect</button>
      </form>

      <div v-if="editable" class="mt-5 border-t border-slate-100 pt-4">
        <button type="button" class="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-red-700 ring-1 ring-red-200 transition hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500" data-remove-step @click="emit('remove')">
          <StepIcon name="trash" class="size-4" />
          Remove step
        </button>
      </div>
    </div>
  </aside>
</template>
