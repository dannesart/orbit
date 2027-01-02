// A Transform step's Mapping, persisted (migration 019, server/utils/mappings.ts), on Orbit's real
// migrations as orbit_app: drafts saved unfinished and by revision, server-authoritative Apply making
// immutable versions only when something changed, one Mapping per pair of exact contracts, the step's
// applied version, the Workflow's editing permissions, workspace isolation, and what the database
// itself holds whatever code writes.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition, createDefinitionVersion, listCatalogue } from '../server/utils/definitions'
import { applyMapping, getTransformConfiguration, getWorkflowMappingSummaries, saveMappingDraft } from '../server/utils/mappings'
import { createWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import type { MappingProperty } from '../shared/features/mappings'
import { standInForSaveHistory } from './before-save-history'
import { startTestDatabase } from './db'

let app: Awaited<ReturnType<typeof startTestDatabase>>
let root: Awaited<ReturnType<typeof startTestDatabase>>
beforeAll(async () => { [app, root] = await Promise.all([startTestDatabase({ asApp: true }), startTestDatabase()]) }, 60_000)
afterAll(async () => { await Promise.all([app.close(), root.close()]) })
const sql = () => app.sql

let n = 0
async function person(name: string, db = sql()) {
  const email = `${name.toLowerCase()}${++n}@example.com`
  const account = await upsertAccount(db, `auth-${email}`, email)
  await setName(db, account.id, name)
  return { id: account.id }
}
const P = (name: string, source: unknown): MappingProperty => ({ name, source: source as MappingProperty['source'] })
const prop = (name: string) => ({ kind: 'property', name })
const call = (fn: string, ...args: unknown[]) => ({ kind: 'call', fn, args })

/**
 * A workspace (owner, steward, a member who makes the Workflow, another member, an outsider) with
 * Person and Badge Definitions, and a Workflow whose draft has a Transform step and a Console step.
 */
async function world(db = sql()) {
  const [owner, steward, maker, other, outsider] = [await person('Olive', db), await person('Sam', db), await person('Mia', db), await person('Oscar', db), await person('Stan', db)]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${maker.id}, ${ws}, 'member'), (${other.id}, ${ws}, 'member')`
  const define = async (name: string, fields: unknown) => {
    const r = await createDefinition(db, owner.id, ws, name, fields)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return { id: r.definition.id, version: 1 }
  }
  const person1 = await define('Person', [{ name: 'firstName', type: 'string' }, { name: 'lastName', type: 'string' }, { name: 'nickname', type: 'string', optional: true }])
  const badge1 = await define('Badge', [{ name: 'initials', type: 'string' }, { name: 'nickname', type: 'string', optional: true }])
  const made = await createWorkflow(db, maker.id, ws, { name: 'Badges' })
  if (!made.ok) throw new Error(JSON.stringify(made))
  const workflow = made.workflow.id
  const transform = randomUUID()
  const consoleStep = randomUUID()
  const graph = {
    steps: [
      { id: transform, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 0, y: 0 } },
      { id: consoleStep, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 200, y: 0 } },
    ],
    connections: [],
  }
  const saved = await saveWorkflowDraft(db, maker.id, ws, workflow, { basedOn: 1, name: 'Badges', description: '', graph })
  if (!saved.ok) throw new Error(JSON.stringify(saved))
  const VALID = [
    P('initials', call('join', { kind: 'list', items: [call('firstCharacter', prop('firstName')), call('firstCharacter', prop('lastName'))] }, { kind: 'literal', value: '' })),
    P('nickname', prop('nickname')),
  ]
  const draft = (change: Record<string, unknown> = {}) => ({ input: person1, output: badge1, properties: VALID, aside: [], ...change })
  const save = (who: { id: string }, basedOn: number | null, change: Record<string, unknown> = {}, step: string = transform, workspace = ws) =>
    saveMappingDraft(db, who.id, workspace, workflow, step, { basedOn, ...draft(change) })
  const apply = (who: { id: string }, basedOn: number, step: string = transform, workspace = ws) => applyMapping(db, who.id, workspace, workflow, step, { basedOn })
  const read = (who: { id: string }, step: string = transform, workspace = ws) => getTransformConfiguration(db, who.id, workspace, workflow, step)
  return { ws, owner, steward, maker, other, outsider, person1, badge1, workflow, transform, consoleStep, VALID, define, save, apply, read, db }
}
/** Every applied version of one step's Mappings, in the order they were applied. */
const versions = async (step: string, db = sql()) => db<{ mapping_id: string; version: number; properties: unknown; feature_id: string; feature_version: number; applied_by: string; applied_at: Date }[]>`
  SELECT v.mapping_id, v.version, v.properties, v.feature_id, v.feature_version, v.applied_by, v.applied_at
  FROM orbit.mapping_versions v JOIN orbit.mappings m ON m.id = v.mapping_id JOIN orbit.transform_configurations c ON c.id = m.configuration_id
  WHERE c.step_id = ${step} ORDER BY v.applied_at, v.mapping_id, v.version`

describe('Reading a step’s Mapping', () => {
  it('starts with nothing: no draft, nothing applied, an assessment that says what to choose first', async () => {
    const w = await world()
    const r = await w.read(w.other)
    expect(r).toMatchObject({ ok: true, configuration: { draft: null, applied: null, mappings: [], feature: { id: 'orbit.transform', version: 1 }, mayEdit: false } })
    expect(r.ok && r.configuration.assessment).toMatchObject({ state: 'incomplete', plan: null })
    expect(r.ok && r.configuration.assessment.problems.map((p) => p.code)).toEqual(['input_not_chosen', 'output_not_chosen'])
    expect((await w.read(w.maker)).ok && (await w.read(w.maker) as { configuration: { mayEdit: boolean } }).configuration.mayEdit).toBe(true)
  })

  it('is only for Transform steps in the Workflow’s draft, in this workspace', async () => {
    const w = await world()
    expect(await w.read(w.other, w.consoleStep)).toEqual({ ok: false, reason: 'not_configurable' })
    expect(await w.read(w.other, randomUUID())).toEqual({ ok: false, reason: 'step_not_found' })
    expect(await w.read(w.other, 'not-a-step')).toEqual({ ok: false, reason: 'step_not_found' })
    expect(await w.read(w.outsider)).toEqual({ ok: false, reason: 'not_found' })
    const elsewhere = await world()
    expect(await getTransformConfiguration(sql(), elsewhere.owner.id, elsewhere.ws, w.workflow, w.transform)).toEqual({ ok: false, reason: 'not_found' })
  })
})

describe('A Workflow’s Mappings at a glance', () => {
  it('derives each Transform step’s standing from its saved draft and what it has applied, assessed the same way, for any member', async () => {
    const w = await world()
    const summaries = () => getWorkflowMappingSummaries(sql(), w.other.id, w.ws, w.workflow)
    // Nothing saved: listed (a Transform step), assessed as an empty draft. The Console step isn't listed.
    expect(await summaries()).toEqual({ ok: true, steps: [{ stepId: w.transform, draft: null, applied: null, state: 'incomplete', problems: { unfinished: 2, invalid: 0, unresolved: 0 } }] })
    await w.save(w.maker, null)
    await w.apply(w.maker, 1)
    await w.save(w.maker, 1, { properties: [P('initials', call('reverse', prop('firstName')))] })
    const read = await w.read(w.other)
    const summary = await summaries()
    expect(summary).toEqual({ ok: true, steps: [{
      stepId: w.transform,
      draft: { revision: 2, input: w.person1, output: w.badge1 },
      applied: { input: w.person1, output: w.badge1, version: 1 },
      state: 'invalid',
      problems: { unfinished: 0, invalid: 1, unresolved: 0 },
    }] })
    // The same assessment the step's own read gives.
    expect(read.ok && read.configuration.assessment.state).toBe('invalid')
  })

  it('is for members of the Workflow’s workspace only', async () => {
    const w = await world()
    expect(await getWorkflowMappingSummaries(sql(), w.outsider.id, w.ws, w.workflow)).toEqual({ ok: false, reason: 'not_found' })
    const elsewhere = await world()
    expect(await getWorkflowMappingSummaries(sql(), elsewhere.owner.id, elsewhere.ws, w.workflow)).toEqual({ ok: false, reason: 'not_found' })
    expect(await getWorkflowMappingSummaries(sql(), w.owner.id, w.ws, 'not-an-id')).toEqual({ ok: false, reason: 'not_found' })
  })
})

describe('Saving a draft', () => {
  it('keeps unfinished work by revision: the first from nothing, each next from the latest; never over someone else’s', async () => {
    const w = await world()
    const first = await w.save(w.maker, null, { output: null, properties: [] })
    expect(first).toMatchObject({ ok: true, changed: true, configuration: { draft: { revision: 1, input: w.person1, output: null }, assessment: { state: 'incomplete' } } })
    expect(await w.save(w.steward, null)).toMatchObject({ ok: false, reason: 'stale', latest: 1 }) // someone saved the first already
    const second = await w.save(w.steward, 1)
    expect(second).toMatchObject({ ok: true, changed: true, configuration: { draft: { revision: 2, updatedBy: { name: 'Sam' } }, assessment: { state: 'applicable' } } })
    expect(await w.save(w.maker, 1, { properties: [] })).toMatchObject({ ok: false, reason: 'stale', latest: 2, problems: [expect.stringMatching(/Nothing of yours was saved/)] })
    expect(await w.save(w.maker, 3)).toMatchObject({ ok: false, reason: 'invalid_base' })
    // Exactly what's saved (order is presentation): no revision.
    expect(await w.save(w.maker, 2, { properties: [...w.VALID].reverse() })).toMatchObject({ ok: true, changed: false, configuration: { draft: { revision: 2 } } })
  })

  it('names only this workspace’s own exact Definition versions', async () => {
    const w = await world()
    const elsewhere = await world()
    expect(await w.save(w.maker, null, { input: elsewhere.person1 })).toMatchObject({ ok: false, reason: 'invalid_draft', problems: [expect.stringMatching(/isn’t one of this workspace’s/)] })
    expect(await w.save(w.maker, null, { output: { ...w.badge1, version: 2 } })).toMatchObject({ ok: false, reason: 'invalid_draft' })
    expect(await w.save(w.maker, null, { input: { id: 'x', version: 1 } })).toMatchObject({ ok: false, reason: 'invalid_draft' })
    expect(await w.read(w.maker)).toMatchObject({ configuration: { draft: null } })
  })

  it('is for the Workflow’s maker, the owner and stewards; another member may look but not change it', async () => {
    const w = await world()
    expect(await w.save(w.other, null)).toEqual({ ok: false, reason: 'forbidden' })
    expect(await w.save(w.outsider, null)).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.save(w.owner, null)).toMatchObject({ ok: true })
    expect(await w.save(w.maker, 1, { properties: [] })).toMatchObject({ ok: true })
    expect(await w.apply(w.other, 2)).toEqual({ ok: false, reason: 'forbidden' })
    expect(await w.save(w.maker, null, {}, w.consoleStep)).toEqual({ ok: false, reason: 'not_configurable' })
  })

  it('lets the maker, a member, configure and apply the Mapping, but never create a Definition for it: that stays the owner’s and stewards’', async () => {
    const w = await world()
    // What Mapping Studio is told: may edit the Mapping, may not create Definitions ("Create a Definition" isn't offered).
    expect(await w.read(w.maker)).toMatchObject({ ok: true, configuration: { mayEdit: true } })
    expect(await listCatalogue(w.db, w.maker.id, w.ws)).toMatchObject({ mayCreate: false })
    expect(await listCatalogue(w.db, w.owner.id, w.ws)).toMatchObject({ mayCreate: true })
    expect(await listCatalogue(w.db, w.steward.id, w.ws)).toMatchObject({ mayCreate: true })
    // And what the server does, whatever a client offers.
    const fields = [{ name: 'name', type: 'string' }]
    expect(await createDefinition(w.db, w.maker.id, w.ws, 'Employee', fields)).toEqual({ ok: false, reason: 'forbidden' })
    expect((await listCatalogue(w.db, w.maker.id, w.ws))!.definitions.map((d) => d.name)).toEqual(['Badge', 'Person'])
    // Configuring and applying are theirs all the same.
    expect(await w.save(w.maker, null)).toMatchObject({ ok: true, configuration: { draft: { revision: 1 } } })
    expect(await w.apply(w.maker, 1)).toMatchObject({ ok: true, configuration: { applied: { version: 1 } } })
    // A Definition a steward creates is theirs to build at once.
    const made = await createDefinition(w.db, w.steward.id, w.ws, 'Employee', fields)
    if (!made.ok) throw new Error(JSON.stringify(made))
    expect(await w.save(w.maker, 1, { output: { id: made.definition.id, version: 1 }, properties: [P('name', prop('firstName'))] })).toMatchObject({ ok: true, configuration: { draft: { revision: 2 }, assessment: { state: 'applicable' } } })
  })
})

describe('Applying: only what the server finds applicable, versions only for something new', () => {
  it('applies version 1 of the Mapping for exactly the draft’s contracts, and applying it again changes nothing', async () => {
    const w = await world()
    await w.save(w.maker, null)
    const applied = await w.apply(w.maker, 1)
    expect(applied).toMatchObject({ ok: true, changed: true, configuration: { applied: { input: w.person1, output: w.badge1, version: 1 }, assessment: { state: 'unchanged' } } })
    if (!applied.ok) return
    expect(applied.configuration.mappings).toHaveLength(1)
    expect(applied.configuration.mappings[0]!.versions).toEqual([expect.objectContaining({ version: 1, feature: { id: 'orbit.transform', version: 1 }, appliedBy: { you: true, name: 'Mia' } })])
    const before = await versions(w.transform)
    expect(await w.apply(w.maker, 1)).toMatchObject({ ok: true, changed: false })
    expect(await w.apply(w.steward, 1)).toMatchObject({ ok: true, changed: false })
    expect(await versions(w.transform)).toEqual(before)
  })

  it('refuses a draft the server finds unfinished or wrong, whatever a client thinks of it, and makes nothing', async () => {
    const w = await world()
    await w.save(w.maker, null, { properties: w.VALID.filter((p) => p.name !== 'initials') })
    const incomplete = await w.apply(w.maker, 1)
    expect(incomplete).toMatchObject({ ok: false, reason: 'not_applicable', assessment: { state: 'incomplete' }, problems: ['initials needs a value.'] })
    await w.save(w.maker, 1, { properties: [P('initials', call('reverse', prop('firstName')))] })
    expect(await w.apply(w.maker, 2)).toMatchObject({ ok: false, reason: 'not_applicable', assessment: { state: 'invalid' } })
    await w.save(w.maker, 2, { output: null })
    expect(await w.apply(w.maker, 3)).toMatchObject({ ok: false, reason: 'not_applicable', assessment: { state: 'incomplete', plan: null } })
    expect(await sql()`SELECT 1 FROM orbit.mappings m JOIN orbit.transform_configurations c ON c.id = m.configuration_id WHERE c.step_id = ${w.transform}`).toHaveLength(0)
  })

  it('applies exactly the revision asked for: a newer one saved meanwhile is a conflict', async () => {
    const w = await world()
    await w.save(w.maker, null)
    await w.save(w.steward, 1, { properties: [...w.VALID, P('nickname2', prop('nickname'))] })
    expect(await w.apply(w.maker, 1)).toMatchObject({ ok: false, reason: 'stale', latest: 2 })
    expect(await w.apply(w.maker, 5)).toMatchObject({ ok: false, reason: 'invalid_base' })
    expect(await w.apply(w.maker, 0)).toMatchObject({ ok: false, reason: 'invalid_base' })
  })

  it('keeps every applied version as it was when the draft changes, and makes the next only when properties change', async () => {
    const w = await world()
    await w.save(w.maker, null)
    await w.apply(w.maker, 1)
    const v1 = await versions(w.transform)
    // The draft changes: nothing applied changes.
    const changed = await w.save(w.maker, 1, { properties: [w.VALID[0]!, P('nickname', call('trim', prop('nickname')))] })
    expect(changed).toMatchObject({ ok: true, configuration: { applied: { version: 1 }, assessment: { state: 'applicable', plan: { version: 2, createsVersion: true } } } })
    expect(await versions(w.transform)).toEqual(v1)
    expect(await w.apply(w.maker, 2)).toMatchObject({ ok: true, changed: true, configuration: { applied: { version: 2 } } })
    const now = await versions(w.transform)
    expect(now.slice(0, 1)).toEqual(v1) // version 1, exactly as it was
    expect(now.map((v) => v.version)).toEqual([1, 2])
  })

  it('treats other contracts as another Mapping: never reinterprets one; going back points at what was applied, without a new version', async () => {
    const w = await world()
    await w.save(w.maker, null)
    await w.apply(w.maker, 1)
    // Badge's next version: the same properties, but another contract: another Mapping, at version 1.
    const next = await createDefinitionVersion(w.db, w.owner.id, w.ws, w.badge1.id, 1, [{ name: 'initials', type: 'string' }, { name: 'nickname', type: 'string', optional: true }, { name: 'team', type: 'string', optional: true }])
    expect(next.ok).toBe(true)
    const badge2 = { id: w.badge1.id, version: 2 }
    await w.save(w.maker, 1, { output: badge2 })
    const toV2 = await w.apply(w.maker, 2)
    expect(toV2).toMatchObject({ ok: true, changed: true, configuration: { applied: { output: badge2, version: 1 } } })
    if (!toV2.ok) return
    expect(toV2.configuration.mappings.map((m) => [m.output.version, m.versions.map((v) => v.version)])).toEqual([[1, [1]], [2, [1]]])
    // Back to Badge v1 with what was applied there: that version again, nothing new made.
    const count = (await versions(w.transform)).length
    await w.save(w.maker, 2, { output: w.badge1 })
    const back = await w.apply(w.maker, 3)
    expect(back).toMatchObject({ ok: true, changed: true, configuration: { applied: { output: w.badge1, version: 1 } } })
    expect(await versions(w.transform)).toHaveLength(count)
  })

  it('records who applied each version; a name only while they belong here', async () => {
    const w = await world()
    await w.save(w.steward, null)
    await w.apply(w.steward, 1)
    await w.db`DELETE FROM orbit.memberships WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    const r = await w.read(w.maker)
    expect(r.ok && r.configuration.mappings[0]!.versions[0]!.appliedBy).toEqual({ you: false, name: null })
    expect(r.ok && r.configuration.draft?.updatedBy).toEqual({ you: false, name: null })
    expect((await versions(w.transform)).at(-1)!.applied_by).toBe(w.steward.id)
  })

  it('refuses saving and applying once the step is no longer in the Workflow’s draft; what was applied stays', async () => {
    const w = await world()
    await w.save(w.maker, null)
    await w.apply(w.maker, 1)
    const kept = await versions(w.transform)
    expect(await saveWorkflowDraft(w.db, w.maker.id, w.ws, w.workflow, { basedOn: 2, name: 'Badges', description: '', graph: { steps: [], connections: [] } })).toMatchObject({ ok: true })
    expect(await w.save(w.maker, 1, { properties: [] })).toEqual({ ok: false, reason: 'step_not_found' })
    expect(await w.apply(w.maker, 1)).toEqual({ ok: false, reason: 'step_not_found' })
    expect(await versions(w.transform)).toEqual(kept)
  })
})

