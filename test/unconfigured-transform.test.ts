// Mission #55B, the unconfigured Transform (Related to #55). A Transform may exist with nothing
// applied: no Mapping, no output, nothing made up to stand in for them. Its first input may follow
// what arrives, but never over a decision or mapping work; its output is chosen, never assumed; Apply
// stays the authority and a new pair starts at v1. A run that reaches it records, at the boundary,
// that it isn't configured, and goes no further.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { type DefinitionRef, deepFreeze, refOf } from '../shared/features/definitions'
import { type StepFeatures, invoke, orbitConsoleV2, orbitTransformV2, orbitTransformV3, resolverIn } from '../shared/features/features'
import { DEFINITIONS, WORKSPACE, describeOutcome } from '../app/dev/features/experiment'
import { CANDIDATE, CANDIDATE_AMARA, CANDIDATE_TO_EMPLOYEE, EMPLOYEE } from '../app/dev/features/realistic'
import {
  type Configuration, type TransformDraft, LOCAL_ID, appliedOf, applyConfiguration, assessApply, draftFrom, initialConfiguration,
  inputOf, mappingIdFor, planApply, scopeOf,
} from '../app/dev/designer/config'
import { configureFor, firstInput, inputContracts } from '../app/dev/designer/contextual'
import { type Connection, type Contracts, type StepId, checkConnection, connectionKey, connectionStatuses, flowOutcome, incomingTo, runFlow } from '../app/dev/designer/flow'
import { toDraft } from '../app/dev/designer/parts'
import { applyDraft } from '../app/dev/designer/view'
import { WORKFLOWS } from '../app/dev/designer/workflows'
import { applyButtons, renderSurface } from './surfaces'

const v3 = { feature: orbitTransformV3, workspaceId: WORKSPACE }
const CAND = refOf(CANDIDATE)
const EMP = refOf(EMPLOYEE)
const link = (source: StepId, target: StepId): Connection => ({ source, target })
const features: StepFeatures = { 'console-in': orbitConsoleV2, 'transform': orbitTransformV3, 'console-out': orbitConsoleV2 }
const contractsOf = (config: Configuration, record: DefinitionRef = CAND, transform = features.transform): Contracts => {
  const mapping = appliedOf(config)
  const scope = scopeOf(config, WORKSPACE)
  return {
    record, transform: mapping ? { reads: mapping.from, makes: mapping.to } : null, resolve: scope.resolve, label: scope.label,
    features: { ...features, transform }, featureLabel: (s) => (s === 'transform' ? `Orbit.Transform v${transform.version}` : 'Orbit.Console v2'),
  }
}
const unconfigured = () => deepFreeze(initialConfiguration([], null))
const catalogOf = (config: Configuration, record: DefinitionRef = CAND) =>
  deepFreeze({ definitions: DEFINITIONS, records: [{ id: 'amara', workspaceId: WORKSPACE, definition: record, data: CANDIDATE_AMARA }], mappings: config.mappings })
const FULL = ['record', 'console-in', 'transform', 'console-out'] as const
const chain = (...steps: StepId[]) => steps.slice(1).map((s, i) => link(steps[i]!, s))
/** The scratch draft after the first input was taken from a Candidate arriving. */
const derived = (config: Configuration) => firstInput(config, draftFrom(config), CAND, v3)!
/** Choosing an existing Definition, then mapping it as Candidate to Employee does. */
const toEmployee = (draft: TransformDraft): TransformDraft => ({ ...draft, use: 'catalogue', catalogue: EMP, properties: toDraft(CANDIDATE_TO_EMPLOYEE.properties) })

