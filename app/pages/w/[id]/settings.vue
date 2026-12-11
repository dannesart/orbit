<!--
  Workspace Settings (About, for members): one section at a time, chosen by tabs.

    General     the workspace's name and purpose: edited by its owner and stewards, read by everyone.
    Assistants  what assistants may do here (WorkspaceAssistants): the workspace's own policy only.
                Where each person's assistants take part is theirs to choose, in Personal settings.
                Offered only where assistant connections are available in this deployment.

  The section is in the address (workspaceSettings.ts), so a refresh or a link opens the same one.
  Both are rendered and only the selected one shown, so moving between them keeps what was typed.
-->
<script setup lang="ts">
import type { WorkspaceAssistantsView } from '~~/server/utils/assistant-authority'
import { statusOf } from '~/definitions/library'
import type { WorkspaceSettingsSection } from '~/utils/workspaceSettings'

const { workspace: ws, canManage, save } = useCurrentWorkspace()
const heading = computed(() => settingsTitle(ws.value.canManage))
useHead({ title: () => `${canManage.value ? 'Settings' : 'About'} · ${ws.value.name} · Orbit` })

// --- Sections: General, and Assistants where assistant connections are available ---
const route = useRoute()
// The same request (and key) as WorkspaceAssistants: read once, during server rendering.
const { error: assistantsError } = await useFetch<WorkspaceAssistantsView>(() => `/api/workspaces/${ws.value.id}/assistants`, { key: `workspace-assistants:${ws.value.id}` })
const assistants = computed(() => statusOf(assistantsError.value) !== 404)
const sections = computed(() => workspaceSettingsSections(assistants.value))
const section = computed(() => workspaceSettingsSectionOf(route.query.section, assistants.value))
const tabs = useTemplateRef<HTMLElement>('tabs')
const select = (key: WorkspaceSettingsSection) => navigateTo({ query: workspaceSettingsQuery(route.query, key) }, { replace: true })
async function onTabKey(event: KeyboardEvent) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!step) return
  const list = sections.value
  await select(list[(list.findIndex((s) => s.key === section.value) + step + list.length) % list.length]!.key)
  nextTick(() => tabs.value?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
}
const tab = 'inline-flex h-10 flex-1 items-center justify-center rounded-full px-4 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 sm:flex-none'

const name = ref(ws.value.name)
const description = ref(ws.value.description ?? '')
const errors = reactive<{ name?: string; description?: string }>({})
const saving = ref(false)
const status = ref('')

// Compare tidied values, so stray spaces don't count as a change.
const tidy = (s: string) => s.trim().replace(/\s+/g, ' ')
const changes = computed(() => {
  const next: { name?: string; description?: string | null } = {}
  if (tidy(name.value) !== ws.value.name) next.name = name.value
  if (tidy(description.value) !== (ws.value.description ?? '')) next.description = tidy(description.value) || null
  return next
})
const dirty = computed(() => Object.keys(changes.value).length > 0)
const remaining = computed(() => 280 - [...description.value].length)

