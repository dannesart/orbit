// Mission 9.3.3, the experience: how Test runs and results are said (app/testRuns/words.ts), and what its
// pages hold to. Verdicts come from Orbit's one judgement (judge), as the server records them; these words
// never decide anything. What a browser shows is checked by hand (the review's screenshots).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DefinitionRef, Issue } from '../shared/features/definitions'
import type { Expectation } from '../shared/features/testCases'
import { type Seen, judge } from '../shared/features/testResults'
import type { ExpectationView } from '../server/utils/testRuns'
import type { TestStatus } from '../server/utils/testRuns'
import {
  MARK_WORDS, OUTCOME_WORDS, UNCONFIRMED_TEST_RUN, actualView, changedSinceWords, countsWords, coverageWords, expectedView,
  outcomeMark, runFailureOf, runTitle, suiteRunningWords, suiteStatus, testRunPath, verdictWhy,
} from '../app/testRuns/words'

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const P1: DefinitionRef = { id: 'p', version: 1 }
const P2: DefinitionRef = { id: 'p', version: 2 }
const label = (r: DefinitionRef) => `Person · v${r.version}`
const SUCCEEDS: Expectation = { kind: 'succeeds' }
const TOO_LONG: Expectation = { kind: 'refused', reason: 'too_large', limit: 'text' }
const TWO: Expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }, { problem: 'unexpected', path: ['nickname'] }] }
const missing = (name: string): Issue => ({ problem: 'missing', path: [name], expected: 'string' })
const unexpected = (name: string): Issue => ({ problem: 'unexpected', path: [name] })
const invalid = (...issues: Issue[]): Seen => ({ kind: 'refused', rejection: { reason: 'invalid_value', issues } })
const ran = (outcome: 'succeeded' | 'failed'): Seen => ({ kind: 'executed', outcome })
/** The expectation as a view gives it: an expected refusal's reasons with how many there are. */
const view = (e: Expectation): ExpectationView => (e.kind === 'refused' && e.reason === 'invalid_value' ? { ...e, issues: [...e.issues], total: e.issues.length } : e)
/** A result as the server records it: judged by Orbit's one judgement. */
const result = (e: Expectation, seen: Seen) => {
  const j = judge(e, seen)
  return { verdict: j.verdict, observed: j.observed, met: j.met ? [...j.met] : null, executionId: null, testCase: { expectation: view(e) } }
}

