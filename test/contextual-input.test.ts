// Mission #55A, connection and compatibility (Related to #55). A connection is the author's
// intention: only what would break the one path is refused. Whether what arrives fits is the
// connection's status, derived from the whole graph (never stored, never order-dependent). The
// Transform's three contracts (incoming, applied, draft) are kept apart, and reconciling them is an
// explicit, draft-only action. Runs stop at the first step the boundary refuses, truthfully.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { type Data, type DefinitionRef, deepFreeze, refOf } from '../shared/features/definitions'
import { type MappingFeature, orbitConsole, orbitConsoleV2, orbitTransformV2, orbitTransformV3, orbitTransformV4, resolverIn } from '../shared/features/features'
import { A1, APPLICANT, CONSOLES, DEFINITIONS, INITIAL_DATA, INITIAL_MAPPING, PINS, RECORD_ID, TRANSFORMS, WORKSPACE, definitionLabel, featureKey } from '../app/dev/features/experiment'
import { CANDIDATE_TO_ACCOUNT } from '../app/dev/features/realistic'
import {
  type Connection, type Contracts, INITIAL_CONNECTIONS, type StepFeatures, type StepId, checkConnection, connectionKey,
  connectionStatuses, flowOutcome, incomingTo, runFlow,
} from '../app/dev/designer/flow'
import { type Configuration, type TransformDraft, allDefinitions, draftFrom, findMapping, initialConfiguration, inputOf, scopeOf } from '../app/dev/designer/config'
import { arriving, configureFor, inputContracts } from '../app/dev/designer/contextual'
import { applyDraft } from '../app/dev/designer/view'
import { asideReason, reconcile } from '../app/dev/designer/switching'
import { readingOf } from '../app/dev/designer/reading'
import { WORKFLOWS, recordOf } from '../app/dev/designer/workflows'
import { renderSurface } from './surfaces'

const A2: DefinitionRef = { id: 'person-name', version: 2 }
const COPY: DefinitionRef = { id: 'person-name-copy', version: 1 }
const link = (source: StepId, target: StepId): Connection => ({ source, target })
const chain = (...steps: StepId[]) => steps.slice(1).map((s, i) => link(steps[i]!, s))
const steps = (transform: MappingFeature = orbitTransformV2, consoleIn = orbitConsole): StepFeatures => ({ 'console-in': consoleIn, 'transform': transform, 'console-out': orbitConsole })
const contracts = (record: DefinitionRef = refOf(A1), features = steps(), reads: DefinitionRef = INITIAL_MAPPING.from): Contracts => deepFreeze({
  record, transform: { reads, makes: INITIAL_MAPPING.to }, resolve: resolverIn(DEFINITIONS, WORKSPACE), label: definitionLabel, features,
  featureLabel: (step: 'console-in' | 'transform' | 'console-out') => (step === 'transform' ? `Orbit.Transform v${features.transform.version}` : `Orbit.Console v${features[step].version}`),
})
const status = (connections: readonly Connection[], c: Contracts, key: string) => connectionStatuses(connections, c).get(key)
/** Makes each connection in turn, as the canvas does: each must pass checkConnection against those made before it. */
function connectInOrder(order: readonly Connection[], c: Contracts): Connection[] {
  const made: Connection[] = []
  for (const next of order) {
    expect(checkConnection(made, next, c), connectionKey(next)).toEqual({ ok: true })
    made.push(next)
  }
  return made
}

