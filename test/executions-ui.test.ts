// How a run is said (app/executions/words.ts), and what its pages never do: keep or fetch what a
// Console showed, or tell a Feature by its name rather than its contract.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ExecutionStep } from '../server/utils/executions'
import { isShownKey, runAuthority, shownFor, shownKey, stillCurrent, valuesFor } from '../app/executions/shown'
import { orderedProperties } from '../app/executions/order'
import type { Field } from '../shared/features/definitions'
import { UNCONFIRMED_RUN, durationWords, executionCountWords, handoff, outcomeWords, rejectionWords, runEnds, stepState, stepStory } from '../app/executions/words'
import { EXECUTIONS_SHOWN } from '../shared/features/executions'
import { EXECUTIONS_SHOWN as SERVER_SHOWN } from '../server/utils/executions'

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
    // A Test run's Execution says so: a Test case gave its Input (never which Value).
    expect(stepStory(step({ kind: 'input', title: 'Input', feature: undefined, expects: PERSON, source: 'test_case', output: PERSON, outcome: { kind: 'succeeded' } }), labels).says).toBe('Started with Person · v1, given by a Test case.')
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
  it('count a Workflow’s runs from its list, and never call a limited list a total', () => {
    expect([0, 1, 5, 49].map(executionCountWords)).toEqual(['No Executions yet', '1 Execution', '5 Executions', '49 Executions'])
    expect(executionCountWords(EXECUTIONS_SHOWN)).toBe('Latest 50 Executions') // as many as a list shows: maybe more exist
    expect(SERVER_SHOWN).toBe(EXECUTIONS_SHOWN) // the server reads exactly as many as the page counts against
  })

  it('give a Workflow’s Executions the Test suite toolbar’s layout: its count to the left once known, Run neutral to the right, always', () => {
    const place = source('app/pages/w/[id]/workflows/[workflowId]/executions.vue')
    const suite = source('app/pages/w/[id]/workflows/[workflowId]/tests/index.vue')
    const ROW = 'class="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-3"'
    expect(suite).toContain(`${ROW} data-test-suite-toolbar`)
    expect(place).toContain(`<div ${ROW} data-executions-toolbar>`) // Run as soon as the Workflow is: loading, failed, empty or listed
    // The count only once the list has answered (never "No Executions yet" before then), its line holding its height meanwhile.
    expect(place).toContain(`<p class="min-h-5 text-sm text-slate-500" data-executions-count><template v-if="(state === 'ready' || state === 'empty') && count !== null">{{ executionCountWords(count) }}</template></p>`)
    expect(place).toMatch(/<div class="flex flex-wrap gap-3 max-sm:w-full">\s*<NuxtLink :to="newExecutionPath\(ws\.id, workflow!\.id\)" class="btn-secondary max-sm:flex-1" data-workflow-run>\s*<WorkspaceNavIcon name="executions" class="size-4" \/>\s*Run/)
    const list = source('app/executions/ExecutionsList.vue')
    expect(list).toContain('<slot name="header" :state="state" :count="data?.executions.length ?? null" />') // the list's own answer: no other query
    expect(list).toContain('<NuxtLink v-if="!withinWorkflow" :to="newExecutionPath(') // the workspace's empty list keeps New execution
    expect(source('app/pages/w/[id]/executions/index.vue')).not.toMatch(/executionCountWords|data-workflow-run/) // the workspace's Executions are unchanged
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
    // Checked before anything is said, and before a 401 touches the account (a late 401 never signs out another context).
    const check = failure.indexOf('if (!current()) return')
    expect(check).toBeGreaterThan(-1)
    expect(check).toBeLessThan(failure.indexOf('account.value = null'))
    expect(check).toBeLessThan(failure.indexOf('problem.value ='))
    // Presentation authority comes from the page's runAuthority, ended with its context.
    expect(fn).toContain('const mayPresent = authority.begin(started)')
    expect(run).toContain('onBeforeUnmount(() => authority.end())')
    expect(body('watch(() => `${account.value?.email', '\n})\n')).toContain('authority.end()')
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
    expect(page).toContain('<ShownData v-if="ends.output && values?.output" :data="values.output.data" :fields="fieldsOf(values.output.definition)" :resolve="resolve" />')
    expect(page.indexOf('data-run-input')).toBeLessThan(page.indexOf('data-execution-steps'))
    expect(page).not.toMatch(/localStorage|sessionStorage/)
  })
})