describe('A Test result at a glance', () => {
  it('names each verdict and outcome in words, never by colour alone; an incomplete run looks like one that couldn’t run', () => {
    expect(MARK_WORDS).toEqual({ passed: 'Passed', failed: 'Failed', not_run: 'Couldn’t run', never: 'Not run yet' })
    expect(OUTCOME_WORDS).toEqual({ passed: 'Passed', failed: 'Failed', incomplete: 'Incomplete' })
    expect(outcomeMark('incomplete')).toBe('not_run')
    expect(outcomeMark('failed')).toBe('failed')
    expect(source('app/testRuns/VerdictBadge.vue')).toMatch(/aria-hidden="true"[\s\S]*\{\{ said \}\}/) // the mark is decoration; the word is what's read
  })

  it('counts a run’s results plainly, and calls a run by what it set out to run', () => {
    expect(countsWords({ passed: 4, failed: 0, notRun: 0 })).toBe('All 4 passed')
    expect(countsWords({ passed: 1, failed: 0, notRun: 0 })).toBe('It passed')
    expect(countsWords({ passed: 2, failed: 1, notRun: 1 })).toBe('2 passed · 1 failed · 1 couldn’t run')
    expect(countsWords({ passed: 0, failed: 0, notRun: 3 })).toBe('3 couldn’t run')
    expect(runTitle({ scope: 'suite', intended: 6 })).toBe('Run of the whole suite (6 Test cases)')
    expect(runTitle({ scope: 'case', intended: 1 }, 'Ada')).toBe('Run of “Ada”')
    expect(testRunPath('w', 'f', 'r')).toBe('/w/w/workflows/f/tests/runs/r')
  })

  it('says why, in one line, from what was expected and what happened: every way to pass, fail or not run', () => {
    const why = (e: Expectation, seen: Seen) => verdictWhy(result(e, seen), label)
    // Passed
    expect(why(SUCCEEDS, ran('succeeded'))).toBe('Accepted, and the run succeeded')
    expect(why(TOO_LONG, { kind: 'refused', rejection: { reason: 'too_large', limit: 'text' } })).toBe('Refused for its size, as expected')
    expect(why(TWO, invalid(missing('firstName'), unexpected('nickname'), missing('age')))).toBe('Refused for all 2 expected reasons')
    // Failed: what was expected, against what happened
    expect(why(SUCCEEDS, ran('failed'))).toBe('Accepted, but the run stopped')
    expect(why(SUCCEEDS, invalid(missing('firstName')))).toBe('Expected success, but it was refused')
    expect(why(TWO, ran('succeeded'))).toBe('Expected a refusal, but it was accepted')
    expect(why(TWO, invalid(missing('firstName')))).toBe('1 expected reason didn’t occur')
    expect(why(TWO, invalid(missing('age')))).toBe('None of the 2 expected reasons occurred')
    expect(why(TWO, { kind: 'refused', rejection: { reason: 'too_large', limit: 'text' } })).toBe('Expected a refusal for named reasons, but it was refused for its size')
    expect(why(TOO_LONG, { kind: 'refused', rejection: { reason: 'too_large', limit: 'properties' } })).toBe('Refused for how many values it has, not because its text is too long')
    expect(why(TOO_LONG, invalid(missing('firstName')))).toBe('Expected a refusal for its size, but it was refused for other reasons')
    // Couldn't run: never judged, so never passed or failed
    expect(why(SUCCEEDS, { kind: 'input_mismatch', expected: P2, actual: P1 })).toBe('Written for Person · v1, while the Workflow starts with Person · v2')
    expect(why(SUCCEEDS, { kind: 'refused', rejection: { reason: 'not_found' } })).toBe('Its Definition version can’t be found in this workspace')
    expect(why(TWO, { kind: 'refused', rejection: { reason: 'invalid_contract', definition: P1, issues: [] } })).toBe('Person · v1 can’t be used here as a whole')
    // The line never contradicts the verdict.
    for (const [e, seen] of [[SUCCEEDS, ran('failed')], [TWO, invalid(missing('firstName'))], [TOO_LONG, ran('succeeded')]] as const) {
      expect(result(e, seen).verdict).toBe('failed')
      expect(why(e, seen)).not.toMatch(/as expected|all \d+ expected|run succeeded$/i)
    }
  })

  it('says an earlier result is earlier, and why: the Test case changed, or the Workflow runs differently now', () => {
    expect(changedSinceWords({ testCase: true, composition: true })).toBeNull()
    expect(changedSinceWords({ testCase: false, composition: true })).toBe('The Test case has changed since')
    expect(changedSinceWords({ testCase: true, composition: false })).toBe('The Workflow runs differently now')
    expect(changedSinceWords({ testCase: false, composition: false })).toBe('The Test case has changed since, and the Workflow runs differently now')
  })

  it('says the whole suite at a glance from its last run, and claims no outcome for a suite that run no longer covers', () => {
    const WHOLE = { whole: true, composition: true, missing: [], changed: [] }
    const suite = (over: Partial<NonNullable<TestStatus['suite']>>): TestStatus['suite'] => ({
      runId: 'r', startedAt: '2026-12-18T15:00:00.000Z', outcome: 'passed', intended: 2, counts: { passed: 2, failed: 0, notRun: 0 }, covers: WHOLE, ...over,
    })
    expect(suiteStatus(null)).toEqual({ mark: 'never', words: 'Not run yet', detail: null })
    expect(suiteStatus(suite({}))).toEqual({ mark: 'passed', words: 'All tests passed', detail: null })
    expect(suiteStatus(suite({ outcome: 'failed', counts: { passed: 1, failed: 1, notRun: 0 } }))).toEqual({ mark: 'failed', words: '1 of 2 failed', detail: null })
    expect(suiteStatus(suite({ outcome: 'failed', intended: 7, counts: { passed: 4, failed: 2, notRun: 1 } })).words).toBe('2 of 7 failed')
    expect(suiteStatus(suite({ outcome: 'incomplete', counts: { passed: 1, failed: 0, notRun: 1 } }))).toEqual({ mark: 'incomplete', words: '1 of 2 couldn’t run', detail: null })
    // Changed since: whatever the last run's outcome, none is claimed; what changed is said with it.
    for (const outcome of ['passed', 'failed', 'incomplete'] as const) {
      expect(suiteStatus(suite({ outcome, covers: { whole: false, composition: true, missing: ['x'], changed: [] } }))).toEqual({ mark: 'changed', words: 'Changed since last run', detail: 'Since it ran: 1 Test case written.' })
    }
    expect(suiteStatus(suite({ covers: { whole: false, composition: false, missing: [], changed: [] } })).detail).toBe('Since it ran: the Workflow runs differently.')
    expect(suiteRunningWords(7)).toBe('Running 7 Test cases…')
    expect(suiteRunningWords(1)).toBe('Running 1 Test case…')
  })

  it('never says a suite passed for a suite it didn’t run: what’s new or changed since is said', () => {
    expect(coverageWords({ whole: true, composition: true, missing: [], changed: [] })).toBe('It covers the suite as it is now.')
    expect(coverageWords({ whole: false, composition: true, missing: ['a'], changed: [] })).toBe('Since it ran: 1 Test case written.')
    expect(coverageWords({ whole: false, composition: false, missing: [], changed: ['a', 'b'] })).toBe('Since it ran: 2 Test cases changed and the Workflow runs differently.')
    expect(coverageWords({ whole: false, composition: false, missing: ['a'], changed: ['b'] })).toBe('Since it ran: 1 Test case written, 1 Test case changed and the Workflow runs differently.')
  })
})