describe('1. A Transform with nothing applied', () => {
  it('has no Mapping, no output and no history: nothing made up', () => {
    const config = unconfigured()
    expect(config).toEqual({ locals: [], mappings: [], output: null, mapping: null })
    expect(appliedOf(config)).toBeNull()
    expect(draftFrom(config)).toEqual({ input: null, use: null, catalogue: null, local: { name: 'Transform output', fields: [] }, properties: [] })
  })

  it('is incomplete, not broken: what to choose is the next thing to do, in General, and Apply refuses without changing anything', () => {
    const config = unconfigured()
    const a = assessApply(config, draftFrom(config), v3)
    expect(a.state).toBe('incomplete')
    expect(a.problems.map((p) => [p.kind, p.category, p.words])).toEqual([
      ['contract', 'unfinished', 'Nothing known reaches the Transform yet, so what it reads isn’t chosen. Connect a step into it.'],
      ['contract', 'unfinished', 'Choose what it creates: an existing Definition or a custom output.'],
    ])
    expect(a.from.kind).toBe('none')
    expect(a.target.kind).toBe('none')
    // No identity to plan: none is invented, and nothing counts as a change yet.
    expect(a.plan).toEqual({ output: null, mapping: null, changes: false, taken: false })
    const r = applyConfiguration(config, draftFrom(config), v3)
    expect(r.applied).toBe(false)
    expect(r.config).toBe(config)
  })

  it('a preset starts this way: Start from scratch', () => {
    const scratch = WORKFLOWS.find((w) => w.id === 'start-from-scratch')!
    expect(scratch).toMatchObject({ name: 'Start from scratch', mapping: null, connections: [link('record', 'console-in')] })
    expect(initialConfiguration([], scratch.mapping)).toMatchObject({ mapping: null, output: null, mappings: [] })
  })
})

describe('2. Connections to and from it', () => {
  it('disconnected: nothing arrives, nothing is known, and nothing is judged', () => {
    const config = unconfigured()
    expect(incomingTo('transform', [link('record', 'console-in')], contractsOf(config))).toEqual({ from: null, ref: null })
    expect(inputContracts({ connected: false, ref: null }, config, draftFrom(config))).toMatchObject({ situation: 'none', applied: null, draft: null, draftChanged: false })
  })

  it('connected, in either order: into it and out of it are pending (its configuration isn’t decided), never compatible', () => {
    const c = contractsOf(unconfigured())
    const statuses = connectionStatuses(chain(...FULL), c)
    expect(statuses.get('record->console-in')).toEqual({ kind: 'compatible' })
    expect(statuses.get('console-in->transform')).toEqual({ kind: 'pending', notConfigured: true, reason: 'Transform isn’t configured yet, so what it reads isn’t decided.' })
    expect(statuses.get('transform->console-out')).toEqual({ kind: 'pending', notConfigured: true, reason: 'Transform isn’t configured yet, so what it hands on isn’t known.' })
    // Every structural rule still applies, and connecting is never refused for it.
    const made: Connection[] = []
    for (const next of [link('transform', 'console-out'), link('console-in', 'transform'), link('record', 'console-in')]) {
      expect(checkConnection(made, next, c)).toEqual({ ok: true })
      made.push(next)
    }
    expect(connectionStatuses(made, c)).toEqual(statuses)
  })

  it('what it can’t take is still said: an unsupported or unresolved version is incompatible, not pending', () => {
    const config = unconfigured()
    expect(connectionStatuses([link('record', 'transform')], contractsOf(config, CAND, orbitTransformV2)).get('record->transform')).toMatchObject({ kind: 'incompatible', reason: expect.stringMatching(/^Orbit\.Transform v2 doesn’t accept Candidate · v1/) })
    const foreign = { id: 'their-person-name', version: 1 }
    expect(connectionStatuses([link('record', 'transform')], contractsOf(config, foreign)).get('record->transform')).toMatchObject({ kind: 'incompatible', unresolved: true, reason: 'their-person-name · v1 can’t be found here, so Transform can’t take it.' })
  })
})

