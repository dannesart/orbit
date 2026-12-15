<!--
  Writing a Test case (testCaseEditor.ts): three questions, answered by the person.
    What are we testing?    its name.
    What are we giving it?  an exact Definition version (pinned: never upgraded with the Workflow) and a
                            Value, edited as Fields (the Definition's own form, ExampleValues) or as JSON:
                            one Value either way, nothing lost or reinterpreted between them. Deliberately
                            wrong Values are what some Test cases are for, so they can be written and saved.
                            A sample can be copied in, deliberately; it's never turned into a Test case.
    What should happen?     it succeeds, or it's refused for named reasons (ExpectationEditor).
  Beside the answers, how Orbit's boundary would meet the Value now (acceptValue, the same function that
  runs on every start), as guidance: it becomes the expectation only when the person says so. Nothing
  here runs anything.
  Saved through PageActions: the next revision, or a refused stale save that keeps every edit. While Orbit
  answers (a save, or the latest), the fields hold still. Leaving with unsaved work asks first.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import { type AuthoredValue, valueOf } from '#shared/features/exampleData'
import { EXPECTED_ISSUES_MAX, TEST_DATA_NOTE, offerFor, rejectionWords } from '#shared/features/testCases'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { TestCaseDetail } from '~~/server/utils/testCases'
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import { catalogueKey } from '~/definitions/library'
import DefinitionPicker from '~/workflows/DefinitionPicker.vue'
import { clearPlace, exampleFields, setAuthored } from '~/workflows/exampleEditor'
import ExampleValues from '~/workflows/ExampleValues.vue'
import { testSuitePath } from '~/workflows/library'
import { canonicalJson } from '#shared/features/exactJson'
import ExpectationEditor from './ExpectationEditor.vue'
import { type TestCaseRequest, createTestCaseEditor, fieldsView, formatValue, guidanceFor, placesOf, withFields } from './testCaseEditor'

const props = defineProps<{ workflow: WorkflowDetail; workspaceId: string; testCase: TestCaseDetail | null; mayEdit: boolean }>()
const emit = defineEmits<{ saved: [testCase: TestCaseDetail] }>()

// --- This workspace's Definitions: what a Value is laid out and judged by ---
const { data: catalogueAnswer, error: catalogueError, refresh: refreshCatalogue } = useFetch<DefinitionCatalogue>(() => `/api/workspaces/${props.workspaceId}/definitions/catalogue`, {
  key: catalogueKey(props.workspaceId),
  lazy: true,
})
const catalogue = computed(() => (catalogueAnswer.value ? definitionCatalogue(props.workspaceId, catalogueAnswer.value) : null))

/** The Workflow's Input as saved: what it expects now, and its sample (copied only when asked). */
const input = computed(() => {
  const step = props.workflow.draft.graph.steps.find((s) => s.kind === 'input')
  return step?.kind === 'input' ? step : null
})

const base = `/api/workspaces/${props.workspaceId}/workflows/${props.workflow.id}/tests`
const editor = createTestCaseEditor({
  saved: props.testCase,
  start: { definition: input.value?.definition ?? null, value: {} },
  mayEdit: props.mayEdit,
  format: (value, definition) => formatValue(value, definition && catalogue.value ? catalogue.value.resolve(definition)?.fields ?? null : null, catalogue.value?.resolve ?? null),
  // (Plain strings: the typed router would otherwise narrow these paths to their GET.)
  create: (request: TestCaseRequest) => $fetch<TestCaseDetail>(base as string, { method: 'POST', body: request }),
  save: (request) => $fetch<{ changed: boolean; testCase: TestCaseDetail }>(`${base}/${props.testCase!.id}` as string, { method: 'PUT', body: request }),
})
const { name, definition, value, expectation, mode, jsonText, jsonRead, saving, stale, dirty, shown, ready, current, valueProblems } = editor