describe('1. Connections: intention, with a derived status', () => {
  it('compatible Features connect, and every connection says compatible', () => {
    const all = connectionStatuses(INITIAL_CONNECTIONS, contracts())
    expect([...all.values()]).toEqual([{ kind: 'compatible' }, { kind: 'compatible' }, { kind: 'compatible' }])
  })

  it('incompatible Features connect in either order, through a Console, with the same status either way', () => {
    const c = contracts(A2)
    const forwards = connectInOrder([link('record', 'console-in'), link('console-in', 'transform'), link('transform', 'console-out')], c)
    const backwards = connectInOrder([link('transform', 'console-out'), link('console-in', 'transform'), link('record', 'console-in')], c)
    expect(connectionStatuses(backwards, c)).toEqual(connectionStatuses(forwards, c))
    expect(status(forwards, c, 'console-in->transform')).toEqual({ kind: 'incompatible', receives: A2, reason: 'Transform reads Definition A · v1, but receives Definition A · v2.' })
    // A Console accepts any Definition its version accepts: only the Transform's connection doesn't fit.
    expect(status(forwards, c, 'record->console-in')).toEqual({ kind: 'compatible' })
    expect(status(forwards, c, 'transform->console-out')).toEqual({ kind: 'compatible' })
  })

  it('directly, too: another version of the same Definition is incompatible, never upgraded', () => {
    const c = contracts(A2)
    expect(status(connectInOrder([link('record', 'transform')], c), c, 'record->transform')).toMatchObject({ kind: 'incompatible', receives: A2 })
  })

  it('a structurally identical but independently identified Definition is incompatible, and says so', () => {
    const c = contracts(COPY)
    expect(status([link('record', 'transform')], c, 'record->transform')).toEqual({
      kind: 'incompatible', receives: COPY, reason: 'Transform reads Definition A · v1, but receives A look-alike of Definition A · v1. Same properties, but a different Definition.',
    })
  })

  it('an unsupported contract for the pinned Feature version is incompatible, by the domain’s own rule; another version takes it', () => {
    const composed = refOf(APPLICANT)
    expect(status([link('record', 'console-in')], contracts(composed), 'record->console-in')).toMatchObject({ kind: 'incompatible', reason: expect.stringMatching(/^Orbit\.Console v1 doesn’t accept Applicant · v1: it has objects/) })
    expect(status([link('record', 'console-in')], contracts(composed, steps(orbitTransformV2, orbitConsoleV2)), 'record->console-in')).toEqual({ kind: 'compatible' })
  })

  it('pending, not incompatible, where what arrives isn’t known yet; judged as soon as it is', () => {
    const c = contracts(A2)
    // A Console nothing reaches hands on to the Transform: nothing to judge yet.
    expect(status([link('console-in', 'transform')], c, 'console-in->transform')).toEqual({ kind: 'pending', reason: 'Nothing reaches this Console yet, so what it hands on isn’t known.' })
    // Connecting the Record into that Console is allowed, and makes the Transform's connection incompatible.
    const now = connectInOrder([link('console-in', 'transform'), link('record', 'console-in')], c)
    expect(status(now, c, 'console-in->transform')).toMatchObject({ kind: 'incompatible' })
  })

  it('disconnecting and replacing the upstream connection re-derives the status, and changes nothing else', () => {
    const c = contracts(A2)
    const frozen = JSON.stringify(c)
    // Disconnected: nothing arrives; nothing is judged.
    expect(incomingTo('transform', [link('record', 'console-in')], c)).toEqual({ from: null, ref: null })
    // Replaced: the Transform now receives from the Record directly, and is judged by what the Record hands on.
    const replaced = [link('record', 'transform')]
    expect(checkConnection([link('record', 'console-in')], link('record', 'transform'), c, link('record', 'console-in'))).toEqual({ ok: true })
    expect(status(replaced, contracts(), 'record->transform')).toEqual({ kind: 'compatible' })
    expect(status(replaced, c, 'record->transform')).toMatchObject({ kind: 'incompatible' })
    expect(JSON.stringify(c)).toBe(frozen)
  })

  it('structural refusals stay: loops, branching, merging, into the Record, into itself, twice', () => {
    const c = contracts(A2)
    const refused = (made: readonly Connection[], next: Connection) => {
      const v = checkConnection(made, next, c)
      return v.ok ? null : v.reason
    }
    expect(refused(INITIAL_CONNECTIONS, link('record', 'transform'))).toMatch(/One path only/)
    expect(refused([link('record', 'console-in')], link('console-out', 'console-in'))).toMatch(/A step takes one input/)
    expect(refused(chain('console-in', 'transform', 'console-out'), link('console-out', 'console-in'))).toMatch(/loop/)
    expect(refused([], link('console-in', 'record'))).toMatch(/Nothing hands on to it/)
    expect(refused([], link('transform', 'transform'))).toMatch(/itself/)
    expect(refused(INITIAL_CONNECTIONS, link('record', 'console-in'))).toBe('They’re already connected.')
  })
})