describe('3. Its first input, from what arrives', () => {
  it('known and supported: the draft reads exactly that version, marked as taken from what arrives; nothing is applied', () => {
    const config = unconfigured()
    const draft = derived(config)
    expect(inputOf(draft)).toEqual(CAND)
    expect(draft.inputDerived).toBe(true)
    expect(config.mapping).toBeNull()
    // Taking an input from what arrives isn't a change of yours.
    expect(planApply(config, draft, WORKSPACE).changes).toBe(false)
    expect(inputContracts({ connected: true, ref: CAND }, config, draft)).toMatchObject({ situation: 'differs', applied: null, draft: CAND, incomingFitsDraft: true, draftChanged: true })
  })

  it('unknown or disconnected: nothing changes, and an input already there is never cleared', () => {
    const config = unconfigured()
    expect(firstInput(config, draftFrom(config), null, v3)).toBeNull()
    expect(firstInput(config, derived(config), null, v3)).toBeNull()
  })

  it('unsupported by the pinned version, or unresolved: not taken; configuring says why', () => {
    const config = unconfigured()
    const v2 = { feature: orbitTransformV2, workspaceId: WORKSPACE }
    expect(firstInput(config, draftFrom(config), CAND, v2)).toBeNull()
    expect(configureFor(config, draftFrom(config), CAND, v2)).toMatchObject({ ok: false, reason: expect.stringMatching(/^Transform v2 can’t read Candidate · v1/) })
    expect(firstInput(config, draftFrom(config), { id: 'their-person-name', version: 1 }, v3)).toBeNull()
  })

  it('upstream changes before any work: it follows what arrives (still only taken, never decided)', () => {
    const config = unconfigured()
    const other = refOf(EMPLOYEE) // any other version this workspace can resolve and v3 can read
    const next = firstInput(config, derived(config), other, v3)!
    expect(inputOf(next)).toEqual(other)
    expect(next.inputDerived).toBe(true)
  })

  it('with mapping work, or once chosen, it never follows again: the draft is kept, and reconciling is explicit', () => {
    const config = unconfigured()
    const working = toEmployee(derived(config))
    expect(firstInput(config, working, refOf(EMPLOYEE), v3)).toBeNull()
    // Chosen explicitly (Configure for …): no longer "taken from what arrives".
    const chosen = configureFor(config, draftFrom(config), CAND, v3)
    expect(chosen.ok && chosen.draft.inputDerived).toBe(undefined)
    expect(firstInput(config, (chosen as { draft: TransformDraft }).draft, refOf(EMPLOYEE), v3)).toBeNull()
    // Disconnecting and reconnecting with work: nothing is lost.
    expect(firstInput(config, working, null, v3)).toBeNull()
    expect(firstInput(config, working, CAND, v3)).toBeNull()
  })

  it('never over an applied configuration: a configured Transform reconciles only explicitly (#55A)', () => {
    const configured = initialConfiguration([], CANDIDATE_TO_EMPLOYEE)
    expect(firstInput(configured, draftFrom(configured), refOf(EMPLOYEE), v3)).toBeNull()
  })
})

describe('4. Configuring its first Mapping', () => {
  it('nothing is chosen for you: an existing Definition must be picked, not assumed', () => {
    const config = unconfigured()
    const picking = { ...derived(config), use: 'catalogue' as const }
    const a = assessApply(config, picking, v3)
    expect(a.target.kind).toBe('none')
    expect(a.problems.map((p) => p.words)).toContain('Choose what it creates: an existing Definition or a custom output.')
  })

  it('an existing Definition: incomplete until required properties are made, invalid when a source is wrong, applicable when sound', () => {
    const config = unconfigured()
    const chosen = { ...derived(config), use: 'catalogue' as const, catalogue: EMP }
    expect(assessApply(config, chosen, v3).state).toBe('incomplete')
    const wrong: TransformDraft = { ...chosen, properties: [{ name: 'fullName', piece: { kind: 'field', name: 'noSuchField', steps: [] } }] }
    expect(assessApply(config, wrong, v3).state).toBe('invalid')
    expect(applyConfiguration(config, wrong, v3)).toMatchObject({ applied: false, config })
    expect(assessApply(config, toEmployee(derived(config)), v3).state).toBe('applicable')
  })

  it('its first Apply: a new pair’s Mapping at v1, exactly the contracts chosen; the draft is then what’s applied', () => {
    const config = unconfigured()
    const draft = toEmployee(derived(config))
    expect(planApply(config, draft, WORKSPACE)).toMatchObject({ mapping: { id: mappingIdFor(EMP, CAND), version: 1, isNew: true }, changes: true })
    const done = applyDraft(config, draft, v3)!
    expect(done.config.mapping).toEqual({ id: mappingIdFor(EMP, CAND), version: 1 })
    expect(done.config.output).toEqual(EMP)
    expect(done.config.mappings).toHaveLength(1)
    expect(appliedOf(done.config)).toMatchObject({ from: CAND, to: EMP, version: 1 })
    expect(planApply(done.config, done.draft, WORKSPACE).changes).toBe(false)
  })

  it('a custom output: its first version and a Mapping at v1', () => {
    const config = unconfigured()
    const draft: TransformDraft = {
      ...derived(config), use: 'local', local: { name: 'Greeting', fields: [{ name: 'firstName', type: 'string' }] },
      properties: [{ name: 'firstName', piece: { kind: 'field', name: 'legalFirstName', steps: [] } }],
    }
    expect(assessApply(config, draft, v3).state).toBe('applicable')
    const done = applyDraft(config, draft, v3)!
    expect(done.config.locals.map((d) => [d.id, d.version, d.name])).toEqual([[LOCAL_ID, 1, 'Greeting']])
    expect(done.config.mapping).toEqual({ id: mappingIdFor({ id: LOCAL_ID, version: 1 }, CAND), version: 1 })
  })

  it('Cancel before the first Apply: back to nothing chosen, and nothing applied', () => {
    const config = unconfigured()
    const working = toEmployee(derived(config))
    expect(planApply(config, working, WORKSPACE).changes).toBe(true)
    // What Cancel returns to is what's applied: nothing.
    expect(draftFrom(config)).toMatchObject({ input: null, use: null, properties: [] })
    expect(config.mapping).toBeNull()
  })

  it('a version of another workspace can’t be chosen as the output: Apply refuses', () => {
    const config = unconfigured()
    const draft = { ...toEmployee(derived(config)), catalogue: { id: 'their-person-name', version: 1 } }
    expect(assessApply(config, draft, v3).state).toBe('unresolved')
    expect(applyConfiguration(config, draft, v3).applied).toBe(false)
  })
})

