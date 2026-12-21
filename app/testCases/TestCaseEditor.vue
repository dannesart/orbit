<!--
  Writing a Test case (testCaseEditor.ts): three questions, answered by the person, together on one
  working surface.
    What are we testing?    its name.
    What are we giving it?  an exact Definition version (pinned: never upgraded with the Workflow) and a
                            Value. Here, briefly (valueSummary), however large it is; edited in a drawer
                            beside the page (TestValueDrawer) as Fields or JSON, one Value either way.
                            Deliberately wrong Values are what some Test cases are for, so they can be
                            written and saved. A sample can be copied in, deliberately.
    What should happen?     it succeeds, or it's refused for named reasons (ExpectationEditor). Authored,
                            like the other two: never filled in by Orbit on the person's behalf.
  Beside the surface, apart from what's authored: how the saved Test case has fared (TestCaseResults: its
  runs as recorded, and Run it, which runs the saved revision only and waits while there are unsaved
  changes); then Orbit's judgement of the Value as it is here: how its boundary would meet it (acceptValue,
  the same function that runs on every start), as guidance. It becomes the expectation only when the
  person says so. The editor itself runs nothing.
  Saved through PageActions, and only there: the next revision, or a refused stale save that keeps every
  edit. The drawer edits this editor's own unsaved Value, and closing it saves nothing. While Orbit
  answers (a save, or the latest), the fields hold still. Leaving with unsaved work asks first.

  From a suggestion (Mission 10.2, `suggestion`): a new Test case that starts as suggested, everything in
  it editable as ever. Add to suite makes the Test case, as the person's, and removes the suggestion in the
  same step; Dismiss (asked first) removes it for good. Leaving keeps it waiting. Orbit says who suggested
  it, that it's not in the suite and nothing has run, asks the person to check its Values (never claiming
  they're illustrative), and, when the Workflow's Input has changed since, says so: the suggestion keeps
  what it was suggested with until the person changes it.
-->
<script setup lang="ts">
import type { DefinitionRef } from '#shared/features/definitions'
import { EXPECTED_ISSUES_MAX, TEST_DATA_NOTE, nameWords, offerFor, rejectionWords } from '#shared/features/testCases'
import type { DefinitionCatalogue } from '~~/server/utils/definitions'
import type { TestCaseDetail } from '~~/server/utils/testCases'
import type { TestCaseSuggestionDetail } from '~~/server/utils/testCaseSuggestions'
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { definitionCatalogue } from '~/definitions/catalogue'
import DefinitionTile from '~/definitions/DefinitionTile.vue'
import DiscardDialog from '~/definitions/DiscardDialog.vue'
import { createLeaveGuard } from '~/definitions/leaving'
import { catalogueKey, statusOf } from '~/definitions/library'
import { exampleFields } from '~/workflows/exampleEditor'
import { testSuitePath } from '~/workflows/library'
import { canonicalJson } from '#shared/features/exactJson'
import type { ResultsHistory } from '~/testRuns/runner'
import TestCaseResults from '~/testRuns/TestCaseResults.vue'
import ExpectationEditor from './ExpectationEditor.vue'
import TestValueDrawer from './TestValueDrawer.vue'
import { SUGGESTED_VALUES_NOTE, inputChangeWords, suggestedWords } from './suggestionWords'
import { type TestCaseRequest, createTestCaseEditor, formatValue, guidanceFor, placesOf, valueSummary } from './testCaseEditor'