describe('What the database holds, whatever code writes', () => {
  async function applied(db = root.sql) {
    const w = await world(db)
    await w.save(w.maker, null)
    const r = await w.apply(w.maker, 1)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return { ...w, mappingId: r.configuration.applied!.mappingId }
  }

  it('never changes or deletes an applied version, and versions follow each other, each changing something', async () => {
    const w = await applied()
    await expect(root.sql`UPDATE orbit.mapping_versions SET properties = '[]' WHERE mapping_id = ${w.mappingId}`).rejects.toThrow(/can't be changed or deleted/)
    await expect(root.sql`DELETE FROM orbit.mapping_versions WHERE mapping_id = ${w.mappingId}`).rejects.toThrow(/can't be changed or deleted/)
    const insert = (version: number, properties: unknown) => root.sql`
      INSERT INTO orbit.mapping_versions (mapping_id, workspace_id, version, feature_id, feature_version, properties, applied_by)
      SELECT ${w.mappingId}, ${w.ws}, ${version}, 'orbit.transform', 1, ${root.sql.json(properties as never)}, ${w.owner.id}`
    await expect(insert(3, [])).rejects.toThrow(/the next version is 2/)
    const [v1] = await root.sql<{ properties: unknown }[]>`SELECT properties FROM orbit.mapping_versions WHERE mapping_id = ${w.mappingId}`
    await expect(insert(2, v1!.properties)).rejects.toThrow(/would change nothing/)
  })

  it('lets a step apply only its own Mappings’ versions, and never nothing once something is applied', async () => {
    const a = await applied()
    const b = await applied()
    await expect(root.sql`UPDATE orbit.transform_configurations SET applied_mapping_id = ${b.mappingId} WHERE step_id = ${a.transform}`).rejects.toThrow(/transform_configurations_applied_mapping/)
    await expect(root.sql`UPDATE orbit.transform_configurations SET applied_mapping_id = NULL, applied_version = NULL WHERE step_id = ${a.transform}`).rejects.toThrow(/never removed/)
    await expect(root.sql`UPDATE orbit.transform_configurations SET applied_version = 7 WHERE step_id = ${a.transform}`).rejects.toThrow(/transform_configurations_applied_version/)
  })

  it('keeps a draft’s revisions in sequence: a change is the next revision; changing only what’s applied keeps it', async () => {
    const a = await applied()
    await expect(root.sql`UPDATE orbit.transform_configurations SET properties = '[]' WHERE step_id = ${a.transform}`).rejects.toThrow(/is its next revision/)
    await expect(root.sql`UPDATE orbit.transform_configurations SET revision = 3, properties = '[]' WHERE step_id = ${a.transform}`).rejects.toThrow(/the next one is 2/)
    await expect(root.sql`UPDATE orbit.transform_configurations SET revision = 2 WHERE step_id = ${a.transform}`).rejects.toThrow(/would change nothing/)
    await expect(root.sql`UPDATE orbit.transform_configurations SET step_id = ${randomUUID()} WHERE step_id = ${a.transform}`).rejects.toThrow(/belongs to it for good/)
  })

  it('never names another workspace’s Definition versions, nor files anything under another workspace', async () => {
    const a = await applied()
    const b = await world(root.sql)
    await expect(root.sql`UPDATE orbit.transform_configurations SET revision = 2, input_definition_id = ${b.person1.id}, input_version = 1 WHERE step_id = ${a.transform}`)
      .rejects.toThrow(/transform_configurations_input_version/)
    await expect(root.sql`
      INSERT INTO orbit.mappings (workspace_id, configuration_id, input_definition_id, input_version, output_definition_id, output_version, created_by)
      SELECT ${b.ws}, id, ${b.person1.id}, 1, ${b.badge1.id}, 1, ${b.owner.id} FROM orbit.transform_configurations WHERE step_id = ${a.transform}`)
      .rejects.toThrow(/mappings_configuration/)
  })

  it('gives orbit_app reading, making and moving forward only: never deleting, rewriting history or choosing ids and times', async () => {
    const w = await world()
    await w.save(w.maker, null)
    const r = await w.apply(w.maker, 1)
    const mappingId = r.ok ? r.configuration.applied!.mappingId : ''
    await expect(sql()`DELETE FROM orbit.transform_configurations WHERE step_id = ${w.transform}`).rejects.toThrow(/permission denied/)
    await expect(sql()`DELETE FROM orbit.mappings WHERE id = ${mappingId}`).rejects.toThrow(/permission denied/)
    await expect(sql()`UPDATE orbit.mappings SET output_version = 2 WHERE id = ${mappingId}`).rejects.toThrow(/permission denied/)
    await expect(sql()`UPDATE orbit.mapping_versions SET properties = '[]' WHERE mapping_id = ${mappingId}`).rejects.toThrow(/permission denied/)
    await expect(sql()`UPDATE orbit.transform_configurations SET created_at = now() WHERE step_id = ${w.transform}`).rejects.toThrow(/permission denied/)
    for (const role of ['anon', 'authenticated', 'public']) {
      for (const table of ['orbit.transform_configurations', 'orbit.mappings', 'orbit.mapping_versions']) {
        const [p] = await root.sql<{ any: boolean }[]>`SELECT has_table_privilege(${role}, ${table}, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any`
        expect(p!.any, `${role} ${table}`).toBe(false)
      }
    }
  })

  it('migration 019 is additive: on a database at 018 with data, it adds Mappings and changes nothing else', async () => {
    const old = await startTestDatabase({ upTo: '018_read_knowledge_capability.sql' })
    try {
      const db = old.sql
      await standInForSaveHistory(db)
      const w = await world(db)
      const NEW = ['transform_configurations', 'mappings', 'mapping_versions']
      const facts = async () => {
        const tables = (await db<{ t: string }[]>`SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND c.relname <> 'schema_migrations' AND NOT (c.relname = ANY(${NEW})) ORDER BY 1`).map((r) => r.t)
        const rows: Record<string, unknown> = {}
        for (const t of tables) rows[t] = (await db.unsafe(`SELECT to_jsonb(x)::text AS r FROM orbit.${t} x ORDER BY 1`)).map((r) => r.r)
        return {
          rows,
          constraints: await db`SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND NOT (c.relname = ANY(${NEW})) ORDER BY 1, 2`,
          acl: await db`SELECT c.relname, c.relacl::text AS acl FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND NOT (c.relname = ANY(${NEW})) ORDER BY 1`,
          triggers: await db`SELECT c.relname, t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND NOT t.tgisinternal AND NOT (c.relname = ANY(${NEW})) ORDER BY 1, 2`,
        }
      }
      expect(w.workflow).toBeTruthy()
      const before = await facts()
      expect(await migrate(db, { upTo: '019_mappings.sql' })).toEqual(['019_mappings.sql'])
      expect(await migrate(db, { upTo: '019_mappings.sql' })).toEqual([])
      expect(await facts()).toEqual(before)
    } finally {
      await old.close()
    }
  }, 60_000)
})