describe('2. Three contracts, kept apart', () => {
  const config = initialConfiguration()
  const draft = draftFrom(config)
  it('agree when what arrives, what’s applied and what the draft reads are the same version', () => {
    expect(inputContracts({ connected: true, ref: refOf(A1) }, config, draft)).toMatchObject({ situation: 'agree', incomingFitsApplied: true, incomingFitsDraft: true, draftChanged: false })
  })
  it('none when disconnected, unknown when nothing known arrives; the configuration is kept', () => {
    expect(inputContracts({ connected: false, ref: null }, config, draft)).toMatchObject({ situation: 'none', incoming: null, applied: refOf(A1) })
    expect(inputContracts(arriving({ from: 'console-in', ref: null }), config, draft)).toMatchObject({ situation: 'unknown', incoming: null })
  })
  it('differs, naming each, when any of them is another version; the draft’s input is never the applied one', () => {
    const contracts2 = inputContracts({ connected: true, ref: A2 }, config, { ...draft, input: A2 })
    expect(contracts2).toEqual({ situation: 'differs', incoming: A2, applied: refOf(A1), draft: A2, incomingFitsApplied: false, incomingFitsDraft: true, draftChanged: true })
  })
})

describe('1b. Compatible only with evidence: a version must resolve in the workspace (final refinement)', () => {
  const ELSEWHERE: DefinitionRef = { id: 'their-person-name', version: 1 }
  const MISSING: DefinitionRef = { id: 'person-name', version: 9 }
  const scope = scopeOf(initialConfiguration(), WORKSPACE)
  // Worded exactly as the Designer words it: the workspace's own labels.
  const scoped = (record: DefinitionRef, features = steps()): Contracts => ({ ...contracts(record, features), label: scope.label })
  const PRIVATE = ['Another workspace', 'Definition A']

  it('another workspace’s version into a Console: incompatible (not found here), never compatible, and never named as its owner names it', () => {
    const s = status([link('record', 'console-in')], scoped(ELSEWHERE), 'record->console-in')
    expect(s).toEqual({ kind: 'incompatible', unresolved: true, receives: ELSEWHERE, reason: 'their-person-name · v1 can’t be found here, so this Console can’t take it.' })
    for (const words of PRIVATE) expect(JSON.stringify(s)).not.toContain(words)
  })

  it('a version that doesn’t exist: the same, into a Console or the Transform', () => {
    expect(status([link('record', 'console-in')], scoped(MISSING), 'record->console-in')).toMatchObject({ kind: 'incompatible', unresolved: true, reason: 'person-name · v9 can’t be found here, so this Console can’t take it.' })
    expect(status([link('record', 'transform')], scoped(MISSING), 'record->transform')).toMatchObject({ kind: 'incompatible', unresolved: true, reason: 'person-name · v9 can’t be found here, so Transform can’t take it.' })
  })

  it('unknown is pending; known but unresolved is incompatible: neither is compatible', () => {
    expect(status([link('console-in', 'console-out')], scoped(ELSEWHERE), 'console-in->console-out')).toMatchObject({ kind: 'pending' })
    expect(status(chain('record', 'console-in', 'console-out'), scoped(ELSEWHERE), 'console-in->console-out')).toMatchObject({ kind: 'incompatible', unresolved: true })
  })

  it('the boundary stays authoritative: a run with it is refused at the first step, not found, and nothing after it runs', () => {
    const catalog = deepFreeze({ definitions: DEFINITIONS, records: [{ id: RECORD_ID, workspaceId: WORKSPACE, definition: ELSEWHERE, data: INITIAL_DATA }], mappings: [INITIAL_MAPPING] })
    const r = runFlow(catalog, INITIAL_CONNECTIONS, { features: steps(), mapping: { id: INITIAL_MAPPING.id, version: 1 }, workspaceId: WORKSPACE })
    expect(r.steps['console-in']!.evidence.outcome).toEqual({ kind: 'not_attempted', reason: 'not_found' })
    expect(r.steps.transform).toBeUndefined()
    expect(flowOutcome(r)).toEqual({ kind: 'stopped', at: 'console-in' })
  })

  it('compatibility is local, executability follows the path: after a Console that can’t take its input, the next connection is judged by what that Console would hand on, yet nothing reaches it', () => {
    const features: StepFeatures = { 'console-in': orbitConsole, 'transform': orbitTransformV2, 'console-out': orbitConsoleV2 }
    const composed = refOf(APPLICANT)
    const connections = chain('record', 'console-in', 'console-out')
    expect(status(connections, scoped(composed, features), 'record->console-in')).toMatchObject({ kind: 'incompatible' })
    expect(status(connections, scoped(composed, features), 'console-in->console-out')).toEqual({ kind: 'compatible' })
    const pin = PINS.find((p) => p.key === 'applicant')!
    const catalog = deepFreeze({ definitions: DEFINITIONS, records: [{ id: RECORD_ID, workspaceId: WORKSPACE, definition: composed, data: pin.example! }], mappings: [INITIAL_MAPPING] })
    const r = runFlow(catalog, connections, { features, mapping: { id: INITIAL_MAPPING.id, version: 1 }, workspaceId: WORKSPACE })
    expect(r.steps['console-in']!.evidence.outcome).toMatchObject({ kind: 'not_attempted', reason: 'unsupported_contract' })
    expect(r.steps['console-out']).toBeUndefined()
  })

  it('a Console never says it observes what a refused step before it would never let through', () => {
    const page = readFileSync(join(import.meta.dirname, '../app/dev/designer/SpatialDesigner.vue'), 'utf8')
    expect(page).toMatch(/reachable\(step\) \? `Observes \$\{scope\.value\.label\(observes\)\}` : `Would observe \$\{scope\.value\.label\(observes\)\}`/)
    expect(page).toMatch(/const reachable = \(id: StepId\) => \{[\s\S]*?statusInto\(step\)\?\.kind === 'compatible'/)
  })
})

describe('3. Configure for what arrives: the draft only', () => {
  const v2 = { feature: orbitTransformV2, workspaceId: WORKSPACE }
  const config = deepFreeze(initialConfiguration())
  const draft = deepFreeze(draftFrom(config))

  it('reads exactly the incoming version, carries over what the domain accepts, and changes nothing else', () => {
    const offer = configureFor(config, draft, A2, v2)
    expect(offer.ok).toBe(true)
    if (!offer.ok) return
    expect(offer.label).toBe('Definition A · v2')
    expect(inputOf(offer.draft)).toEqual(A2)
    expect(offer.draft.properties).toEqual(draft.properties) // fullName from firstName and lastName: v2 has both
    expect(offer).toMatchObject({ carried: 1, setAside: 0 })
    // Only a new draft: the applied configuration and the draft it came from are as they were.
    expect(config.mapping).toEqual({ id: INITIAL_MAPPING.id, version: 1 })
    expect(inputOf(draft)).toEqual(refOf(A1))
    // Cancel goes back to what's applied: the applied input.
    expect(inputOf(draftFrom(config))).toEqual(refOf(A1))
  })

  it('sets aside what the domain refuses for the new input, though its name and type match; it isn’t discarded', () => {
    const v4 = { feature: orbitTransformV4, workspaceId: WORKSPACE }
    const account = deepFreeze(initialConfiguration([], CANDIDATE_TO_ACCOUNT))
    const start = draftFrom(account)
    const offer = configureFor(account, start, refOf(A1), v4)
    expect(offer.ok).toBe(true)
    if (!offer.ok) return
    // Every one reads Candidate's own properties (legalFirstName, …), which Definition A doesn't have.
    const names = (ps: readonly { name: string }[]) => ps.map((p) => p.name).sort()
    // Names and types alone would have kept them (switching.ts reconcile): only the domain's checks set them aside.
    const scope0 = scopeOf(account, WORKSPACE)
    const byNames = reconcile({ ...start, input: undefined }, A1, scope0.resolve(account.output)!, readingOf(orbitTransformV4, scope0.resolve))
    expect(byNames.properties.map((p) => p.name)).toContain('username')
    expect(offer.draft.properties).toEqual([])
    expect(names(offer.draft.aside ?? [])).toEqual(names(start.properties))
    // Why, for each: not "already has a value", but that it can't be made from what's now read.
    const scope = scopeOf(account, WORKSPACE)
    const target = scope.resolve(account.output)!
    const reason = asideReason(offer.draft.aside!.find((p) => p.name === 'username')!, A1, target, 'Directory account · v1', readingOf(orbitTransformV4, scope.resolve), offer.draft.properties)
    expect(reason).toBe('It can’t be made from Definition A · v1 as it is.')
    // Configuring back for Candidate brings every one of them back, exactly.
    const back = configureFor(account, offer.draft, CANDIDATE_TO_ACCOUNT.from, v4)
    expect(back.ok && names(back.draft.properties)).toEqual(names(start.properties))
    expect(back.ok && JSON.stringify([...back.draft.properties].sort((a, b) => a.name.localeCompare(b.name)))).toBe(JSON.stringify([...start.properties].sort((a, b) => a.name.localeCompare(b.name))))
  })

  it('is unavailable, and says why, when the pinned Transform version can’t read it; another version is never chosen', () => {
    const offer = configureFor(config, draft, refOf(APPLICANT), v2)
    expect(offer).toEqual({ ok: false, label: 'Applicant · v1', ref: refOf(APPLICANT), reason: expect.stringMatching(/^Transform v2 can’t read Applicant · v1: it has objects or other Definitions inside it \(contact, preferences, home\)\. Choosing another Transform version is up to you\.$/) })
    // v3 can: the same expressions carry over (Applicant has firstName and lastName).
    const v3 = configureFor(config, draft, refOf(APPLICANT), { feature: orbitTransformV3, workspaceId: WORKSPACE })
    expect(v3.ok && v3.carried).toBe(1)
  })

  it('is unavailable for a version this workspace can’t use, and never names it as its owner does', () => {
    const elsewhere = { id: 'their-person-name', version: 1 }
    const offer = configureFor(config, draft, elsewhere, v2)
    expect(offer).toMatchObject({ ok: false, label: 'their-person-name · v1', reason: 'their-person-name · v1 can’t be found here, so nothing can be configured to read it.' })
    // The connection's reason, worded as the Designer words it (the workspace's own labels), says no more.
    const scoped: Contracts = { ...contracts(elsewhere), label: scopeOf(config, WORKSPACE).label }
    const reason = JSON.stringify(connectionStatuses([link('record', 'transform')], scoped).get('record->transform'))
    expect(reason).toContain('their-person-name · v1')
    expect(reason).not.toContain('Another workspace')
  })
})

describe('4. Apply, history and evidence', () => {
  const v2 = { feature: orbitTransformV2, workspaceId: WORKSPACE }
  const catalogOf = (config: Configuration, record: DefinitionRef, data: Data) =>
    deepFreeze({ definitions: allDefinitions(config), records: [{ id: RECORD_ID, workspaceId: WORKSPACE, definition: record, data }], mappings: config.mappings })
  const runWith = (config: Configuration, record: DefinitionRef, data: Data) =>
    runFlow(catalogOf(config, record, data), INITIAL_CONNECTIONS, { features: steps(), mapping: config.mapping, workspaceId: WORKSPACE })
  const withEmail = { ...INITIAL_DATA, email: 'ada@example.org' }

  it('a run stops at the first step that can’t take its input: earlier evidence kept, the refused step not attempted with its reason, nothing after it', () => {
    const config = initialConfiguration()
    const r = runWith(config, A2, withEmail)
    expect(r.steps['console-in']!.evidence.outcome).toEqual({ kind: 'succeeded' })
    expect(r.steps['console-in']!.output!.data).toEqual(withEmail)
    expect(r.steps.transform!.evidence.outcome).toEqual({ kind: 'not_attempted', reason: 'contract_mismatch', expected: refOf(A1), actual: A2 })
    expect(r.steps['console-out']).toBeUndefined()
    expect(flowOutcome(r)).toEqual({ kind: 'stopped', at: 'transform' })
  })

  it('stops at a Console its version can’t take, too: the Transform is never invoked', () => {
    const pin = PINS.find((p) => p.key === 'applicant')!
    const r = runFlow(catalogOf(initialConfiguration(), refOf(APPLICANT), pin.example!), INITIAL_CONNECTIONS, { features: steps(), mapping: { id: INITIAL_MAPPING.id, version: 1 }, workspaceId: WORKSPACE })
    expect(r.steps['console-in']!.evidence.outcome).toMatchObject({ kind: 'not_attempted', reason: 'unsupported_contract' })
    expect(r.steps.transform).toBeUndefined()
    expect(flowOutcome(r)).toEqual({ kind: 'stopped', at: 'console-in' })
  })

  it('Apply with another input makes another Mapping identity at v1; the earlier one, and the evidence that names it, stay', () => {
    const start = initialConfiguration()
    const before = runWith(start, A1, INITIAL_DATA)
    const evidence = JSON.stringify(before.steps.transform!.evidence)
    const offer = configureFor(start, draftFrom(start), A2, v2)
    const applied = offer.ok ? applyDraft(start, offer.draft, v2) : null
    expect(applied).not.toBeNull()
    const config = applied!.config
    expect(config.mapping).toEqual({ id: 'transform:person-name@2->full-name@1', version: 1 })
    expect(findMapping(config, config.mapping)).toMatchObject({ from: A2, to: refOf(INITIAL_MAPPING.to) })
    expect(config.mappings.find((m) => m.id === INITIAL_MAPPING.id)).toBe(start.mappings[0]) // the very same, untouched
    // Now the path fits, and runs to the end.
    const after = runWith(config, A2, withEmail)
    expect(flowOutcome(after)).toEqual({ kind: 'completed' })
    expect(after.steps.transform!.evidence.mapping).toEqual({ id: 'transform:person-name@2->full-name@1', version: 1 })
    // The earlier run's evidence names the earlier Mapping, exactly as it was.
    expect(JSON.stringify(before.steps.transform!.evidence)).toBe(evidence)
    expect(before.steps.transform!.evidence.mapping).toEqual({ id: INITIAL_MAPPING.id, version: 1 })
  })

  it('returning to an input configured before continues that pair: no new version, no duplicate', () => {
    const start = initialConfiguration()
    const toA2 = configureFor(start, draftFrom(start), A2, v2)
    const onA2 = applyDraft(start, (toA2 as { draft: TransformDraft }).draft, v2)!
    const toA1 = configureFor(onA2.config, onA2.draft, refOf(A1), v2)
    expect(toA1.ok).toBe(true)
    const back = applyDraft(onA2.config, (toA1 as { draft: TransformDraft }).draft, v2)!
    expect(back.config.mapping).toEqual({ id: INITIAL_MAPPING.id, version: 1 })
    expect(back.config.mappings).toHaveLength(2)
    expect(back.config.mappings.map((m) => `${m.id}@${m.version}`)).toEqual([`${INITIAL_MAPPING.id}@1`, 'transform:person-name@2->full-name@1@1'])
  })
})

describe('5. Existing workflows are unchanged', () => {
  const featureOf = (key: string) => [...CONSOLES, ...TRANSFORMS].find((c) => featureKey(c.feature) === key)!.feature
  for (const preset of WORKFLOWS) {
    it(`${preset.name}: every connection compatible, and the Transform’s three contracts agree (or it isn’t connected)`, () => {
      const config = initialConfiguration([], preset.mapping)
      const mapping = config.mapping ? findMapping(config, config.mapping) : null
      const c: Contracts = {
        record: recordOf(preset.record).definition, transform: mapping ? { reads: mapping.from, makes: mapping.to } : null, resolve: scopeOf(config, WORKSPACE).resolve, label: definitionLabel,
        features: { 'console-in': featureOf(preset.features['console-in']), 'transform': featureOf(preset.features.transform), 'console-out': featureOf(preset.features['console-out']) } as StepFeatures,
        featureLabel: () => '',
      }
      expect([...connectionStatuses(preset.connections, c).values()].every((s) => s.kind === 'compatible')).toBe(true)
      const situation = inputContracts(arriving(incomingTo('transform', preset.connections, c)), config, draftFrom(config)).situation
      expect(situation).toBe(preset.connections.some((x) => x.target === 'transform') ? 'agree' : 'none')
    })
  }
})

describe('6. The surfaces', () => {
  const v2 = { feature: orbitTransformV2, workspaceId: WORKSPACE }
  const config = initialConfiguration()
  const draft = draftFrom(config)
  const record = JSON.stringify(INITIAL_DATA)
  const text = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  const general = (incoming: unknown, d: TransformDraft = draft) => renderSurface('Mapping Studio', config, d, v2, record, { start: { segment: 'general' }, incoming })

  it('General stays simple when all three agree', async () => {
    const html = await general({ step: 'Console · Step 1', ref: refOf(A1), configure: null })
    expect(html).not.toMatch(/data-input-contracts/)
    expect(html).not.toMatch(/data-input-draft/)
  })

  it('General names the discrepancy and offers to configure for what arrives, or says why it can’t', async () => {
    const html = await general({ step: 'Console · Step 1', ref: A2, configure: { ok: true, label: 'Definition A · v2' } })
    expect(html).toMatch(/data-input-contracts="differs"/)
    expect(text(html)).toMatch(/Receives Definition A · v2 from Console · Step 1 Applied Mapping reads Definition A · v1/)
    expect(text(html)).toContain('A run can’t get past the Transform until a Mapping that reads what arrives is applied.')
    expect(html).toMatch(/<button[^>]*data-configure-input[^>]*>\s*Configure for Definition A · v2/)
    const unavailable = await general({ step: 'Console · Step 1', ref: refOf(APPLICANT), configure: { ok: false, label: 'Applicant · v1', reason: 'Transform v2 can’t read Applicant · v1.' } })
    expect(unavailable).not.toMatch(/data-configure-input/)
    expect(unavailable).toMatch(/data-configure-unavailable[^>]*>Transform v2 can’t read Applicant · v1\./)
  })

  it('General never shows a draft’s input as applied', async () => {
    const offer = configureFor(config, draft, A2, v2)
    const html = await general({ step: 'Console · Step 1', ref: A2, configure: null }, (offer as { draft: TransformDraft }).draft)
    expect(html).toMatch(/data-input-pinned[^>]*>\s*Definition A · v2\s*<span[^>]*data-input-draft[^>]*>Draft · not applied/)
    expect(text(html)).toMatch(/Applied Mapping reads Definition A · v1 Draft reads Definition A · v2 · not applied/)
    expect(text(html)).toContain('The draft reads what arrives. Apply it to use it; until then a run can’t get past the Transform.')
  })

  it('General says when nothing is connected, and keeps the configuration', async () => {
    const html = await general({ step: null, ref: null, configure: null })
    expect(text(html)).toContain('Nothing is connected into the Transform, so nothing known arrives. Its configuration is kept as it is.')
  })

  it('the Designer’s inspector names the discrepancy, with the same action', async () => {
    const arrival = { contracts: inputContracts({ connected: true, ref: A2 }, config, draft), from: 'Console · Step 1', configure: { ok: true, label: 'Definition A · v2' }, label: scopeOf(config, WORKSPACE).label }
    const html = await renderSurface('inspector', config, draft, v2, record, { arrival })
    expect(html).toMatch(/data-input-contracts="differs"/)
    expect(html).toMatch(/data-configure-input/)
    const agree = await renderSurface('inspector', config, draft, v2, record)
    expect(agree).not.toMatch(/data-input-contracts/)
  })
})

describe('7. What the Designer does with them', () => {
  const page = readFileSync(join(import.meta.dirname, '../app/dev/designer/SpatialDesigner.vue'), 'utf8')
  it('configuring changes the draft as one undoable change, and nothing applied', () => {
    const fn = page.slice(page.indexOf('function configureInput()'), page.indexOf('const incoming = computed<IncomingView>'))
    expect(fn).toMatch(/setDraft\(offer\.draft, false\)/)
    expect(fn).not.toMatch(/config\.value =|apply\(|stepFeatures\.value =|connections\.value =/)
  })
  it('connecting makes the connection as intended, and only says why where it doesn’t fit', () => {
    const made = page.slice(page.indexOf('function made('), page.indexOf('function connect('))
    expect(made).toMatch(/connections\.value = next/)
    expect(made).not.toMatch(/setDraft|config\.value =|pinKey|stepFeatures/)
  })
  it('says where a run stopped, and how, never "completed"', () => {
    expect(page).toMatch(/stopped at \$\{stepTitle\(outcome\.at\)\}\$\{how \? ` · \$\{outcomeLabel\(how\)\.toLowerCase\(\)\}` : ''\}/)
  })
})
