// Executions, recorded (migration 020, server/utils/executions.ts), on Orbit's real migrations as
// orbit_app: a Workflow's saved draft run from its Input with a Value given by hand (M9.2), each
// Transform step with exactly the Mapping version it has applied (never a draft), recorded whole with
// its frozen composition and evidence, never its values; what's refused and never recorded; who may
// run and read; and what the database itself holds.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition, createDefinitionVersion } from '../server/utils/definitions'
import { getExecution, listExecutions, startExecution } from '../server/utils/executions'
import { applyMapping, saveMappingDraft } from '../server/utils/mappings'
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
const prop = (name: string) => ({ kind: 'property', name })
const call = (fn: string, ...args: unknown[]) => ({ kind: 'call', fn, args })
const P = (name: string, source: unknown): MappingProperty => ({ name, source: source as MappingProperty['source'] })
/** What a run is given by hand: plain JSON for Person v1. */
const ADA = { firstName: 'Ada', lastName: 'Lovelace', age: 7719 }

/**
 * A workspace (owner, a member who makes the Workflow, another member, an outsider) with Person and
 * Badge, and a saved Workflow: Input (Person v1) → Transform → Console. Runs are given Ada by hand.
 */
async function world(db = sql()) {
  const [owner, maker, other, outsider] = [await person('Olive', db), await person('Mia', db), await person('Oscar', db), await person('Stan', db)]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  await createWorkspace(db, outsider.id, `Elsewhere ${n}`)
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${maker.id}, ${ws}, 'member'), (${other.id}, ${ws}, 'member')`
  const define = async (name: string, fields: unknown) => {
    const r = await createDefinition(db, owner.id, ws, name, fields)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return { id: r.definition.id, version: 1 }
  }
  const person1 = await define('Person', [{ name: 'firstName', type: 'string' }, { name: 'lastName', type: 'string' }, { name: 'age', type: 'number' }])
  const badge1 = await define('Badge', [{ name: 'initials', type: 'string' }, { name: 'age', type: 'number' }])
  const made = await createWorkflow(db, maker.id, ws, { name: 'Badges' })
  if (!made.ok) throw new Error(JSON.stringify(made))
  const workflow = made.workflow.id
  const [start, transform, consoleStep] = [randomUUID(), randomUUID(), randomUUID()]
  const graph = (sample?: Record<string, unknown>) => ({
    steps: [
      { id: start, kind: 'input', position: { x: 0, y: 0 }, definition: person1, ...(sample ? { sample } : {}) },
      { id: transform, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 200, y: 0 } },
      { id: consoleStep, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 400, y: 0 } },
    ],
    connections: [{ source: start, target: transform }, { source: transform, target: consoleStep }],
  })
  let revision = 1
  const saveWorkflow = async (g: unknown) => {
    const saved = await saveWorkflowDraft(db, maker.id, ws, workflow, { basedOn: revision, name: 'Badges', description: '', graph: g })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    revision = saved.workflow.draft.revision
  }
  await saveWorkflow(graph())
  const INITIALS = P('initials', call('join', { kind: 'list', items: [call('firstCharacter', prop('firstName')), call('firstCharacter', prop('lastName'))] }, { kind: 'literal', value: '' }))
  let mappingRevision: number | null = null
  const applyProperties = async (properties: MappingProperty[]) => {
    const saved = await saveMappingDraft(db, maker.id, ws, workflow, transform, { basedOn: mappingRevision, input: person1, output: badge1, properties, aside: [] })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    mappingRevision = saved.configuration.draft!.revision
    const applied = await applyMapping(db, maker.id, ws, workflow, transform, { basedOn: mappingRevision })
    if (!applied.ok) throw new Error(JSON.stringify(applied))
  }
  const run = (who: { id: string }, wf = workflow, workspace = ws, value: unknown = ADA, definition = person1) =>
    startExecution(db, who.id, workspace, wf, { definition, value, source: 'manual' })
  /** Person v2 (only a first name), published from the owner. */
  const person2 = async () => {
    const r = await createDefinitionVersion(db, owner.id, ws, person1.id, 1, [{ name: 'firstName', type: 'string' }])
    if (!r.ok) throw new Error(JSON.stringify(r))
    return { id: person1.id, version: 2 }
  }
  return { ws, owner, maker, other, outsider, person1, person2, badge1, workflow, start, transform, consoleStep, graph, saveWorkflow, INITIALS, applyProperties, run, db, mappingRevision: () => mappingRevision }
}

describe('Running a Workflow', () => {
  it('runs its saved draft end to end, records it whole, and gives back what the Console showed, once', async () => {
    const w = await world()
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    const r = await w.run(w.other) // any member
    if (!r.ok) throw new Error(JSON.stringify(r))
    expect(r.execution).toMatchObject({
      outcome: 'succeeded',
      workflow: { id: w.workflow, name: 'Badges' },
      startedBy: { you: true, name: 'Oscar' },
      steps: { total: 3, succeeded: 3 },
      stoppedAt: null,
      inputSource: 'manual',
      // (Saved, then a Mapping applied: each a save of its own.)
      revision: 3,
      now: { revision: 3, name: 'Badges' },
    })
    expect(r.execution.run.map((s) => [s.kind, s.title, s.outcome.kind])).toEqual([['input', 'Input', 'succeeded'], ['feature', 'Transform', 'succeeded'], ['feature', 'Console', 'succeeded']])
    // How it started is evidence (given by hand, for exactly what the Input expects); the Value isn't.
    expect(r.execution.run[0]).toMatchObject({ expects: w.person1, source: 'manual', output: w.person1 })
    // Frozen: the exact Feature, Definition and applied Mapping versions.
    expect(r.execution.run[1]).toMatchObject({ feature: { id: 'orbit.transform', version: 1 }, mapping: { version: 1, input: w.person1, output: w.badge1 }, input: w.person1, output: w.badge1 })
    expect(r.execution.labels).toMatchObject({ [`${w.person1.id}@1`]: 'Person · v1', [`${w.badge1.id}@1`]: 'Badge · v1' })
    expect(r.shown).toEqual([{ stepId: w.consoleStep, data: { initials: 'AL', age: 7719 } }])
    // What entered and came out, for the person who ran it: the accepted Value, and the final one.
    expect(r.values).toEqual({ input: { definition: w.person1, data: ADA }, output: { definition: w.badge1, data: { initials: 'AL', age: 7719 } } })
    // Later, it's the record: the same, and nothing the Console showed.
    const again = await getExecution(w.db, w.maker.id, w.ws, r.execution.id)
    expect(again).toMatchObject({ id: r.execution.id, outcome: 'succeeded', startedBy: { you: false, name: 'Oscar' } })
    expect(JSON.stringify(again)).not.toContain('Lovelace')
    expect((await listExecutions(w.db, w.owner.id, w.ws))!.executions.map((e) => [e.id, e.outcome])).toEqual([[r.execution.id, 'succeeded']])
  })

  it('keeps no values: neither the Value it was given nor any step’s input or output', async () => {
    const w = await world()
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    const r = await w.run(w.maker)
    if (!r.ok) throw new Error('no run')
    const [row] = await app.sql<{ text: string }[]>`SELECT row_to_json(e)::text AS text FROM orbit.executions e WHERE id = ${r.execution.id}`
    // Distinctive values, so none appears in an id or a time by chance.
    for (const value of ['Ada', 'Lovelace', '"AL"', '7719']) expect(row!.text).not.toContain(value)
  })

  it('runs only what’s applied: a Mapping draft never runs, and a step with nothing applied isn’t made up', async () => {
    const w = await world()
    const none = await w.run(w.maker)
    if (!none.ok) throw new Error('no run')
    expect(none.execution).toMatchObject({ outcome: 'failed', stoppedAt: 'Transform', steps: { total: 3, succeeded: 1 } })
    expect(none.execution.run.map((s) => s.outcome)).toEqual([{ kind: 'succeeded' }, { kind: 'not_attempted', reason: 'not_configured' }, { kind: 'not_attempted', reason: 'not_reached' }])
    expect(none.shown).toEqual([])
    expect(none.values).toEqual({ input: { definition: w.person1, data: ADA }, output: null }) // it stopped: no output
    // Applied, then a different draft saved and not applied: the applied version runs.
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    const saved = await saveMappingDraft(w.db, w.maker.id, w.ws, w.workflow, w.transform, { basedOn: w.mappingRevision(), input: w.person1, output: w.badge1, properties: [P('initials', { kind: 'literal', value: 'XX' }), P('age', prop('age'))], aside: [] })
    expect(saved.ok).toBe(true)
    const r = await w.run(w.maker)
    if (!r.ok) throw new Error('no run')
    expect(r.shown[0]!.data).toEqual({ initials: 'AL', age: 7719 })
    expect(r.execution.run[1]!.mapping).toMatchObject({ version: 1 })
  })

  it('refuses a Value that isn’t what its Input expects, says why in structured terms, and records nothing', async () => {
    const w = await world()
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    const r = await w.run(w.maker, w.workflow, w.ws, { firstName: 'Ada', age: 'thirty-six' })
    expect(r).toEqual({ ok: false, reason: 'rejected', rejection: { reason: 'invalid_value', issues: expect.arrayContaining([
      { problem: 'missing', path: ['lastName'], expected: 'string' },
      { problem: 'wrong_type', path: ['age'], expected: 'number', actual: 'string' },
    ]) } })
    expect(JSON.stringify(r)).not.toContain('thirty')
    expect(await w.run(w.maker, w.workflow, w.ws, { ...ADA, firstName: 'a'.repeat(10_001) })).toEqual({ ok: false, reason: 'rejected', rejection: { reason: 'too_large', limit: 'text' } })
    expect(await w.run(w.maker, w.workflow, w.ws, null)).toMatchObject({ ok: false, reason: 'rejected', rejection: { reason: 'invalid_value' } })
    expect((await listExecutions(w.db, w.maker.id, w.ws))!.executions).toEqual([])
  })

  it('refuses a Value supplied for another version than its Input expects now (stale), and records nothing', async () => {
    const w = await world()
    const person2 = await w.person2()
    // Supplied as Person v2, but the Input expects v1: never judged against another version.
    expect(await w.run(w.maker, w.workflow, w.ws, { firstName: 'Ada' }, person2)).toEqual({ ok: false, reason: 'stale_contract', expected: w.person1, label: 'Person · v1' })
    // The Input moves to v2: a form made for v1 is now the stale one.
    const g = w.graph()
    await w.saveWorkflow({ ...g, steps: [{ ...g.steps[0], definition: person2 }, ...g.steps.slice(1)] })
    expect(await w.run(w.maker)).toEqual({ ok: false, reason: 'stale_contract', expected: person2, label: 'Person · v2' })
    expect((await listExecutions(w.db, w.maker.id, w.ws))!.executions).toEqual([])
  })

  it('never starts with its sample: only with the Value it’s given', async () => {
    const w = await world()
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    await w.saveWorkflow(w.graph({ firstName: 'Grace', lastName: 'Hopper', age: '85' }))
    const r = await w.run(w.maker)
    if (!r.ok) throw new Error('no run')
    expect(r.shown[0]!.data).toEqual({ initials: 'AL', age: 7719 })
  })

  it('runs a Workflow still saved with Example data (before migration 022) as the Input it is, never with its values', async () => {
    const w = await world()
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    const g = w.graph()
    const example = { id: w.start, kind: 'example', position: { x: 0, y: 0 }, example: { definition: w.person1, values: { firstName: 'Grace', lastName: 'Hopper', age: '85' } } }
    // As an earlier release saved it (this release's save would keep it as an Input).
    await app.sql.begin(async (tx) => {
      await tx`UPDATE orbit.workflow_drafts SET graph = ${tx.json({ ...g, steps: [example, ...g.steps.slice(1)] } as never)}, revision = revision + 1 WHERE workflow_id = ${w.workflow}`
      await tx`INSERT INTO orbit.workflow_saves (draft_id) SELECT id FROM orbit.workflow_drafts WHERE workflow_id = ${w.workflow}`
    })
    const r = await w.run(w.maker)
    if (!r.ok) throw new Error(JSON.stringify(r))
    expect(r.execution.run[0]).toMatchObject({ id: w.start, kind: 'input', title: 'Input', expects: w.person1, source: 'manual' })
    expect(r.shown[0]!.data).toEqual({ initials: 'AL', age: 7719 })
  })

  it('keeps a save from an older client (with Example data) as the Input it is: Example data is never written again', async () => {
    const w = await world()
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    const g = w.graph()
    const values = { firstName: 'Grace', lastName: 'Hopper', age: '85' }
    const legacy = { ...g, steps: [{ id: w.start, kind: 'example', position: { x: 4, y: 5 }, example: { definition: w.person1, values } }, ...g.steps.slice(1)] }
    const revision = async () => (await app.sql<{ revision: number }[]>`SELECT revision FROM orbit.workflow_drafts WHERE workflow_id = ${w.workflow}`)[0]!.revision
    const stored = async () => (await app.sql<{ graph: { steps: unknown[]; connections: unknown[] } }[]>`SELECT graph FROM orbit.workflow_drafts WHERE workflow_id = ${w.workflow}`)[0]!.graph
    const save = (basedOn: number) => saveWorkflowDraft(w.db, w.maker.id, w.ws, w.workflow, { basedOn, name: 'Badges', description: '', graph: legacy })
    const before = await revision()
    expect(await save(before)).toMatchObject({ ok: true, changed: true, workflow: { draft: { revision: before + 1 } } })
    // The same identity, place, connections and authored values, as the Input's sample.
    expect(await stored()).toEqual({ ...g, steps: [{ id: w.start, kind: 'input', position: { x: 4, y: 5 }, definition: w.person1, sample: values }, ...g.steps.slice(1)] })
    expect(JSON.stringify(await stored())).not.toContain('"example"')
    // Sent again, it's exactly what's saved: no new revision. From an earlier revision, it's stale.
    expect(await save(before + 1)).toMatchObject({ ok: true, changed: false })
    expect(await save(before)).toMatchObject({ ok: false, reason: 'stale', latest: before + 1 })
    // The Transform step keeps its applied Mapping: it still runs.
    const r = await w.run(w.maker)
    if (!r.ok) throw new Error(JSON.stringify(r))
    expect(r.execution.run[1]!.mapping).toMatchObject({ version: 1 })
    expect(r.shown[0]!.data).toEqual({ initials: 'AL', age: 7719 })
  })

  it('reads a run recorded from Example data (before the Input) as it was recorded, for good', async () => {
    const w = await world()
    const composition = [{ id: w.start, kind: 'example', title: 'Example data', example: w.person1 }, { id: w.transform, kind: 'feature', title: 'Transform', feature: { id: 'orbit.transform', version: 1 }, mapping: null }]
    const steps = [{ stepId: w.start, outcome: { kind: 'succeeded' }, output: w.person1, present: [['age']] }, { stepId: w.transform, input: w.person1, outcome: { kind: 'not_attempted', reason: 'not_configured' } }]
    const [made] = await app.sql<{ id: string }[]>`INSERT INTO orbit.executions (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps)
      VALUES (${w.ws}, ${w.workflow}, 1, 'Badges', ${w.maker.id}, 'failed', ${app.sql.json(composition as never)}, ${app.sql.json(steps as never)}) RETURNING id`
    const read = await getExecution(w.db, w.maker.id, w.ws, made!.id)
    expect(read).toMatchObject({ outcome: 'failed', stoppedAt: 'Transform', labels: { [`${w.person1.id}@1`]: 'Person · v1' } })
    expect(read!.run[0]).toMatchObject({ kind: 'example', title: 'Example data', example: w.person1, output: w.person1 })
  })

  it('says when a Workflow has nothing to run, and records nothing', async () => {
    const w = await world()
    await w.saveWorkflow({ steps: [], connections: [] })
    expect(await w.run(w.maker)).toMatchObject({ ok: false, reason: 'not_runnable', problems: [expect.stringMatching(/no Input/)] })
    await w.saveWorkflow({ steps: [{ id: w.start, kind: 'input', position: { x: 0, y: 0 } }, w.graph().steps[1]], connections: [{ source: w.start, target: w.transform }] })
    expect(await w.run(w.maker)).toMatchObject({ ok: false, reason: 'not_runnable', problems: [expect.stringMatching(/doesn’t say what it starts with/)] })
    await w.saveWorkflow({ steps: [w.graph().steps[0]], connections: [] })
    expect(await w.run(w.maker)).toMatchObject({ ok: false, reason: 'not_runnable', problems: [expect.stringMatching(/Nothing is connected/)] })
    expect((await listExecutions(w.db, w.maker.id, w.ws))!.executions).toEqual([])
  })

  it('knows the Workflow has changed since a run, and never changes the run', async () => {
    const w = await world()
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    const r = await w.run(w.maker)
    if (!r.ok) throw new Error('no run')
    await w.saveWorkflow(w.graph({ firstName: 'Grace' }))
    expect(await getExecution(w.db, w.maker.id, w.ws, r.execution.id)).toMatchObject({ revision: 3, now: { revision: 4 }, outcome: 'succeeded' })
  })

  it('lists one Workflow’s runs for its overview, each with the draft revision that ran; another workspace’s Workflow has none here', async () => {
    const w = await world()
    await w.applyProperties([w.INITIALS, P('age', prop('age'))])
    const second = await createWorkflow(w.db, w.maker.id, w.ws, { name: 'Another' })
    if (!second.ok) throw new Error('not made')
    const first = await w.run(w.maker)
    await w.saveWorkflow(w.graph({ firstName: 'Grace' }))
    const later = await w.run(w.other)
    if (!first.ok || !later.ok) throw new Error('no run')
    const mine = (await listExecutions(w.db, w.other.id, w.ws, w.workflow))!.executions
    expect(mine.map((e) => [e.id, e.revision])).toEqual([[later.execution.id, 4], [first.execution.id, 3]])
    expect((await listExecutions(w.db, w.other.id, w.ws, second.workflow.id))!.executions).toEqual([])
    const elsewhere = await world()
    expect((await listExecutions(w.db, w.other.id, w.ws, elsewhere.workflow))!.executions).toEqual([])
    expect(await listExecutions(w.db, w.outsider.id, w.ws, w.workflow)).toBeNull()
  })

  it('is for members of the Workflow’s workspace only', async () => {
    const w = await world()
    const elsewhere = await world()
    expect(await w.run(w.outsider)).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.run(w.maker, elsewhere.workflow)).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.run(w.maker, 'not-an-id')).toEqual({ ok: false, reason: 'not_found' })
    const r = await w.run(w.maker)
    if (!r.ok) throw new Error('no run')
    expect(await getExecution(w.db, w.outsider.id, w.ws, r.execution.id)).toBeNull()
    expect(await getExecution(w.db, elsewhere.maker.id, elsewhere.ws, r.execution.id)).toBeNull()
    expect(await listExecutions(w.db, w.outsider.id, w.ws)).toBeNull()
  })
})

describe('What the database holds, whatever code writes', () => {
  it('never changes or deletes a run, and its times and identity are the database’s', async () => {
    // Whoever asks: orbit_app, and the database's owner (on its own database).
    for (const db of [app.sql, root.sql]) {
      const w = await world(db)
      const r = await w.run(w.maker)
      if (!r.ok) throw new Error('no run')
      await expect(db`UPDATE orbit.executions SET outcome = 'succeeded' WHERE id = ${r.execution.id}`).rejects.toThrow()
      await expect(db`DELETE FROM orbit.executions WHERE id = ${r.execution.id}`).rejects.toThrow()
      expect((await db`SELECT 1 FROM orbit.executions WHERE id = ${r.execution.id}`).length).toBe(1)
    }
    const w = await world()
    const r = await w.run(w.maker)
    if (!r.ok) throw new Error('no run')
    expect(new Date(r.execution.finishedAt).getTime()).toBeGreaterThanOrEqual(new Date(r.execution.startedAt).getTime())
  })

  it('gives orbit_app reading and recording only, and holds every run to its workspace and its evidence to its steps', async () => {
    const w = await world()
    const elsewhere = await world()
    const record = (change: Record<string, unknown> = {}) => {
      const v = { workspace: w.ws, workflow: w.workflow, composition: [{ id: 'x' }], steps: [{ stepId: 'x' }], outcome: 'failed', ...change }
      return app.sql`INSERT INTO orbit.executions (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps)
        VALUES (${v.workspace as string}, ${v.workflow as string}, 1, 'x', ${w.maker.id}, ${v.outcome as string}, ${app.sql.json(v.composition as never)}, ${app.sql.json(v.steps as never)})`
    }
    await expect(record({ workflow: elsewhere.workflow })).rejects.toThrow() // another workspace's Workflow
    await expect(record({ steps: [] })).rejects.toThrow() // evidence for every step
    await expect(record({ outcome: 'running' })).rejects.toThrow()
    await expect(app.sql`INSERT INTO orbit.executions (id, workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps)
      VALUES (${randomUUID()}, ${w.ws}, ${w.workflow}, 1, 'x', ${w.maker.id}, 'failed', '[{}]', '[{}]')`).rejects.toThrow() // never an identity
    await expect(record()).resolves.toBeDefined()
  })

  it('migration 020 is additive: on a database at 019 with data, it adds Executions and changes nothing else', async () => {
    const old = await startTestDatabase({ upTo: '019_mappings.sql' })
    try {
      const db = old.sql
      await standInForSaveHistory(db)
      const w = await world(db)
      await w.applyProperties([w.INITIALS, P('age', prop('age'))])
      const NEW = ['executions']
      const facts = async () => {
        const tables = (await db<{ t: string }[]>`SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND c.relname <> 'schema_migrations' AND NOT (c.relname = ANY(${NEW})) ORDER BY 1`).map((r) => r.t)
        const rows: Record<string, unknown> = {}
        for (const table of tables) rows[table] = (await db.unsafe(`SELECT to_jsonb(x)::text AS r FROM orbit.${table} x ORDER BY 1`)).map((r) => r.r)
        return {
          rows,
          constraints: await db`SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND NOT (c.relname = ANY(${NEW})) ORDER BY 1, 2`,
          acl: await db`SELECT c.relname, c.relacl::text AS acl FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND NOT (c.relname = ANY(${NEW})) ORDER BY 1`,
          triggers: await db`SELECT c.relname, t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND NOT t.tgisinternal AND NOT (c.relname = ANY(${NEW})) ORDER BY 1, 2`,
        }
      }
      const before = await facts()
      expect(await migrate(db, { upTo: '020_executions.sql' })).toEqual(['020_executions.sql'])
      expect(await migrate(db, { upTo: '020_executions.sql' })).toEqual([])
      expect(await facts()).toEqual(before)
    } finally {
      await old.close()
    }
  }, 60_000)
})