describe('What was expected, and what happened: always apart', () => {
  it('says the expectation as its revision has it, each expected reason with whether it occurred (judged on all of them)', () => {
    const r = result(TWO, invalid(missing('firstName'), missing('age')))
    expect(expectedView(r.testCase.expectation, r.met)).toEqual({
      says: 'A refusal, for these 2 reasons',
      reasons: [{ words: 'firstName is missing', met: true }, { words: 'nickname isn’t expected', met: false }],
      more: null,
    })
    expect(expectedView({ kind: 'succeeds' }, null).says).toBe('Success: accepted, and the run succeeds')
    expect(expectedView({ kind: 'refused', reason: 'too_large', limit: 'properties' }, null).says).toBe('A refusal: it has too many values')
    // Not judged (it couldn't run): whether a reason occurred isn't known, and isn't guessed.
    expect(expectedView(view(TWO), null).reasons.map((x) => x.met)).toEqual([null, null])
    // A view shows the first expected reasons (8 KiB); every flag is kept, so the rest are still counted.
    const shown: ExpectationView = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['a'] }], total: 4 }
    expect(expectedView(shown, [true, true, false, true]).more).toEqual({ count: 3, met: 2 })
  })

  it('says what happened as recorded: the boundary’s first reasons and how many more, or the Execution’s outcome, or why it wasn’t judged', () => {
    expect(actualView({ kind: 'refused', reason: 'invalid_value', issues: [missing('firstName')], total: 3 }, label)).toEqual({ says: 'Refused, for 3 reasons', reasons: ['firstName is missing'], more: 2 })
    expect(actualView({ kind: 'executed', outcome: 'succeeded' }, label).says).toBe('Accepted, and the run succeeded')
    expect(actualView({ kind: 'executed', outcome: 'failed' }, label).says).toBe('Accepted, but the run stopped')
    expect(actualView({ kind: 'refused', reason: 'too_large', limit: 'text' }, label).says).toBe('Refused: its text is too long')
    expect(actualView({ kind: 'input_mismatch', expected: P2, actual: P1 }, label).says).toBe('Not judged: it’s written for Person · v1, and the Workflow starts with Person · v2')
    expect(actualView({ kind: 'refused', reason: 'not_found' }, label).says).toBe('Not judged: its Definition version can’t be found in this workspace')
  })

  it('shows them as two parts, Expected and What happened, never blended, and never any Value', () => {
    const evidence = source('app/testRuns/ResultEvidence.vue')
    expect(evidence).toMatch(/data-result-expected[\s\S]*>Expected<[\s\S]*data-result-actual[\s\S]*>What happened</)
    expect(evidence).not.toMatch(/input_value|\.value\b(?!s)|valueSummary/)
    // Long lists: the first few, the rest when asked.
    expect(evidence).toContain('slice(0, FIRST)')
    expect(evidence).toMatch(/:aria-expanded="allExpected"[\s\S]*:aria-expanded="allActual"/)
  })
})