describe('5. Runs', () => {
  it('before it’s configured: earlier steps’ evidence kept; it’s not attempted, not configured, with no Mapping named; nothing after it runs', () => {
    const config = unconfigured()
    const r = runFlow(catalogOf(config), chain(...FULL), { features, mapping: null, workspaceId: WORKSPACE, record: 'amara' })
    expect(r.steps['console-in']!.evidence.outcome).toEqual({ kind: 'succeeded' })
    expect(r.steps['console-in']!.output!.data).toEqual(CANDIDATE_AMARA)
    expect(r.steps.transform!.evidence.outcome).toEqual({ kind: 'not_attempted', reason: 'not_configured' })
    expect(r.steps.transform!.evidence).not.toHaveProperty('mapping')
    expect(r.steps['console-out']).toBeUndefined()
    expect(flowOutcome(r)).toEqual({ kind: 'stopped', at: 'transform' })
    expect(describeOutcome(r.steps.transform!.evidence.outcome)).toBe('It isn’t configured yet: no Mapping has been applied, so the Feature didn’t run.')
  })

  it('the boundary itself refuses a mapping Feature with no Mapping: no placeholder is ever needed', () => {
    const result = invoke(catalogOf(unconfigured()), { workspaceId: WORKSPACE, feature: orbitTransformV3, input: { record: 'amara' }, mapping: null })
    expect(result.evidence.outcome).toEqual({ kind: 'not_attempted', reason: 'not_configured' })
    expect(result.output).toBeUndefined()
  })

  it('after its first Apply: the run completes, its evidence names the new Mapping, and the earlier run’s evidence is as it was', () => {
    const config = unconfigured()
    const before = runFlow(catalogOf(config), chain(...FULL), { features, mapping: null, workspaceId: WORKSPACE, record: 'amara' })
    const was = JSON.stringify(before)
    const done = applyDraft(config, toEmployee(derived(config)), v3)!
    const after = runFlow(catalogOf(done.config), chain(...FULL), { features, mapping: done.config.mapping, workspaceId: WORKSPACE, record: 'amara' })
    expect(flowOutcome(after)).toEqual({ kind: 'completed' })
    expect(after.steps.transform!.evidence.mapping).toEqual({ id: mappingIdFor(EMP, CAND), version: 1 })
    expect(after.steps['console-out']!.output!.definition).toEqual(EMP)
    expect(JSON.stringify(before)).toBe(was)
  })

  it('downstream compatibility: pending before Apply, derived from the applied contracts after', () => {
    const config = unconfigured()
    expect(connectionStatuses(chain(...FULL), contractsOf(config)).get('transform->console-out')).toMatchObject({ kind: 'pending', notConfigured: true })
    const done = applyDraft(config, toEmployee(derived(config)), v3)!
    const after = connectionStatuses(chain(...FULL), contractsOf(done.config))
    expect([...after.values()]).toEqual([{ kind: 'compatible' }, { kind: 'compatible' }, { kind: 'compatible' }])
    expect([...after.keys()]).toEqual(chain(...FULL).map(connectionKey))
  })
})

