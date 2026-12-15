<!--
  What should happen: it succeeds, or it's refused. A refusal is for what the Value is (one or more
  reasons, each a problem at a place, exactly as Orbit's boundary reports them) or for its size. Every
  reason named here must be among the boundary's when it's tested; it may give others too. Nothing else
  can be expected, because nothing else is checked: no formats, no ranges.
  Edited only by the person: never changed to match the Value ("Expect these reasons" is theirs to press).
-->
<script setup lang="ts">
import { EXPECTED_ISSUES_MAX, type Expectation, type ExpectedIssue, type ExpectedProblem, nameWords, placeWords, problemChoiceWords } from '#shared/features/testCases'

const props = defineProps<{
  expectation: Expectation
  /** The places of its Definition, for naming where a problem is. */
  places: { path: string[]; kind: 'value' | 'object' | 'reference' }[]
  editable: boolean
  definitionLabel: string
}>()
const emit = defineEmits<{ change: [expectation: Expectation] }>()

const kind = computed(() => (props.expectation.kind === 'succeeds' ? 'succeeds' : props.expectation.reason))
const issues = computed<readonly ExpectedIssue[]>(() => (props.expectation.kind === 'refused' && props.expectation.reason === 'invalid_value' ? props.expectation.issues : []))
const keyOf = (path: readonly string[]) => JSON.stringify(path)
const placeOptions = (issue: ExpectedIssue) => {
  const known = props.places.map((p) => ({ key: keyOf(p.path), label: placeWords(p.path) }))
  if (issue.path.length && !known.some((o) => o.key === keyOf(issue.path))) known.push({ key: keyOf(issue.path), label: `${placeWords(issue.path)} (not in ${props.definitionLabel})` })
  return known
}
const parentOptions = computed(() => [{ key: keyOf([]), label: 'The Value itself' }, ...props.places.filter((p) => p.kind !== 'value').map((p) => ({ key: keyOf(p.path), label: placeWords(p.path) }))])

function choose(next: 'succeeds' | 'invalid_value' | 'too_large') {
  if (next === kind.value) return
  if (next === 'succeeds') emit('change', { kind: 'succeeds' })
  else if (next === 'too_large') emit('change', { kind: 'refused', reason: 'too_large', limit: 'text' })
  else emit('change', { kind: 'refused', reason: 'invalid_value', issues: [] })
}
function setIssues(next: ExpectedIssue[]) {
  emit('change', { kind: 'refused', reason: 'invalid_value', issues: next })
}
const firstPlace = () => props.places.find((p) => p.kind === 'value')?.path ?? props.places[0]?.path ?? []
function add() {
  const path = firstPlace()
  setIssues([...issues.value, path.length ? { problem: 'missing', path: [...path] } : { problem: 'not_an_object', path: [] }])
}
function changeProblem(i: number, problem: ExpectedProblem) {
  const was = issues.value[i]!
  const path = problem === 'not_an_object' ? [] : problem === 'unexpected' ? [...was.path.slice(0, -1), ''] : (was.path.length && was.problem !== 'unexpected' ? [...was.path] : [...firstPlace()])
  setIssues(issues.value.map((x, j) => (j === i ? { problem, path } : x)))
}
const setPath = (i: number, path: string[]) => setIssues(issues.value.map((x, j) => (j === i ? { ...x, path } : x)))
const remove = (i: number) => setIssues(issues.value.filter((_, j) => j !== i))
const parentOf = (issue: ExpectedIssue) => keyOf(issue.path.slice(0, -1))
const nameOf = (issue: ExpectedIssue) => issue.path.at(-1) ?? ''
/** A name a text box can't hold exactly (a browser takes line breaks out of one): shown, never edited there. */
const LINE_BREAK = /[\n\r]/
/** How an unexpected property's name reads exactly, when it doesn't read as itself (empty, spaces, characters that don't show). */
const exactly = (issue: ExpectedIssue) => (nameWords(nameOf(issue)) === nameOf(issue) ? null : nameWords(nameOf(issue)))
const choice = 'flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent-500'
</script>