const props = defineProps<{
  workflow: WorkflowDetail
  workspaceId: string
  testCase: TestCaseDetail | null
  mayEdit: boolean
  /** A saved Test case's results, as its page read them with it (none for a new one). */
  history?: ResultsHistory | null
  /** A new Test case from one of the person's own suggestions: it starts as suggested, and adding it removes the suggestion. */
  suggestion?: TestCaseSuggestionDetail | null
}>()
const emit = defineEmits<{ saved: [testCase: TestCaseDetail]; dismissed: [] }>()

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
const suggested = props.suggestion ? toRaw(props.suggestion) : null
const editor = createTestCaseEditor({
  saved: props.testCase,
  start: suggested
    ? { definition: suggested.definition, value: toRaw(suggested.value), name: suggested.name, expectation: toRaw(suggested.expectation) }
    : { definition: input.value?.definition ?? null, value: {} },
  mayEdit: props.mayEdit,
  format: (value, definition) => formatValue(value, definition && catalogue.value ? catalogue.value.resolve(definition)?.fields ?? null : null, catalogue.value?.resolve ?? null),
  // (Plain strings: the typed router would otherwise narrow these paths to their GET.)
  create: (request: TestCaseRequest) => $fetch<TestCaseDetail>(base as string, { method: 'POST', body: suggested ? { ...request, suggestion: suggested.id } : request }),
  save: (request) => $fetch<{ changed: boolean; testCase: TestCaseDetail }>(`${base}/${props.testCase!.id}` as string, { method: 'PUT', body: request }),
})
const { name, definition, value, expectation, saving, stale, dirty, shown, ready, current } = editor

// --- What it's given, briefly: its Definition version and its first properties; the drawer edits it ---
const version = computed(() => (definition.value && catalogue.value ? catalogue.value.resolve(definition.value) : null))
const label = (ref: DefinitionRef) => catalogue.value?.label(ref) ?? `v${ref.version}`
const layout = computed(() => (version.value && catalogue.value ? exampleFields(version.value.fields, catalogue.value.resolve) : []))
const places = computed(() => placesOf(layout.value))
const summary = computed(() => valueSummary(value.value, layout.value))
/** The Workflow's Input expects another version now: this Test case keeps its own, as written. */
const otherThanInput = computed(() => !!definition.value && !!input.value?.definition
  && (input.value.definition.id !== definition.value.id || input.value.definition.version !== definition.value.version))
/** A suggestion whose Workflow's Input has changed since it was suggested: said, never applied (while it still gives what it was suggested with). */
const inputChange = computed(() => {
  const change = props.suggestion?.inputChanged
  const given = definition.value
  return change && given && given.id === props.suggestion!.definition.id && given.version === props.suggestion!.definition.version
    ? inputChangeWords(change, given, label)
    : null
})
const editingValue = ref(false)

// --- How Orbit's boundary would meet it now: guidance, never the expectation by itself ---
const guidance = computed(() => guidanceFor(definition.value, current.value, catalogue.value?.resolve ?? null))
// What "Expect these reasons" offers: all of them, or the first EXPECTED_ISSUES_MAX said as such, or why it can't.
const offer = computed(() => (guidance.value && !guidance.value.accepted ? offerFor(guidance.value.rejection) : null))
const offered = computed(() => (offer.value && offer.value.kind !== 'cannot' ? offer.value.expectation : null))
// Many reasons stay compact too: the first few, and all of them when asked.
const REASONS_SHOWN = 8
const reasons = computed(() => (guidance.value && !guidance.value.accepted ? rejectionWords(guidance.value.rejection) : []))
const allReasons = ref(false)
const alreadyExpected = computed(() => !!offered.value && canonicalJson(offered.value) === canonicalJson(expectation.value))

// --- A suggestion: dismissed for good (asked first); then there's nothing left to lose here ---
const confirmingDismiss = ref(false)
const dismissing = ref(false)
const dismissed = ref(false)
const dismissProblem = ref('')
async function dismiss() {
  confirmingDismiss.value = false
  if (!props.suggestion || dismissing.value) return
  dismissing.value = true
  dismissProblem.value = ''
  try {
    await $fetch(`${base}/suggestions/${props.suggestion.id}` as string, { method: 'DELETE' })
    dismissed.value = true
  } catch (e: unknown) {
    // Already gone (added or dismissed elsewhere): it isn't waiting either way.
    if (statusOf(e) === 404) dismissed.value = true
    else dismissProblem.value = statusOf(e) === 401 ? 'You’ve been signed out, and nothing was dismissed. Sign in again, then try once more.' : 'That didn’t work, and nothing was dismissed. Please try again.'
  } finally {
    dismissing.value = false
  }
  if (dismissed.value) emit('dismissed')
}