async function submit() {
  errors.name = errors.description = undefined
  status.value = ''
  if (!tidy(name.value)) {
    errors.name = 'Give your workspace a name.'
    return
  }
  saving.value = true
  try {
    const saved = await save(changes.value)
    name.value = saved.name
    description.value = saved.description ?? ''
    status.value = 'Saved.'
  } catch (e: any) {
    const field = e?.data?.data?.field as 'name' | 'description' | undefined
    const message = e?.data?.statusMessage || 'That didn’t save. Please try again.'
    if (field) errors[field] = message
    else status.value = message
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <main class="px-4 pt-8 pb-24 sm:px-6 sm:pt-10 lg:max-w-3xl lg:px-0 lg:pb-12">
    <header class="flex flex-wrap items-center justify-between gap-4">
      <!-- As tall as the tabs, so the heading sits in the same place with or without them. -->
      <h1 class="page-title flex min-h-12 items-center">{{ heading }}</h1>
      <div v-if="sections.length > 1" ref="tabs" class="flex w-full rounded-full bg-slate-100 p-1 sm:w-auto" role="tablist" :aria-label="heading" @keydown="onTabKey">
        <button
          v-for="s in sections"
          :id="`section-${s.key}`"
          :key="s.key"
          type="button"
          role="tab"
          :aria-selected="section === s.key"
          :aria-controls="`panel-${s.key}`"
          :tabindex="section === s.key ? 0 : -1"
          :class="[tab, section === s.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']"
          :data-settings-section="s.key"
          @click="select(s.key)"
        >{{ s.label }}</button>
      </div>
    </header>

    <!-- General -->
    <section
      v-show="section === 'general'"
      id="panel-general"
      :role="sections.length > 1 ? 'tabpanel' : undefined"
      :aria-labelledby="sections.length > 1 ? 'section-general' : undefined"
      class="animate-rise card mt-6 p-6 sm:p-8"
      data-settings-panel="general"
    >
      <form v-if="canManage" class="flex flex-col" novalidate @submit.prevent="submit">
        <label for="ws-name" class="text-sm font-medium text-slate-700">Name</label>
        <input
          id="ws-name"
          v-model="name"
          type="text"
          maxlength="64"
          autocomplete="off"
          :aria-invalid="!!errors.name"
          aria-describedby="ws-name-hint"
          class="field"
          @input="errors.name = undefined; status = ''"
        >
        <p id="ws-name-hint" class="mt-2 min-h-5 text-sm text-red-700" aria-live="polite">{{ errors.name }}</p>

        <label for="ws-purpose" class="mt-4 text-sm font-medium text-slate-700">
          What’s this place for? <span class="font-normal text-slate-500">Optional</span>
        </label>
        <input
          id="ws-purpose"
          v-model="description"
          type="text"
          maxlength="280"
          autocomplete="off"
          placeholder="e.g. Planning the spring launch"
          :aria-invalid="!!errors.description"
          aria-describedby="ws-purpose-hint"
          class="field"
          @input="errors.description = undefined; status = ''"
        >
        <p id="ws-purpose-hint" class="mt-2 min-h-5 text-sm" :class="errors.description ? 'text-red-700' : 'text-slate-500'" aria-live="polite">
          {{ errors.description || (remaining <= 40 ? `${remaining} characters left` : (ws.description ? 'Leave it empty to remove it.' : '')) }}
        </p>

        <div class="mt-6 flex flex-wrap items-center justify-end gap-4">
          <p class="text-sm text-slate-500" aria-live="polite">{{ status }}</p>
          <button type="submit" :disabled="saving || !dirty" class="btn-primary" :class="{ 'disabled:cursor-default': !saving }" :aria-busy="saving">
            <Spinner v-if="saving" />
            {{ saving ? 'Saving…' : 'Save' }}
          </button>
        </div>
      </form>

      <div v-else>
        <p class="text-slate-500">Only the owner and stewards can change these.</p>
        <dl class="mt-6 flex flex-col gap-5">
          <div>
            <dt class="text-sm font-medium text-slate-700">Name</dt>
            <dd class="mt-1 text-slate-900">{{ ws.name }}</dd>
          </div>
          <div>
            <dt class="text-sm font-medium text-slate-700">What’s this place for?</dt>
            <dd class="mt-1" :class="ws.description ? 'text-slate-900' : 'text-slate-500'">
              {{ ws.description ?? 'Nobody has said yet.' }}
            </dd>
          </div>
        </dl>
      </div>
    </section>

    <!-- Assistants -->
    <div v-if="assistants" v-show="section === 'assistants'" id="panel-assistants" role="tabpanel" aria-labelledby="section-assistants" class="mt-6" data-settings-panel="assistants">
      <WorkspaceAssistants :workspace-id="ws.id" />
    </div>
  </main>
</template>