<template>
  <div class="flex flex-col gap-3" data-expectation-editor>
    <fieldset class="flex flex-col gap-2" :disabled="!editable">
      <legend class="sr-only">What should happen</legend>
      <label :class="[choice, kind === 'succeeds' ? 'border-accent-300 bg-accent-50/40' : 'border-slate-200 bg-white']">
        <input type="radio" name="expectation" class="mt-1 accent-accent-600" :checked="kind === 'succeeds'" data-expect="succeeds" @change="choose('succeeds')">
        <span>
          <span class="block text-sm font-medium text-slate-900">It succeeds</span>
          <span class="block text-xs text-slate-500">Orbit accepts the Value and every step completes.</span>
        </span>
      </label>
      <label :class="[choice, kind === 'invalid_value' ? 'border-accent-300 bg-accent-50/40' : 'border-slate-200 bg-white']">
        <input type="radio" name="expectation" class="mt-1 accent-accent-600" :checked="kind === 'invalid_value'" data-expect="invalid_value" @change="choose('invalid_value')">
        <span>
          <span class="block text-sm font-medium text-slate-900">It’s refused, for what the Value is</span>
          <span class="block text-xs text-slate-500">Orbit refuses it before anything runs, for the reasons you name.</span>
        </span>
      </label>
      <label :class="[choice, kind === 'too_large' ? 'border-accent-300 bg-accent-50/40' : 'border-slate-200 bg-white']">
        <input type="radio" name="expectation" class="mt-1 accent-accent-600" :checked="kind === 'too_large'" data-expect="too_large" @change="choose('too_large')">
        <span>
          <span class="block text-sm font-medium text-slate-900">It’s refused, for its size</span>
          <span class="block text-xs text-slate-500">Orbit takes at most so much in one Value.</span>
        </span>
      </label>
    </fieldset>

    <!-- Refused for what it is: the reasons -->
    <div v-if="kind === 'invalid_value'" class="flex flex-col gap-2" data-expected-issues>
      <p class="text-xs text-slate-500">Each reason you name must be among Orbit’s when it’s tested. Orbit may give others too.</p>
      <ul class="flex flex-col gap-2">
        <li v-for="(issue, i) in issues" :key="i" class="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2" :data-expected-issue="i">
          <select :value="issue.problem" class="field-compact mt-0 w-auto" :disabled="!editable" :aria-label="`Reason ${i + 1}: the problem`" data-issue-problem @change="changeProblem(i, ($event.target as HTMLSelectElement).value as ExpectedProblem)">
            <option v-for="(words, p) in problemChoiceWords" :key="p" :value="p">{{ words }}</option>
          </select>
          <template v-if="issue.problem === 'unexpected'">
            <span class="text-xs text-slate-500">in</span>
            <select :value="parentOf(issue)" class="field-compact mt-0 w-auto min-w-0" :disabled="!editable" :aria-label="`Reason ${i + 1}: inside`" data-issue-parent @change="setPath(i, [...JSON.parse(($event.target as HTMLSelectElement).value), nameOf(issue)])">
              <option v-for="o in parentOptions" :key="o.key" :value="o.key">{{ o.label }}</option>
            </select>
            <span v-if="LINE_BREAK.test(nameOf(issue))" class="min-w-0 flex-1 break-all font-mono text-xs text-slate-700" data-issue-name-fixed :title="'This name has a line break, which a text box can’t hold. To expect another name, remove this reason and add one.'">{{ nameWords(nameOf(issue)) }}</span>
            <input v-else :value="nameOf(issue)" class="field-compact mt-0 w-40 min-w-0 flex-1" :disabled="!editable" placeholder="Property name" :aria-label="`Reason ${i + 1}: the property that isn’t expected`" data-issue-name @input="setPath(i, [...issue.path.slice(0, -1), ($event.target as HTMLInputElement).value])">
            <span v-if="!LINE_BREAK.test(nameOf(issue)) && exactly(issue)" class="order-last basis-full pl-1 text-xs text-slate-500" data-issue-name-exactly>
              {{ nameOf(issue) === '' ? 'A property with an empty name: “”' : `Exactly ${exactly(issue)}` }}
            </span>
          </template>
          <span v-else-if="issue.problem === 'not_an_object'" class="text-xs text-slate-600">The Value itself</span>
          <select v-else :value="keyOf(issue.path)" class="field-compact mt-0 w-auto min-w-0 flex-1" :disabled="!editable" :aria-label="`Reason ${i + 1}: where`" data-issue-place @change="setPath(i, JSON.parse(($event.target as HTMLSelectElement).value))">
            <option v-for="o in placeOptions(issue)" :key="o.key" :value="o.key">{{ o.label }}</option>
          </select>
          <button v-if="editable" type="button" class="btn-icon btn-sm ml-auto" :aria-label="`Remove reason ${i + 1}`" data-issue-remove @click="remove(i)">✕</button>
        </li>
      </ul>
      <button v-if="editable && issues.length < EXPECTED_ISSUES_MAX" type="button" class="link self-start text-sm" data-issue-add @click="add">Add a reason</button>
    </div>

    <!-- Refused for its size: which limit -->
    <div v-else-if="kind === 'too_large'" class="flex flex-wrap items-center gap-2 text-sm text-slate-700" data-expected-limit>
      <span>Because</span>
      <select
        :value="expectation.kind === 'refused' && expectation.reason === 'too_large' ? expectation.limit : 'text'"
        class="field-compact mt-0 w-auto"
        :disabled="!editable"
        aria-label="Which limit"
        data-limit
        @change="emit('change', { kind: 'refused', reason: 'too_large', limit: ($event.target as HTMLSelectElement).value as 'text' | 'properties' })"
      >
        <option value="text">some text in it is too long</option>
        <option value="properties">it has too many values</option>
      </select>
    </div>
  </div>
</template>
