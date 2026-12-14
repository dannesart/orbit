// How a run is said (app/executions/words.ts), and what its pages never do: keep or fetch what a
// Console showed, or tell a Feature by its name rather than its contract.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ExecutionStep } from '../server/utils/executions'
import { isShownKey, shownFor, shownKey, stillCurrent, valuesFor } from '../app/executions/shown'
import { UNCONFIRMED_RUN, durationWords, handoff, outcomeWords, rejectionWords, runEnds, stepState, stepStory } from '../app/executions/words'

const PERSON = { id: 'p', version: 1 }
const BADGE = { id: 'b', version: 1 }
const labels = { 'p@1': 'Person · v1', 'b@1': 'Badge · v1' }
const step = (s: Partial<ExecutionStep> & Pick<ExecutionStep, 'outcome'>): ExecutionStep => ({ id: 'x', kind: 'feature', title: 'Transform', feature: { id: 'orbit.transform', version: 1 }, ...s }) as ExecutionStep

describe('What happened at a step, in words', () => {
  it('tells done, didn’t run, failed and not reached apart', () => {
    expect(stepState(step({ outcome: { kind: 'succeeded' } }))).toBe('succeeded')
    expect(stepState(step({ outcome: { kind: 'not_attempted', reason: 'not_configured' } }))).toBe('refused')
    expect(stepState(step({ outcome: { kind: 'failed', reason: 'pass_through_broken' } }))).toBe('failed')
    expect(stepState(step({ outcome: { kind: 'not_attempted', reason: 'not_reached' } }))).toBe('not_reached')
  })

  it('says what each step did, and why one didn’t, with the exact versions', () => {
    expect(stepStory(step({ kind: 'input', title: 'Input', feature: undefined, expects: PERSON, source: 'manual', output: PERSON, outcome: { kind: 'succeeded' } }), labels).says).toBe('Started with Person · v1, given by hand.')
    // Runs recorded before the Input, as they were recorded.
    expect(stepStory(step({ kind: 'example', title: 'Example data', feature: undefined, output: PERSON, outcome: { kind: 'succeeded' } }), labels).says).toBe('Started with Person · v1, from its Example data.')
    expect(stepStory(step({ kind: 'input', feature: undefined, outcome: { kind: 'not_attempted', reason: 'contract_mismatch', expected: PERSON, actual: { id: 'p', version: 2 } } }), labels).says).toMatch(/given v2, and it expects Person · v1/)
    expect(stepStory(step({ output: BADGE, mapping: { mappingId: 'm', version: 2, input: PERSON, output: BADGE }, outcome: { kind: 'succeeded' } }), labels).says).toBe('Made Badge · v1, with Mapping v2.')
    expect(stepStory(step({ feature: { id: 'orbit.console', version: 1 }, outcome: { kind: 'succeeded' } }), labels).says).toMatch(/Showed what reached it/)
    expect(stepStory(step({ outcome: { kind: 'not_attempted', reason: 'not_configured' } }), labels).says).toMatch(/no Mapping applied.*A draft never runs/)
    expect(stepStory(step({ outcome: { kind: 'not_attempted', reason: 'contract_mismatch', expected: PERSON, actual: { id: 'p', version: 2 } } }), labels).says).toMatch(/received v2, and its Mapping reads Person · v1/)
    expect(stepStory(step({ kind: 'example', outcome: { kind: 'not_attempted', reason: 'invalid_input', issues: [{ problem: 'missing', path: ['lastName'], expected: 'string' }] } }), labels))
      .toEqual({ says: expect.stringMatching(/Example data isn’t complete/), details: ['lastName is missing, and it’s required.'] })
    expect(stepStory(step({ outcome: { kind: 'failed', reason: 'threw', error: 'TypeError' } }), labels).says).toMatch(/TypeError.*isn’t kept/)
  })

  it('keeps what a step actually received and handed on apart from what it was meant to hand on', () => {
    const mapping = { mappingId: 'm', version: 2, input: PERSON, output: BADGE }
    // Example data that isn't valid: it declares Person v1, and handed nothing on.
    expect(handoff(step({ kind: 'example', feature: undefined, example: PERSON, outcome: { kind: 'not_attempted', reason: 'invalid_input', issues: [] } })))
      .toEqual({ received: null, handedOn: null, meant: PERSON })
    expect(handoff(step({ kind: 'example', feature: undefined, example: PERSON, output: PERSON, outcome: { kind: 'succeeded' } })))
      .toEqual({ received: null, handedOn: PERSON, meant: null })
    // The Input: what it was given and handed on; what it expected, only when nothing was.
    expect(handoff(step({ kind: 'input', feature: undefined, expects: PERSON, output: PERSON, outcome: { kind: 'succeeded' } }))).toEqual({ received: null, handedOn: PERSON, meant: null })
    expect(handoff(step({ kind: 'input', feature: undefined, expects: PERSON, outcome: { kind: 'not_attempted', reason: 'contract_mismatch', expected: PERSON, actual: BADGE } }))).toEqual({ received: null, handedOn: null, meant: PERSON })
    // A Transform that received Person v1 and failed: its Mapping builds Badge v1, and nothing was handed on.
    expect(handoff(step({ input: PERSON, mapping, outcome: { kind: 'failed', reason: 'invalid_output', issues: [] } })))
      .toEqual({ received: PERSON, handedOn: null, meant: BADGE })
    // Even an output on a step that didn't succeed is never said as handed on.
    expect(handoff(step({ input: PERSON, output: BADGE, mapping, outcome: { kind: 'failed', reason: 'threw', error: 'TypeError' } })).handedOn).toBeNull()
    expect(handoff(step({ input: PERSON, output: BADGE, mapping, outcome: { kind: 'succeeded' } }))).toEqual({ received: PERSON, handedOn: BADGE, meant: null })
  })

  it('says why a Value was refused plainly, by place and kind, never the Value; and that nothing ran', () => {
    const label = (r: { id: string; version: number }) => labels[`${r.id}@${r.version}` as keyof typeof labels] ?? `v${r.version}`
    expect(rejectionWords({ reason: 'invalid_value', issues: [{ problem: 'missing', path: ['lastName'], expected: 'string' }] }, label))
      .toEqual({ says: 'It isn’t quite what its Input expects, so nothing ran.', details: ['lastName is missing, and it’s required.'] })
    expect(rejectionWords({ reason: 'too_large', limit: 'text' }, label).says).toMatch(/longer than Orbit takes.*nothing ran/)
    expect(rejectionWords({ reason: 'not_found' }, label).says).toMatch(/can’t be found.*nothing ran/)
    expect(rejectionWords({ reason: 'invalid_contract', definition: PERSON, issues: [] }, label).says).toBe('Person · v1 can’t be used as a whole here, so nothing ran.')
  })

  it('never says nothing ran when running couldn’t be confirmed', () => {
    expect(UNCONFIRMED_RUN).not.toMatch(/nothing ran|didn’t run/i)
    expect(UNCONFIRMED_RUN).toMatch(/Check Executions/)
  })

  it('says the run in a sentence, and how long it took', () => {
    expect(outcomeWords({ outcome: 'succeeded', stoppedAt: null, steps: { total: 3, succeeded: 3 } })).toBe('Succeeded: all 3 steps')
    expect(outcomeWords({ outcome: 'failed', stoppedAt: 'Transform', steps: { total: 3, succeeded: 1 } })).toBe('Stopped at Transform')
    expect(durationWords('2026-12-14T00:00:00.000Z', '2026-12-14T00:00:00.120Z')).toBe('Under a second')
    expect(durationWords('2026-12-14T00:00:00.000Z', '2026-12-14T00:00:02.400Z')).toBe('2 seconds')
  })
})