// --- Protection: only someone who may change it has anything to lose ---
const guard = createLeaveGuard(() => ({ dirty: props.mayEdit && dirty.value && !dismissed.value, saving: saving.value, saved: false }))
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
// Leaving asks over the page, not over the drawer: the drawer closes first (its work stays in the editor).
watch(asking, (now) => { if (now) editingValue.value = false })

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
const holding = computed(() => saving.value || loadingLatest.value || dismissing.value)
const editable = computed(() => props.mayEdit && !holding.value)
const nextRevision = computed(() => (props.testCase ? editor.saved.value!.current.revision + 1 : 1))
</script>

<template>
  <form novalidate class="mt-8" :aria-label="testCase ? testCase.current.name : suggestion ? 'Suggested Test case' : 'New Test case'" data-test-case-editor @submit.prevent="save">
    <div class="page-columns">
      <!-- The working surface: the three questions, each answered by the person -->
      <div class="card p-5 sm:p-8" data-test-case-surface>
        <p v-if="suggestion" class="mb-6 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-slate-600" data-suggestion-about>
          <span class="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200">Suggestion</span>
          <span class="text-pretty">{{ suggestedWords(suggestion.suggestedBy, suggestion.suggestedAt) }}</span>
        </p>
        <p v-if="!mayEdit" class="mb-6 text-sm text-slate-600" data-test-case-view-only>{{ suggestion ? 'Only those who may change this Workflow can add its Test cases. You can still dismiss this suggestion.' : 'Only those who may change this Workflow can change its Test cases.' }}</p>

        <section aria-labelledby="testing-title">
          <h2 id="testing-title" class="text-sm font-semibold text-slate-900">What are we testing?</h2>
          <input
            :value="name"
            type="text"
            maxlength="64"
            autocomplete="off"
            class="field mt-2"
            :readonly="!editable"
            placeholder="A newcomer without a first name"
            aria-labelledby="testing-title"
            data-test-case-name
            @input="editor.setName(($event.target as HTMLInputElement).value)"
          >
        </section>

        <section aria-labelledby="giving-title" class="mt-9" data-test-case-input>
          <h2 id="giving-title" class="text-sm font-semibold text-slate-900">What are we giving it?</h2>
          <p v-if="suggestion" class="mt-1 text-xs text-slate-600" data-suggested-values-note>{{ SUGGESTED_VALUES_NOTE }}</p>
          <p v-else class="mt-1 text-xs text-slate-500" data-test-data-note>{{ TEST_DATA_NOTE }}</p>

          <!-- The Value, briefly, however large it is: the drawer edits it -->
          <div class="mt-3 rounded-2xl bg-slate-50 px-4 py-3" data-test-value-summary>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
              <p class="flex min-w-0 flex-1 items-center gap-2 text-sm text-slate-700" data-test-value-definition>
                <template v-if="definition">
                  <DefinitionTile :appearance="catalogue?.find(definition.id)?.appearance ?? null" size="xs" />
                  <span class="truncate font-medium">{{ label(definition) }}</span>
                </template>
                <span v-else class="text-slate-500">No Definition chosen yet</span>
              </p>
              <button type="button" class="btn-secondary btn-compact" aria-haspopup="dialog" data-test-value-edit @click="editingValue = true">
                {{ mayEdit ? 'Edit the Value' : 'Show the Value' }}
              </button>
            </div>
            <p v-if="!current.readable" class="mt-2 text-sm text-amber-800" data-test-value-unreadable>Its JSON isn’t a Value yet. It’s kept as you typed it, and can’t be saved until it is.</p>
            <p v-else-if="summary.kind === 'other'" class="mt-2 text-sm text-slate-600" data-test-value-other>{{ summary.words }}</p>
            <p v-else-if="!summary.total" class="mt-2 text-sm text-slate-500" data-test-value-empty>An empty object: nothing given yet.</p>
            <template v-else>
              <dl class="mt-2 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm" data-test-value-properties>
                <template v-for="p in summary.shown" :key="p.name">
                  <dt class="max-w-48 truncate text-slate-500">{{ nameWords(p.name) }}</dt>
                  <dd class="truncate font-mono text-xs leading-5 text-slate-800">{{ p.words }}</dd>
                </template>
              </dl>
              <p v-if="summary.total > summary.shown.length" class="mt-1 text-xs text-slate-500" data-test-value-more>
                And {{ summary.total - summary.shown.length }} more {{ summary.total - summary.shown.length === 1 ? 'property' : 'properties' }}
              </p>
            </template>
            <p v-if="inputChange" class="mt-2 text-xs text-pretty text-amber-800" data-suggestion-input-changed>{{ inputChange }}</p>
            <p v-else-if="otherThanInput" class="mt-2 text-xs text-amber-800" data-test-value-other-input>
              Written for {{ label(definition!) }}, while the Workflow now starts with {{ label(input!.definition!) }}.
            </p>
          </div>
        </section>

        <section aria-labelledby="happen-title" class="mt-9">
          <h2 id="happen-title" class="text-sm font-semibold text-slate-900">What should happen?</h2>
          <ExpectationEditor
            class="mt-3"
            :expectation="expectation"
            :places="places"
            :editable="editable"
            :definition-label="definition ? label(definition) : 'its Definition'"
            @change="editor.setExpectation"
          />
        </section>
      </div>

      <!--
        Beside it, apart from what's authored: how it has fared (evidence: its runs, as recorded; a saved
        Test case only), then what Orbit says about the Value as it is here (guidance: nothing runs)
      -->
      <aside :aria-label="testCase && history ? 'How it has fared, and what Orbit says about it now' : 'What Orbit says about it now'" class="xl:pt-2" data-test-case-side>
        <TestCaseResults
          v-if="testCase && history"
          :key="testCase.current.revision"
          class="mb-8 border-b border-slate-200/80 pb-8"
          :workspace-id="workspaceId"
          :workflow-id="workflow.id"
          :test-case-id="testCase.id"
          :unsaved="dirty || saving"
          :label="label"
          :history="history"
        />
        <section data-test-case-guidance>
          <h2 id="meet-title" class="text-sm font-semibold text-slate-900">What Orbit says about it now</h2>
          <p class="mt-1 text-xs text-slate-500">The checks every run starts with, on the Value as it is here. Nothing runs.</p>
          <p v-if="!guidance" class="mt-3 text-sm text-slate-500" data-guidance="unknown">
            {{ !definition ? 'Choose a Definition first.' : !current.readable ? 'Once the JSON is a Value, this says how Orbit would meet it.' : 'Loading this workspace’s Definitions…' }}
          </p>
          <p v-else-if="guidance.accepted" class="mt-3 text-sm font-medium text-emerald-700" data-guidance="accepted">Orbit would accept it.</p>
          <template v-else>
            <p class="mt-3 text-sm font-medium text-amber-800" data-guidance="refused">Orbit would refuse it:</p>
            <ul class="mt-1 list-disc pl-5 text-sm text-slate-700 [overflow-wrap:anywhere]" data-guidance-reasons>
              <li v-for="r in allReasons ? reasons : reasons.slice(0, REASONS_SHOWN)" :key="r">{{ r }}</li>
            </ul>
            <button v-if="reasons.length > REASONS_SHOWN" type="button" class="link mt-1 text-xs" :aria-expanded="allReasons" data-guidance-all @click="allReasons = !allReasons">
              {{ allReasons ? 'Show fewer' : `Show all ${reasons.length} reasons` }}
            </button>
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
      </aside>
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
      <template v-else-if="dismissProblem" #notice>
        <div class="rounded-xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200" role="alert" data-suggestion-dismiss-problem>{{ dismissProblem }}</div>
      </template>
      <template v-else-if="shown.length" #notice>
        <div id="test-case-problems" tabindex="-1" class="rounded-xl bg-red-50/60 px-4 py-3 text-sm text-red-800 ring-1 ring-red-200 outline-none" role="alert" data-test-case-problems>
          <ul class="list-disc pl-5"><li v-for="p in shown" :key="p">{{ p }}</li></ul>
        </div>
      </template>
      <template #status>
        <p v-if="held && saving" role="status">Still saving. You can leave once Orbit has answered.</p>
        <p v-else-if="mayEdit && suggestion" class="hidden sm:block" data-test-case-revision>Adding it makes revision 1 of a new Test case</p>
        <p v-else-if="mayEdit" class="hidden sm:block" data-test-case-revision>{{ testCase ? `Revision ${nextRevision - 1}. Saving makes revision ${nextRevision}` : 'Saving makes revision 1' }}</p>
        <p v-else-if="suggestion" class="hidden sm:block" data-test-case-revision>Waiting for review</p>
        <p v-else class="hidden sm:block" data-test-case-revision>Revision {{ nextRevision - 1 }}</p>
      </template>
      <!-- A suggestion on a phone: its two actions keep one row; the way back is at the top of the page, and leaving keeps it waiting -->
      <NuxtLink :to="testSuitePath(workspaceId, workflow.id)" class="link text-sm" :class="{ 'max-sm:hidden': suggestion }" data-test-case-cancel>{{ mayEdit && !suggestion ? 'Cancel' : 'Back to the Test suite' }}</NuxtLink>
      <button v-if="suggestion" type="button" class="btn-secondary" :disabled="holding" :aria-busy="dismissing" data-suggestion-dismiss @click="confirmingDismiss = true">
        <Spinner v-if="dismissing" />
        {{ dismissing ? 'Dismissing…' : 'Dismiss' }}
      </button>
      <button v-if="mayEdit" type="submit" class="btn-primary" :disabled="!ready || dismissing" :aria-busy="saving" data-test-case-save>
        <Spinner v-if="saving" />
        {{ suggestion ? (saving ? 'Adding…' : 'Add to suite') : saving ? 'Saving…' : testCase ? 'Save' : 'Save Test case' }}
      </button>
    </PageActions>

    <DiscardDialog
      :open="asking"
      title="Discard your changes?"
      :text="suggestion ? 'They haven’t been saved. Discarding them keeps the suggestion waiting as it was.' : 'They haven’t been saved. Discarding them keeps the Test case as it was.'"
      @stay="guard.answer(false)"
      @discard="guard.answer(true)"
    />
    <DiscardDialog
      :open="confirmingDismiss"
      title="Dismiss this suggestion?"
      :text="dirty ? 'It’s removed for good, with your changes to it. Nothing in the Test suite changes.' : 'It’s removed for good. Nothing in the Test suite changes.'"
      confirm="Dismiss"
      @stay="confirmingDismiss = false"
      @discard="dismiss"
    />
    <DiscardDialog
      :open="confirmingLatest"
      :title="`Replace your changes with revision ${stale}?`"
      text="Your unsaved changes here are replaced by the latest."
      confirm="Replace"
      @stay="confirmingLatest = false"
      @discard="loadLatest"
    />
  </form>
  <!-- Outside the form: nothing in the drawer submits it (Enter in a field there saves nothing) -->
  <TestValueDrawer
    :open="editingValue"
    :editor="editor"
    :catalogue="catalogue"
    :catalogue-failed="!!catalogueError && !catalogue"
    :input="input"
    :editable="editable"
    :guidance="guidance"
    :note="suggestion ? SUGGESTED_VALUES_NOTE : undefined"
    @close="editingValue = false"
    @retry-catalogue="refreshCatalogue()"
  />
</template>