describe('Running, and what its answer means', () => {
  const failure = (status: number | undefined, data?: unknown) => runFailureOf(status === undefined ? new Error('network') : { statusCode: status, data })

  it('treats only the server’s own refusals, not found and signed out as “nothing ran”; anything else is unconfirmed', () => {
    expect(failure(422, { statusMessage: 'This Workflow has no Test cases to run yet.', data: { reason: 'empty_suite' } })).toEqual({ kind: 'refused', words: 'This Workflow has no Test cases to run yet.', problems: [] })
    expect(failure(422, { statusMessage: 'Its Input isn’t set up.', data: { reason: 'not_runnable', problems: ['Its Input isn’t set up.', 'Another'] } })).toEqual({ kind: 'refused', words: 'Its Input isn’t set up.', problems: ['Its Input isn’t set up.', 'Another'] })
    expect(failure(404, { data: { reason: 'not_found' } })).toEqual({ kind: 'not_found' })
    expect(failure(401)).toEqual({ kind: 'signed_out' })
    for (const status of [500, 502, 503, 504, 422, undefined]) expect(failure(status), String(status)).toEqual({ kind: 'unconfirmed' }) // a bare 422 isn't the server's refusal
    expect(UNCONFIRMED_TEST_RUN).toMatch(/couldn’t confirm whether it ran/)
  })

  it('only ever shows an answer to whoever started it, here; and reads what was recorded again after any answer', () => {
    const runner = source('app/testRuns/runner.ts')
    expect(runner).toContain('const authority = runAuthority()')
    expect(runner).toContain('onBeforeUnmount(() => authority.end())')
    expect(runner).toMatch(/if \(!present\(\)\) return null/)
    expect(runner).toContain('clearNuxtData(executionsKey(started.workspace))')
    expect(source('app/pages/w/[id]/workflows/[workflowId]/tests/index.vue')).toContain('await runner.run(undefined, () => refreshStatus())')
    expect(source('app/testRuns/TestCaseResults.vue')).toMatch(/await runner\.run\(props\.testCaseId, async \(\) => \{\n\s*clearNuxtData\(testStatusKey[^\n]*\n\s*await props\.history\.refresh\(\)/)
  })

  it('keeps running from the click until the result has been read: never a gap with the old result and no running', () => {
    const runner = source('app/testRuns/runner.ts')
    // Running ends in one place only, after what was recorded has been read again, with the answer set first.
    expect(runner.match(/running\.value = false/g)).toHaveLength(1)
    expect(runner).toMatch(/await readAgain\(\)[\s\S]*answer\.value = said\n\s*return said\n\s*\} finally \{\n\s*running\.value = false/)
  })
})

describe('The places, as built', () => {
  const suite = source('app/pages/w/[id]/workflows/[workflowId]/tests/index.vue')
  const header = source('app/workflows/WorkflowPlaceHeader.vue')
  const results = source('app/testRuns/TestCaseResults.vue')
  const editor = source('app/testCases/TestCaseEditor.vue')
  const run = source('app/pages/w/[id]/workflows/[workflowId]/tests/runs/[runId].vue')

  it('runs the suite from its own toolbar: neutral, beside New Test case, for every member; Run is its Executions’ (no split Run, nothing in the header)', () => {
    expect(suite).toMatch(/data-test-suite-toolbar[\s\S]*class="btn-secondary max-sm:flex-1"[\s\S]*data-run-suite[\s\S]*data-new-test-case/)
    expect(suite).not.toMatch(/v-if="suite!\.mayEdit"[^>]*data-run-suite/) // not only for those who may edit
    expect(header).not.toMatch(/run-suite|tests\/runs|split|Test suite[^']*Run|data-overview-run|newExecutionPath/i)
    expect(suite).not.toMatch(/data-workflow-run|newExecutionPath/)
  })

  it('shows each Test case’s latest verdict, an earlier one as earlier, and the whole suite as a compact status beside its count, opening its last run', () => {
    expect(suite).toContain(':mark="latestOf.get(t.id)?.verdict ?? \'never\'" :earlier="!!changedOf(t.id)"')
    expect(suite).toContain('data-test-case-changed')
    // No full-width banner: the status sits beside the count, in the toolbar, and links to the last run.
    expect(suite).not.toMatch(/data-suite-last-run|data-suite-never-run/)
    expect(suite).toMatch(/data-test-suite-toolbar[\s\S]*data-test-suite-count[\s\S]*<SuiteStatus[\s\S]*:run-path="status\.suite \? testRunPath\(ws\.id, workflow!\.id, status\.suite\.runId\) : null"[\s\S]*:running="running"[\s\S]*data-run-suite/)
    const status = source('app/testRuns/SuiteStatus.vue')
    expect(status).toMatch(/<component\s+:is="plain \? 'span' : NuxtLink"\s+v-else-if="suite && runPath"\s+:to="plain \? undefined : runPath"/)
    expect(status).toContain('suiteStatus(props.suite)')
    expect(status).toContain(':title="said.detail ?? undefined"') // what changed since, for those who ask
    // The overview says it the same way, beside its count.
    expect(source('app/pages/w/[id]/workflows/[workflowId]/index.vue')).toMatch(/data-overview-test-count[\s\S]*<SuiteStatus/)
  })

  it('shows a suite, a Test case and the overview once how they fared is known too, so nothing moves as it arrives', () => {
    // How they fared, and the person's own suggestions (M10.2), are known before the suite is shown.
    expect(suite).toContain("((status.value || statusError.value) && suggestionsKnown.value ? 'ready' : 'loading')")
    expect(suite).toContain("(suggestionsKnown.value ? 'empty' : 'loading')")
    const page = source('app/pages/w/[id]/workflows/[workflowId]/tests/[testCaseId].vue')
    expect(page).toContain('const opened = computed(() => !!testCase.value && (!!results.value || !!resultsError.value))')
    expect(page).toMatch(/v-else-if="!opened"[\s\S]*<TestCaseEditor[^>]*:history="history"/)
    expect(results).not.toContain('useFetch') // its page reads them, with the Test case
    expect(source('app/pages/w/[id]/workflows/[workflowId]/index.vue')).toContain('(suite?.testCases.length && !testStatus && !testStatusError)')
  })

  it('says it’s running in place, from the click until the result, without moving anything: the same width, the result where it was', () => {
    for (const [file, idle] of [[suite, 'Run the suite'], [results, 'Run it']] as const) {
      expect(file).toContain('<Spinner v-if="running" />')
      expect(file).toContain(`<span class="col-start-1 row-start-1" :class="{ invisible: running }">${idle}</span>`)
      expect(file).toContain('<span class="col-start-1 row-start-1" :class="{ invisible: !running }">Running…</span>')
    }
    // The latest result stays where it is, quieter, under "Running it…" (laid over it, taking no room).
    expect(results).toMatch(/:class="\{ 'opacity-30': running \}"[\s\S]*v-if="running" class="pointer-events-none absolute/)
    expect(results).toContain('<template v-if="running"><Spinner />Running it…</template>')
  })

  it('keeps a Test case’s history a step away: its latest result first, earlier ones when asked, evidence on demand', () => {
    expect(results).toMatch(/data-latest-result[\s\S]*data-earlier-toggle[\s\S]*v-if="showEarlier"/)
    expect(results).toContain(':open="latest.verdict !== \'passed\'"')
    expect(source('app/testRuns/ResultCard.vue')).toMatch(/const shown = ref\(props\.open\)[\s\S]*<ResultEvidence v-if="shown"/)
  })

  it('runs a Test case as saved only: with unsaved changes, Run it waits and says why', () => {
    expect(results).toContain(':disabled="unsaved || running"')
    expect(results).toContain('Save first: a run uses the saved Test case.')
    expect(editor).toMatch(/<TestCaseResults[\s\S]*:key="testCase\.current\.revision"[\s\S]*:unsaved="dirty \|\| saving"/)
    // Beside the authored answers, never among them; the Value drawer is untouched by running.
    expect(editor.indexOf('<TestCaseResults')).toBeGreaterThan(editor.indexOf('data-test-case-side'))
    expect(source('app/testCases/TestValueDrawer.vue')).not.toMatch(/runs|TestCaseResults|verdict/i)
  })

  it('gives each run its own record, with the full attention of a focused page and the way back to its Test suite', () => {
    expect(run).toContain('<FocusedContext :back="testSuitePath(ws.id, id)" back-label="Back to its Test suite"')
    expect(run).not.toContain('WorkflowPlaceHeader')
    expect(run).toContain(':open="r.verdict !== \'passed\' || run.results.length === 1"')
  })
})