// --- What it's given: the Definition version, laid out ---
const version = computed(() => (definition.value && catalogue.value ? catalogue.value.resolve(definition.value) : null))
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`
const layout = computed(() => (version.value && catalogue.value ? exampleFields(version.value.fields, catalogue.value.resolve) : []))
const view = computed(() => fieldsView(value.value, layout.value))
const places = computed(() => placesOf(layout.value))
/** The Workflow's Input expects another version now: this Test case keeps its own, as written. */
const otherThanInput = computed(() => !!definition.value && !!input.value?.definition
  && (input.value.definition.id !== definition.value.id || input.value.definition.version !== definition.value.version))
const choosing = ref(false)
function chooseDefinition(ref: DefinitionRef) {
  choosing.value = false
  editor.setDefinition(ref)
}

function setField(path: readonly string[], authored: AuthoredValue | undefined) {
  const v = view.value
  if (!v.ok) return
  const next = authored === undefined ? clearPlace(layout.value, v.authored, path) : setAuthored(v.authored, path, authored)
  editor.setValue(withFields(value.value as Record<string, unknown>, layout.value, next, v.locked))
}
const jsonKind = computed(() => (jsonRead.value && !jsonRead.value.ok ? jsonRead.value.kind : null))
const jsonProblems = computed(() => (jsonRead.value && !jsonRead.value.ok ? jsonRead.value.problems : []))
const JSON_HEADLINE = { not_json: 'This isn’t JSON yet', not_exact: 'Orbit would read this JSON differently from what it says', too_large: 'This is more than Orbit keeps for one Value' } as const
const fieldsRefused = ref(false)
function toFields() { fieldsRefused.value = !editor.showFields() }
function toJson() { fieldsRefused.value = false; editor.showJson() }

// --- Its sample, copied only when asked (replacing what it's given, after asking if anything would be lost) ---
const sampleFits = computed(() => !!input.value?.sample && !!input.value.definition && !!definition.value
  && input.value.definition.id === definition.value.id && input.value.definition.version === definition.value.version)
const confirmingSample = ref(false)
function askSample() {
  if (canonicalJson(value.value) === '{}' && current.value.readable) return copySample()
  confirmingSample.value = true
}
function copySample() {
  confirmingSample.value = false
  if (!version.value || !catalogue.value || !input.value?.sample) return
  editor.setValue(valueOf(version.value.fields, input.value.sample, catalogue.value.resolve))
}

// --- How Orbit's boundary would meet it now: guidance, never the expectation by itself ---
const guidance = computed(() => guidanceFor(definition.value, current.value, catalogue.value?.resolve ?? null))
// What "Expect these reasons" offers: all of them, or the first EXPECTED_ISSUES_MAX said as such, or why it can't.
const offer = computed(() => (guidance.value && !guidance.value.accepted ? offerFor(guidance.value.rejection) : null))
const offered = computed(() => (offer.value && offer.value.kind !== 'cannot' ? offer.value.expectation : null))
const alreadyExpected = computed(() => !!offered.value && canonicalJson(offered.value) === canonicalJson(expectation.value))

// --- Protection: only someone who may change it has anything to lose ---
const guard = createLeaveGuard(() => ({ dirty: props.mayEdit && dirty.value, saving: saving.value, saved: false }))
const { asking, held } = guard
onBeforeRouteLeave(guard.beforeLeave)
const onBeforeUnload = (event: BeforeUnloadEvent) => { guard.beforeUnload(event) }
let stopAskingAtSignOut = () => {}
onMounted(() => {
  window.addEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut = setSignOutCheck(guard.beforeLeave)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', onBeforeUnload)
  stopAskingAtSignOut()
})
watch(saving, (now) => { if (!now) held.value = false })
watch(dirty, (now) => { if (now) guard.rearm() })

async function save() {
  const answer = await editor.submit()
  if (!answer) return nextTick(() => document.getElementById('test-case-problems')?.focus())
  guard.rearm()
  emit('saved', answer)
}

// Someone saved meanwhile: replace these edits with the latest (asked first), or keep them.
const confirmingLatest = ref(false)
const loadingLatest = ref(false)
const latestProblem = ref('')
async function loadLatest() {
  confirmingLatest.value = false
  loadingLatest.value = true
  latestProblem.value = ''
  try {
    editor.reset(await $fetch<TestCaseDetail>(`${base}/${props.testCase!.id}` as string))
    guard.rearm()
  } catch {
    latestProblem.value = 'The latest couldn’t be loaded. Your changes are still here.'
  } finally {
    loadingLatest.value = false
  }
}
/** While Orbit is answering (a save, or the latest), everything holds still: nothing typed meanwhile could be lost. */
const holding = computed(() => saving.value || loadingLatest.value)
const editable = computed(() => props.mayEdit && !holding.value)
const nextRevision = computed(() => (props.testCase ? editor.saved.value!.current.revision + 1 : 1))
const tab = 'inline-flex h-8 items-center justify-center rounded-full px-3 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500'
</script>

<template>
  <form novalidate class="mt-8" aria-labelledby="test-case-title" data-test-case-editor @submit.prevent="save">
    <h1 id="test-case-title" class="text-xl font-semibold tracking-tight text-slate-900 [overflow-wrap:anywhere]">
      {{ testCase ? testCase.current.name : 'New Test case' }}
    </h1>
    <p class="mt-1 text-sm text-slate-500">
      <template v-if="testCase">Revision {{ editor.saved.value!.current.revision }} · </template>
      A Test case says what this Workflow is given, and what should happen. Nothing runs here.
    </p>
    <p v-if="!mayEdit" class="mt-2 text-sm text-slate-600" data-test-case-view-only>Only those who may change this Workflow can change its Test cases.</p>

    <div class="page-columns mt-8">
      <!-- What we're testing, and what we're giving it -->
      <div class="flex flex-col gap-8">
        <section aria-labelledby="testing-title">
          <h2 id="testing-title" class="text-base font-semibold text-slate-900">What are we testing?</h2>
          <input
            :value="name"
            type="text"
            maxlength="64"
            autocomplete="off"
            class="field"
            :readonly="!editable"
            placeholder="A newcomer without a first name"
            aria-labelledby="testing-title"
            data-test-case-name
            @input="editor.setName(($event.target as HTMLInputElement).value)"
          >
        </section>

        <section aria-labelledby="giving-title" data-test-case-input>
          <h2 id="giving-title" class="text-base font-semibold text-slate-900">What are we giving it?</h2>
          <p class="mt-1 text-xs text-slate-500" data-test-data-note>{{ TEST_DATA_NOTE }}</p>

          <!-- Its exact Definition version -->
          <div class="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-700" data-test-case-definition>
            <template v-if="definition">
              <DefinitionTile :appearance="catalogue?.find(definition.id)?.appearance ?? null" size="xs" />
              <span class="font-medium">{{ label(definition) }}</span>
            </template>
            <span v-else class="text-slate-500">No Definition chosen yet.</span>
            <button v-if="editable && catalogue && !choosing" type="button" class="link text-sm" data-test-case-choose-definition @click="choosing = true">
              {{ definition ? 'Choose another version or Definition' : 'Choose a Definition' }}
            </button>
          </div>
          <DefinitionPicker v-if="choosing && catalogue" class="mt-3" :catalogue="catalogue" :current="definition" id-prefix="test-case-definition" @choose="chooseDefinition" @cancel="choosing = false" />
          <p v-if="otherThanInput" class="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200" data-test-case-other-input>
            Written for {{ label(definition!) }}. The Workflow now starts with {{ label(input!.definition!) }}. It keeps what it was written for:
            nothing changes it but you.
            <button v-if="editable" type="button" class="link" data-test-case-use-input @click="editor.setDefinition(input!.definition!)">Write it for {{ label(input!.definition!) }}</button>
          </p>
          <p v-if="catalogueError && !catalogue" class="mt-2 text-sm text-amber-700" role="alert">
            This workspace’s Definitions couldn’t be loaded, so its Value can only be edited as JSON. <button type="button" class="link" @click="refreshCatalogue()">Try again</button>
          </p>

          <!-- Fields or JSON: one Value -->
          <div class="mt-4 flex flex-wrap items-center gap-3">
            <div class="flex rounded-full bg-slate-100 p-1" role="group" aria-label="Edit the Value as">
              <button type="button" :class="[tab, mode === 'fields' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']" :aria-pressed="mode === 'fields'" data-mode="fields" @click="toFields">Fields</button>
              <button type="button" :class="[tab, mode === 'json' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900']" :aria-pressed="mode === 'json'" data-mode="json" @click="toJson">JSON</button>
            </div>
            <button v-if="sampleFits && editable" type="button" class="link text-sm" data-test-case-copy-sample @click="askSample">Start from its sample</button>
          </div>
          <p v-if="fieldsRefused" class="mt-2 text-sm text-amber-800" role="status" data-fields-refused>Fields open once the JSON is a Value Orbit can keep exactly. Nothing was changed.</p>

          <div v-if="mode === 'fields'" class="mt-3" data-value-fields>
            <p v-if="!definition || !catalogue" class="text-sm text-slate-500">{{ !definition ? 'Choose a Definition to lay the Value out.' : 'Loading this workspace’s Definitions…' }}</p>
            <p v-else-if="!view.ok" class="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600 ring-1 ring-slate-200" data-fields-unavailable>{{ view.why }}</p>
            <template v-else>
              <ExampleValues :fields="layout" :values="view.authored" :by-path="{}" :editable="editable" :catalogue="catalogue" id-prefix="test-case" :set="setField" :locked="view.locked" />
              <div v-if="view.extra.length" class="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200" data-fields-extra>
                <p class="font-medium text-slate-700">Also in this Value, not in {{ label(definition) }} (only JSON shows them):</p>
                <ul class="mt-1 list-disc pl-5"><li v-for="x in view.extra" :key="x.path.join('/')"><span class="font-mono">{{ x.path.join(' › ') }}</span>: {{ x.kind }}</li></ul>
              </div>
            </template>
          </div>
          <div v-else class="mt-3" data-value-json>
            <textarea
              :value="jsonText"
              spellcheck="false"
              rows="8"
              class="field resize-none font-mono text-sm [field-sizing:content]"
              :readonly="!editable"
              aria-label="The Value, as JSON"
              data-value-json-text
              @input="editor.editJson(($event.target as HTMLTextAreaElement).value)"
            />
            <div v-if="jsonKind" class="mt-2 rounded-xl px-3 py-2 text-sm ring-1" :class="jsonKind === 'not_json' ? 'bg-slate-50 text-slate-700 ring-slate-200' : 'bg-amber-50 text-amber-900 ring-amber-200'" role="status" :data-json-state="jsonKind">
              <p class="font-medium">{{ JSON_HEADLINE[jsonKind] }}</p>
              <ul class="mt-1 list-disc pl-5 text-xs">
                <li v-for="p in jsonProblems" :key="p.message">
                  {{ p.message }}<template v-if="p.line"> (line {{ p.line }}, column {{ p.column }})</template>
                </li>
              </ul>
              <p class="mt-1 text-xs">It’s kept here as you typed it, and it can’t be saved until it’s a Value.</p>
            </div>
            <p v-else class="mt-2 text-xs text-slate-500" data-json-state="ok">This is JSON Orbit keeps exactly. Whitespace and the order of properties aren’t kept: they aren’t part of the Value.</p>
          </div>
          <p v-if="current.readable && valueProblems.length" class="mt-2 text-sm text-amber-800" role="status">{{ valueProblems[0] }}</p>
        </section>
      </div>

      <!-- What should happen, and how Orbit would meet the Value now -->
      <div class="flex flex-col gap-8">
        <section aria-labelledby="happen-title">
          <h2 id="happen-title" class="text-base font-semibold text-slate-900">What should happen?</h2>
          <ExpectationEditor
            class="mt-3"
            :expectation="expectation"
            :places="places"
            :editable="editable"
            :definition-label="definition ? label(definition) : 'its Definition'"
            @change="editor.setExpectation"
          />
        </section>

        <section aria-labelledby="meet-title" class="rounded-2xl bg-white p-4 ring-1 ring-slate-200/70" data-test-case-guidance>
          <h2 id="meet-title" class="text-sm font-semibold text-slate-900">What Orbit says about this Value now</h2>
          <p class="mt-1 text-xs text-slate-500">Orbit’s own checks, the ones every run starts with. Nothing has run.</p>
          <p v-if="!guidance" class="mt-2 text-sm text-slate-500" data-guidance="unknown">
            {{ !definition ? 'Choose a Definition first.' : !current.readable ? 'Once the JSON is a Value, this says how Orbit would meet it.' : 'Loading this workspace’s Definitions…' }}
          </p>
          <p v-else-if="guidance.accepted" class="mt-2 text-sm font-medium text-emerald-700" data-guidance="accepted">Orbit would accept it.</p>
          <template v-else>
            <p class="mt-2 text-sm font-medium text-amber-800" data-guidance="refused">Orbit would refuse it:</p>
            <ul class="mt-1 list-disc pl-5 text-sm text-slate-700" data-guidance-reasons>
              <li v-for="r in rejectionWords(guidance.rejection)" :key="r">{{ r }}</li>
            </ul>
            <p v-if="offer?.kind === 'first'" class="mt-2 text-xs text-slate-600" data-expect-first-only>
              That’s {{ offer.reasons }} reasons, and a Test case expects at most {{ EXPECTED_ISSUES_MAX }}: the first {{ EXPECTED_ISSUES_MAX }} can be expected. The other {{ offer.reasons - EXPECTED_ISSUES_MAX }} stay allowed, as any reason you don’t name is.
            </p>
            <p v-else-if="offer?.kind === 'cannot'" class="mt-2 text-xs text-slate-600" data-expect-cannot>These reasons can’t be expected as they are: {{ offer.why }}</p>
            <button v-if="offered && editable && !alreadyExpected" type="button" class="btn-secondary btn-compact mt-3" data-expect-these @click="editor.setExpectation(offered!)">
              {{ offer?.kind === 'first' ? `Expect the first ${EXPECTED_ISSUES_MAX}` : 'Expect these reasons' }}
            </button>
            <p v-else-if="alreadyExpected" class="mt-2 text-xs text-slate-500">{{ offer?.kind === 'first' ? `You expect the first ${EXPECTED_ISSUES_MAX} of these reasons.` : 'These are the reasons you expect.' }}</p>
          </template>
        </section>
      </div>
    </div>

    <PageActions>
      <template v-if="stale !== null" #notice>
        <div class="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200" role="alert" data-test-case-stale>
          <p class="font-medium">Revision {{ stale }} was saved while you were editing</p>
          <p class="mt-1">Nothing of yours was saved, and your changes are still here.</p>
          <button type="button" class="link mt-2" :disabled="loadingLatest" data-test-case-latest @click="confirmingLatest = true">{{ loadingLatest ? 'Loading…' : 'Replace my changes with it' }}</button>
          <p v-if="latestProblem" class="mt-2" role="status">{{ latestProblem }}</p>
        </div>
      </template>
      <template v-else-if="shown.length" #notice>
        <div id="test-case-problems" tabindex="-1" class="rounded-xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" role="alert" data-test-case-problems>
          <ul class="list-disc pl-5"><li v-for="p in shown" :key="p">{{ p }}</li></ul>
        </div>
      </template>
      <template #status>
        <p v-if="held && saving" role="status">Still saving. You can leave once Orbit has answered.</p>
        <p v-else-if="mayEdit" class="hidden sm:block">Saving makes revision {{ nextRevision }}</p>
      </template>
      <NuxtLink :to="testSuitePath(workspaceId, workflow.id)" class="link text-sm" data-test-case-cancel>{{ mayEdit ? 'Cancel' : 'Back to the Test suite' }}</NuxtLink>
      <button v-if="mayEdit" type="submit" class="btn-primary" :disabled="!ready" :aria-busy="saving" data-test-case-save>
        <Spinner v-if="saving" />
        {{ saving ? 'Saving…' : testCase ? 'Save' : 'Save Test case' }}
      </button>
    </PageActions>

    <DiscardDialog
      :open="asking"
      title="Discard your changes?"
      text="They haven’t been saved. Discarding them keeps the Test case as it was."
      @stay="guard.answer(false)"
      @discard="guard.answer(true)"
    />
    <DiscardDialog
      :open="confirmingLatest"
      :title="`Replace your changes with revision ${stale}?`"
      text="Your unsaved changes here are replaced by the latest."
      confirm="Replace"
      @stay="confirmingLatest = false"
      @discard="loadLatest"
    />
    <DiscardDialog
      :open="confirmingSample"
      title="Start from its sample?"
      text="What it’s given now is replaced by the Workflow’s sample. Nothing is saved until you save."
      confirm="Use the sample"
      @stay="confirmingSample = false"
      @discard="copySample"
    />
  </form>
</template>