describe('What a Console showed, in the browser', () => {
  const kept = { account: 'robin@example.com', shown: [{ stepId: 's', data: { age: 7719 } }] }
  it('is only for the account that ran it', () => {
    expect(shownFor(kept, 'robin@example.com')).toEqual(kept.shown)
    expect(shownFor(kept, 'daniel@example.com')).toBeNull()
    expect(shownFor(kept, null)).toBeNull()
    expect(shownFor(kept, undefined)).toBeNull()
    expect(shownFor(null, 'robin@example.com')).toBeNull()
  })
  it('is forgotten whenever the signed-in account changes', () => {
    expect(isShownKey(shownKey('e1'))).toBe(true)
    expect(isShownKey('account')).toBe(false)
    const plugin = readFileSync(join(import.meta.dirname, '..', 'app/plugins/forget-shown.client.ts'), 'utf8')
    expect(plugin).toContain('watch(() => account.value?.email ?? null')
    expect(plugin).toContain('clearNuxtState(isShownKey)')
  })
})

describe('The Executions pages', () => {
  const source = (f: string) => readFileSync(join(import.meta.dirname, '..', f), 'utf8')
  it('never fetch or keep what a Console showed: it’s only ever the answer to running it, in this tab', () => {
    const page = source('app/pages/w/[id]/executions/[executionId].vue')
    expect(page).toContain('useState<KeptShown | null>(shownKey(id.value), () => null)')
    expect(page).toContain('shownFor(kept.value, account.value?.email)')
    expect(page).not.toMatch(/localStorage|sessionStorage/)
    expect(source('app/pages/w/[id]/executions/new.vue')).not.toMatch(/localStorage|sessionStorage/)
  })
  it('never claim nothing ran unless the server said so; Run again opens a new run, with nothing given yet', () => {
    const run = source('app/pages/w/[id]/executions/new.vue')
    expect(run).not.toContain('That didn’t work, and nothing ran')
    expect(run).toContain('UNCONFIRMED_RUN')
    const page = source('app/pages/w/[id]/executions/[executionId].vue')
    expect(page).toContain('Run again starts a new execution of the Workflow as it’s saved now, with what you give it then. This one stays as it ran.')
    expect(page).toContain(':to="newExecutionPath(ws.id, e.workflow.id)"')
    expect(page).not.toContain('method: \'POST\'') // it runs nothing itself
  })

  it('starts every run empty, uses the sample only when chosen, keeps nothing given, and sends the Value itself', () => {
    const run = source('app/pages/w/[id]/executions/new.vue')
    expect(run).toContain('const values = ref<AuthoredObject>({})')
    expect(run).toMatch(/watch\(\(\) => `\$\{chosen\.value\}\|\$\{expects\.value\?\.id\}@\$\{expects\.value\?\.version\}`, \(\) => \{ values\.value = \{\} \}\)/)
    // The sample is copied in by one deliberate action, and nowhere else.
    expect(run.match(/entry\.value\.sample/g)).toHaveLength(1)
    expect(run).toContain('data-use-sample')
    expect(run).toContain('body: { workflowId, input: { definition: { id: expects.value!.id, version: expects.value!.version }, value: readiness.value.data } }')
    expect(run).not.toMatch(/useState<[^>]*Authored|localStorage|sessionStorage|useCookie/)
  })
  it('tell a pass-through step by its contract kind, never by which Feature it is', () => {
    for (const f of ['app/pages/w/[id]/executions/[executionId].vue', 'app/executions/words.ts']) expect(source(f)).not.toContain('\'orbit.console\'')
  })
})