describe('A pending run’s authority to present its answer (#101 final review)', () => {
  const ctx = { account: 'robin@example.com', workspace: 'w1' }
  it('lasts only while the context it started in lasts: a return to the same account and workspace never revives it', () => {
    const authority = runAuthority()
    const pending = authority.begin(ctx)
    expect(pending(ctx)).toBe(true)
    authority.end() // signed out (or left the page, or another workspace)...
    expect(pending(ctx)).toBe(false) // ...and back as the same account, in the same workspace: still ended
    expect(pending({ account: null, workspace: 'w1' })).toBe(false)
    // A run started afresh in the new context may present its own answer.
    const next = authority.begin(ctx)
    expect(next(ctx)).toBe(true)
    expect(next({ account: 'daniel@example.com', workspace: 'w1' })).toBe(false)
    expect(next({ account: 'robin@example.com', workspace: 'w2' })).toBe(false)
  })
})

describe('Values shown in their Definition’s order (presentation only)', () => {
  const ADDRESS: Field[] = [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }]
  const fields: Field[] = [
    { name: 'firstName', type: 'string' },
    { name: 'lastName', type: 'string' },
    { name: 'contact', type: 'object', fields: [{ name: 'email', type: 'string' }, { name: 'phone', type: 'string', optional: true }] },
    { name: 'home', type: 'reference', optional: true, definition: { id: 'a', version: 1 } },
    { name: 'age', type: 'number' },
  ]
  const resolve = (r: { id: string; version: number }) => (r.id === 'a' && r.version === 1 ? { id: 'a', version: 1, name: 'Address', workspaceId: 'w', fields: ADDRESS } : null)
  const value = { age: 41, home: { city: 'London', street: 'Main' }, lastName: 'Hopper', contact: { phone: '1', email: 'g@h' }, firstName: 'Grace' }
  const names = (props: ReturnType<typeof orderedProperties>) => props.map((p) => p.name)

  it('orders by the exact version, at every level (local objects and referenced Definitions), and never changes the Value', () => {
    const before = JSON.stringify(value)
    const top = orderedProperties(value, fields, resolve)
    expect(names(top)).toEqual(['firstName', 'lastName', 'contact', 'home', 'age'])
    expect(names(orderedProperties(top[2]!.value as Record<string, unknown>, top[2]!.fields, resolve))).toEqual(['email', 'phone'])
    expect(names(orderedProperties(top[3]!.value as Record<string, unknown>, top[3]!.fields, resolve))).toEqual(['street', 'city'])
    expect(top.map((p) => p.value)).toEqual([value.firstName, value.lastName, value.contact, value.home, value.age])
    expect(JSON.stringify(value)).toBe(before)
  })

  it('leaves out nothing and invents nothing: absent stays absent, anything outside the contract follows, no contract keeps the Value’s order', () => {
    expect(names(orderedProperties({ age: 1, firstName: 'G' }, fields, resolve))).toEqual(['firstName', 'age'])
    expect(names(orderedProperties({ extra: 1, age: 2 }, fields, resolve))).toEqual(['age', 'extra'])
    expect(names(orderedProperties(value, null, null))).toEqual(Object.keys(value))
    // A reference that doesn't resolve (yet): its own order.
    expect(orderedProperties(value, fields, () => null)[3]).toEqual({ name: 'home', value: value.home })
  })

  it('is applied to the Input, the Output and every Console on the run’s page', () => {
    const page = readFileSync(join(import.meta.dirname, '..', 'app/pages/w/[id]/executions/[executionId].vue'), 'utf8')
    expect(page).toContain(':fields="fieldsOf(values.input.definition)" :resolve="resolve"')
    expect(page).toContain(':fields="fieldsOf(values.output.definition)" :resolve="resolve"')
    expect(page).toContain('<ShownData :data="seen.data" :fields="fieldsOf(s.input)" :resolve="resolve" />')
    expect(readFileSync(join(import.meta.dirname, '..', 'app/executions/ShownData.vue'), 'utf8')).toContain('<ShownData :data="p.value" :fields="p.fields" :resolve="resolve" />')
  })

  it('says how long Values stay, as they really do: in this tab, until it reloads or closes or the account signs out', () => {
    const page = readFileSync(join(import.meta.dirname, '..', 'app/pages/w/[id]/executions/[executionId].vue'), 'utf8')
    expect(page).not.toMatch(/once you reload or leave|right after running it|Shown to you now/)
    expect(page).toContain('they’re gone once this tab reloads or closes, or you sign out.')
    expect(page).toContain('it’s gone once this tab reloads or closes, or you sign out.')
  })
})