describe('6. Surfaces', () => {
  const record = JSON.stringify(CANDIDATE_AMARA)
  const text = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

  it('the inspector: not configured, with one way to configure it; no output list to show', async () => {
    const config = unconfigured()
    const html = await renderSurface('inspector', config, draftFrom(config), v3, record)
    expect(html).toMatch(/data-step-versions[^>]*>[^<]*Not configured/)
    expect(html).toMatch(/data-not-configured/)
    expect(html).toMatch(/<button[^>]*data-configure-mapping[^>]*>Configure Mapping</)
    expect(html).not.toMatch(/data-property-row/)
  })

  it('General: what arrives (as the draft’s, not applied), and an output chosen by you, with nothing picked', async () => {
    const config = unconfigured()
    const draft = { ...derived(config), use: 'catalogue' as const }
    const html = await renderSurface('Mapping Studio', config, draft, v3, record, { start: { segment: 'general' }, incoming: { step: 'Console · Step 1', ref: CAND, configure: null } })
    expect(html).toMatch(/data-input-pinned[^>]*>\s*Candidate · v1\s*<span[^>]*data-input-draft[^>]*>Draft · not applied/)
    expect(text(html)).toMatch(/Receives Candidate · v1 from Console · Step 1 Applied Mapping reads Nothing applied yet Draft reads Candidate · v1 · not applied/)
    expect(html).toMatch(/<option value="" disabled[^>]*data-output-unchosen[^>]*>Choose a Definition…<\/option>/)
    // With nothing applied, a draft reading exactly what arrives isn't a mismatch
    expect(html).toMatch(/data-input-relation="matches"/)
    expect(html).not.toMatch(/data-output-properties/)
    expect(text(html)).toContain('Nothing applied yet')
    // Nothing chosen at all: said, with no Apply available
    const blank = await renderSurface('Mapping Studio', config, draftFrom(config), v3, record, { start: { segment: 'general' }, incoming: { step: null, ref: null, configure: null } })
    expect(blank).toMatch(/data-input-none/)
    expect(blank).toMatch(/data-output-unchosen/)
    // Neither kind of output is shown before one is chosen
    expect(blank).not.toMatch(/data-output-custom|data-output-existing/)
    expect(applyButtons(blank)).toEqual([false])
    expect(text(blank)).toContain('Connect a step into it first')
  })

  it('Mapping: nothing to map until the output is chosen, and it says where', async () => {
    const config = unconfigured()
    const html = await renderSurface('Mapping Studio', config, derived(config), v3, record, { start: { segment: 'mapping' }, incoming: { step: 'Console · Step 1', ref: CAND, configure: null } })
    expect(html).toMatch(/data-output-empty="none"[\s\S]*?Nothing to map yet: choose what it creates in/)
  })

  it('Preview: only the draft and runs; there’s no applied Mapping to compare', async () => {
    const config = unconfigured()
    const html = await renderSurface('Studio preview', config, toEmployee(derived(config)), v3, record, { applied: null })
    expect(html).toMatch(/data-preview-view="draft"/)
    expect(html).not.toMatch(/data-preview-view="applied"/)
  })
})

describe('7. The Designer', () => {
  const page = readFileSync(join(import.meta.dirname, '../app/dev/designer/SpatialDesigner.vue'), 'utf8')
  it('takes the first input from what arrives without an undo step, and never through setDraft', () => {
    const watcher = page.slice(page.indexOf('watch([() => arrivingAtTransform.value.ref'), page.indexOf('const incoming = computed<IncomingView>'))
    expect(watcher).toMatch(/firstInput\(config\.value, draft\.value, arrivingAtTransform\.value\.ref, step\.value\)/)
    expect(watcher).not.toMatch(/setDraft|config\.value =|apply\(/)
  })
  it('runs with the applied Mapping or none: nothing stands in for it', () => {
    expect(page).toMatch(/\{ features: features\.value, mapping: applied\.mapping, workspaceId: runsIn, record: selectedRecord\.value \}/)
  })
})