describe('A run’s answer belongs to who started it, where (#101 review)', () => {
  const started = { account: 'robin@example.com', workspace: 'w1' }
  it('is current only for the same account, signed in, in the same workspace', () => {
    expect(stillCurrent(started, { account: 'robin@example.com', workspace: 'w1' })).toBe(true)
    expect(stillCurrent(started, { account: 'daniel@example.com', workspace: 'w1' })).toBe(false) // another account signed in
    expect(stillCurrent(started, { account: null, workspace: 'w1' })).toBe(false) // signed out
    expect(stillCurrent(started, { account: undefined, workspace: 'w1' })).toBe(false)
    expect(stillCurrent(started, { account: 'robin@example.com', workspace: 'w2' })).toBe(false) // another workspace
    expect(stillCurrent(null, { account: 'robin@example.com', workspace: 'w1' })).toBe(false)
  })

  const run = readFileSync(join(import.meta.dirname, '..', 'app/pages/w/[id]/executions/new.vue'), 'utf8').replace(/\r\n/g, '\n')
  const body = (from: string, to: string) => run.slice(run.indexOf(from), run.indexOf(to, run.indexOf(from)))
  it('captures who and where before asking, and never keeps, shows or follows a late answer', () => {
    const fn = body('async function run()', '\n}\n')
    const capture = fn.indexOf('const started: RunContext = { account: account.value.email, workspace: ws.value.id }')
    expect(capture).toBeGreaterThan(-1)
    expect(capture).toBeLessThan(fn.indexOf('await $fetch'))
    expect(fn).toContain('`/api/workspaces/${started.workspace}/executions`')
    // Success: checked before anything is kept or followed, and kept for the account that started it.
    const success = fn.slice(fn.indexOf('await $fetch'), fn.indexOf('} catch (e) {'))
    expect(success.indexOf('if (!current()) return')).toBeGreaterThan(-1)
    expect(success.indexOf('if (!current()) return')).toBeLessThan(success.indexOf('useState<KeptShown'))
    expect(success).toContain('() => ({ account: started.account, shown: answer.shown, values: answer.values })')
    expect(success).toContain('navigateTo(executionPath(started.workspace,')
    expect(success).not.toMatch(/account\.value!?\.email|ws\.value\.id/)
    // A refusal is said only where it was asked.
    const failure = fn.slice(fn.indexOf('} catch (e) {'))
    expect(failure.indexOf('if (!here) return')).toBeLessThan(failure.indexOf('problem.value ='))
  })

  it('clears what was given, and what was said, when the account or the workspace changes', () => {
    expect(run).toContain('watch(() => `${account.value?.email ?? \'\'}|${ws.value.id}`, (now, before) => {')
    const cleared = body('watch(() => `${account.value?.email', '\n})\n')
    for (const reset of ['values.value = {}', 'problem.value = null', 'confirmingSample.value = false', 'chosen.value = null']) expect(cleared).toContain(reset)
  })

  it('reads the contract again in full after a stale answer or a failure: the Workflow and the Definitions, starting empty', () => {
    const again = body('async function readContractAgain()', '\n}\n')
    expect(again).toContain('values.value = {}')
    expect(again).toContain('await Promise.all([refreshDetail(), refreshCatalogue()])')
    expect(body("else if (reason === 'stale_contract')", '} else if')).toContain('await readContractAgain()')
    expect((run.match(/data-read-again @click="readContractAgain\(\)"/g) ?? []).length).toBe(2) // could not read it; a version not found
    expect(run).not.toContain('@click="refreshDetail()"')
  })
})

describe('What entered the Workflow and what came out of it, on the run’s page', () => {
  const label = (r: { id: string; version: number }) => (r.id === 'p' ? 'Person' : 'Badge') + ` · v${r.version}`
  const input = step({ kind: 'input', title: 'Input', feature: undefined, expects: PERSON, source: 'manual', output: PERSON, outcome: { kind: 'succeeded' } })
  const made = step({ input: PERSON, output: BADGE, outcome: { kind: 'succeeded' } })

  it('names the exact versions from the record, and an output only when the run succeeded', () => {
    expect(runEnds({ outcome: 'succeeded', stoppedAt: null, run: [input, made] }, label)).toMatchObject({ input: PERSON, output: BADGE })
    // Stopped after the Input handed on: never its Value as the output.
    const stopped = runEnds({ outcome: 'failed', stoppedAt: 'Transform', run: [input, step({ input: PERSON, outcome: { kind: 'not_attempted', reason: 'not_configured' } })] }, label)
    expect(stopped).toMatchObject({ input: PERSON, output: null, outputAbsent: 'It stopped at Transform, so the Workflow handed nothing on.' })
    // A run recorded from Example data: why its information isn't here.
    const legacy = runEnds({ outcome: 'succeeded', stoppedAt: null, run: [step({ kind: 'example', feature: undefined, example: PERSON, output: PERSON, outcome: { kind: 'succeeded' } }), made] }, label)
    expect(legacy).toMatchObject({ input: PERSON, output: BADGE, inputAbsent: expect.stringMatching(/Example data.*isn’t kept.*can’t be shown/) })
    expect(runEnds({ outcome: 'succeeded', stoppedAt: null, run: [input, made] }, label).inputAbsent).toMatch(/shown only to whoever ran it.*doesn’t keep it/)
  })

  it('shows the Values only to the account that ran it', () => {
    const values = { input: { definition: PERSON, data: { name: 'Ada' } }, output: null }
    const kept = { account: 'robin@example.com', shown: [], values }
    expect(valuesFor(kept, 'robin@example.com')).toEqual(values)
    expect(valuesFor(kept, 'daniel@example.com')).toBeNull()
    expect(valuesFor(kept, null)).toBeNull()
    expect(valuesFor({ account: 'robin@example.com', shown: [] }, 'robin@example.com')).toBeNull() // kept before there were values
  })

  it('reads them from this tab only, never fetches or keeps them, and keeps the steps below', () => {
    const page = readFileSync(join(import.meta.dirname, '..', 'app/pages/w/[id]/executions/[executionId].vue'), 'utf8')
    expect(page).toContain('const values = computed(() => valuesFor(kept.value, account.value?.email))')
    expect(page).toContain('<ShownData v-if="ends.output && values?.output" :data="values.output.data" />')
    expect(page.indexOf('data-run-input')).toBeLessThan(page.indexOf('data-execution-steps'))
    expect(page).not.toMatch(/localStorage|sessionStorage/)
  })
})
