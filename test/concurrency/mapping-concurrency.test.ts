// A Transform step's Mapping under real concurrency (PostgreSQL 17, separate sessions as orbit_app; npm
// run test:concurrency). Saves and Applies of one step take turns on its configuration; an Apply holds
// the Workflow's draft, so the step can't be removed while it applies. A controlling session ("X")
// holds locks to force each order, and pg_stat_activity proves who waits for whom.
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { applyMapping, saveMappingDraft } from '../../server/utils/mappings'
import { createDefinition } from '../../server/utils/definitions'
import { createWorkflow, saveWorkflowDraft } from '../../server/utils/workflows'
import { type Session, startPostgres } from './postgres'

let pg: Awaited<ReturnType<typeof startPostgres>>
let A: Session
let B: Session
let X: Session
beforeAll(async () => {
  pg = await startPostgres()
  ;[A, B] = await Promise.all([pg.session('one'), pg.session('two')])
  X = await pg.session('control', { superuser: true })
}, 180_000)
afterAll(() => pg?.stop())
afterEach(async () => expect(await pg.waiting()).toBe(0))

let k = 0
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email, display_name) VALUES (${name + k}, ${`${name}${k}@example.com`}, ${name}) RETURNING id`)[0]!
  const [O, S] = [await user('owner'), await user('steward')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O.id}, ${O.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O.id}, ${w!.id}, 'admin'), (${S.id}, ${w!.id}, 'admin')`
    return w!.id
  })
  const define = async (name: string, fields: unknown) => {
    const r = await createDefinition(db, O.id, ws, name, fields)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return { id: r.definition.id, version: 1 }
  }
  const input = await define('Person', [{ name: 'name', type: 'string' }])
  const output = await define('Badge', [{ name: 'label', type: 'string' }])
  const made = await createWorkflow(db, O.id, ws, { name: 'Badges' })
  if (!made.ok) throw new Error('not made')
  const workflow = made.workflow.id
  const step = randomUUID()
  const graph = { steps: [{ id: step, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 0, y: 0 } }], connections: [] }
  if (!(await saveWorkflowDraft(db, O.id, ws, workflow, { basedOn: 1, name: 'Badges', description: '', graph })).ok) throw new Error('not saved')
  const properties = (label: string) => [{ name: 'label', source: { kind: 'call', fn: 'uppercase', args: [{ kind: 'literal', value: label }] } }]
  const save = (s: Session, who: { id: string }, basedOn: number | null, label = 'x') =>
    saveMappingDraft(s.sql, who.id, ws, workflow, step, { basedOn, input, output, properties: properties(label), aside: [] })
  const apply = (s: Session, who: { id: string }, basedOn: number) => applyMapping(s.sql, who.id, ws, workflow, step, { basedOn })
  const versions = async () => (await db<{ version: number }[]>`
    SELECT v.version FROM orbit.mapping_versions v JOIN orbit.mappings m ON m.id = v.mapping_id JOIN orbit.transform_configurations c ON c.id = m.configuration_id
    WHERE c.step_id = ${step} ORDER BY v.version`).map((r) => r.version)
  return { O, S, ws, workflow, step, save, apply, versions }
}

describe('two Applies of one draft at once', () => {
  it('one applies version 1; the other waits its turn, finds it applied, and changes nothing', async () => {
    const w = await world()
    expect(await w.save(A, w.O, null)).toMatchObject({ ok: true })
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.transform_configurations WHERE step_id = ${w.step} FOR UPDATE`
    const first = w.apply(A, w.O, 1)
    await pg.waitsFor(A, X)
    const second = w.apply(B, w.S, 1)
    await pg.waitsFor(B, A)
    await X.sql`ROLLBACK`
    const results = await Promise.all([first, second])
    expect(results.map((r) => r.ok && r.changed).sort()).toEqual([false, true])
    expect(await w.versions()).toEqual([1])
  })
})

describe('first saves and saves from one revision at once', () => {
  it('many first saves: exactly one makes revision 1; every other is stale', async () => {
    const w = await world()
    const sessions = [A, B, await pg.session('three'), await pg.session('four')]
    const results = await Promise.all(sessions.map((s, i) => w.save(s, i % 2 ? w.O : w.S, null, `v${i}`)))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok).every((r) => !r.ok && r.reason === 'stale')).toBe(true)
  })

  it('two saves from the same revision: one makes the next, the other waits its turn and is stale', async () => {
    const w = await world()
    await w.save(A, w.O, null)
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.transform_configurations WHERE step_id = ${w.step} FOR UPDATE`
    const first = w.save(A, w.O, 1, 'from O')
    await pg.waitsFor(A, X)
    const second = w.save(B, w.S, 1, 'from S')
    await pg.waitsFor(B, A)
    await X.sql`ROLLBACK`
    const results = await Promise.all([first, second])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.find((r) => !r.ok)).toMatchObject({ reason: 'stale', latest: 2 })
  })
})

describe('applying while the step is removed from its Workflow', () => {
  it('the removal first: the Apply waits for it, then finds no step, and makes nothing', async () => {
    const w = await world()
    await w.save(A, w.O, null)
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.workflow_drafts WHERE workflow_id = ${w.workflow} FOR UPDATE`
    const removal = saveWorkflowDraft(B.sql, w.O.id, w.ws, w.workflow, { basedOn: 2, name: 'Badges', description: '', graph: { steps: [], connections: [] } })
    await pg.waitsFor(B, X)
    const apply = w.apply(A, w.O, 1)
    await pg.waitsFor(A, B)
    await X.sql`ROLLBACK`
    expect(await removal).toMatchObject({ ok: true })
    expect(await apply).toEqual({ ok: false, reason: 'step_not_found' })
    expect(await w.versions()).toEqual([])
  })
})

describe('applying and saving the Workflow’s design at once (Save history, migration 028)', () => {
  const graphOf = (step: string, x = 0) => ({ steps: [{ id: step, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x, y: 0 } }], connections: [] })
  const kept = async (workflow: string) => (await pg.admin<{ revision: number; x: number; version: number | null; by: string }[]>`
    SELECT draft_revision AS revision, (graph #>> '{steps,0,position,x}')::int AS x, (mappings #>> '{0,version}')::int AS version, saved_by AS by
    FROM orbit.workflow_saves WHERE workflow_id = ${workflow} ORDER BY draft_revision`).map((r) => ({ ...r }))

  it('the Apply first: the save waits, then keeps both, in two saves, and is told what was applied', async () => {
    const w = await world()
    await w.save(A, w.S, null)
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.workflow_drafts WHERE workflow_id = ${w.workflow} FOR UPDATE`
    const apply = w.apply(A, w.S, 1)
    await pg.waitsFor(A, X)
    const design = saveWorkflowDraft(B.sql, w.O.id, w.ws, w.workflow, { basedOn: 2, name: 'Badges', description: '', graph: graphOf(w.step, 40) })
    await pg.waitsFor(B, A)
    await X.sql`ROLLBACK`
    expect(await apply).toMatchObject({ ok: true, changed: true })
    expect(await design).toMatchObject({ ok: true, changed: true, appliedMeanwhile: [{ stepId: w.step, version: 1, by: { you: false, name: 'steward' } }] })
    expect((await kept(w.workflow)).slice(1)).toEqual([
      { revision: 2, x: 0, version: null, by: w.O.id }, { revision: 3, x: 0, version: 1, by: w.S.id }, { revision: 4, x: 40, version: 1, by: w.O.id },
    ])
  })

  it('the save first: the Apply waits, then applies to the design as saved', async () => {
    const w = await world()
    await w.save(A, w.S, null)
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.workflow_drafts WHERE workflow_id = ${w.workflow} FOR UPDATE`
    const design = saveWorkflowDraft(B.sql, w.O.id, w.ws, w.workflow, { basedOn: 2, name: 'Badges', description: '', graph: graphOf(w.step, 40) })
    await pg.waitsFor(B, X)
    const apply = w.apply(A, w.S, 1)
    await pg.waitsFor(A, B)
    await X.sql`ROLLBACK`
    expect(await design).toMatchObject({ ok: true, appliedMeanwhile: [] })
    expect(await apply).toMatchObject({ ok: true, changed: true })
    expect((await kept(w.workflow)).slice(2)).toEqual([{ revision: 3, x: 40, version: null, by: w.O.id }, { revision: 4, x: 40, version: 1, by: w.S.id }])
  })

  it('the Apply first, and the save removes its step: refused, and the applied Mapping stays', async () => {
    const w = await world()
    await w.save(A, w.S, null)
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.workflow_drafts WHERE workflow_id = ${w.workflow} FOR UPDATE`
    const apply = w.apply(A, w.S, 1)
    await pg.waitsFor(A, X)
    const removal = saveWorkflowDraft(B.sql, w.O.id, w.ws, w.workflow, { basedOn: 2, name: 'Badges', description: '', graph: { steps: [], connections: [] } })
    await pg.waitsFor(B, A)
    await X.sql`ROLLBACK`
    expect(await apply).toMatchObject({ ok: true })
    expect(await removal).toMatchObject({ ok: false, reason: 'stale' })
    expect((await kept(w.workflow)).at(-1)).toMatchObject({ version: 1 })
  })

  it('saves of designs and Mapping drafts, and Applies, all at once: no deadlock, and nothing that changed goes unkept', async () => {
    const w = await world()
    await w.save(A, w.S, null)
    const [C, D] = [await pg.session('five'), await pg.session('six')]
    const mix = async (round: number) => Promise.all([
      saveWorkflowDraft(A.sql, w.O.id, w.ws, w.workflow, { basedOn: 2, name: 'Badges', description: '', graph: graphOf(w.step, round + 1) }),
      w.apply(B, w.S, 1), w.save(C, w.O, 1, `r${round}`), w.apply(D, w.O, 1),
    ])
    for (let i = 0; i < 5; i++) await mix(i) // (any of them may be told it's stale: none may fail)
    const [d] = await pg.admin<{ revision: number }[]>`SELECT revision FROM orbit.workflow_drafts WHERE workflow_id = ${w.workflow}`
    const all = await kept(w.workflow)
    expect(all.map((s) => s.revision)).toEqual(Array.from({ length: d!.revision }, (_, i) => i + 1))
  })
})
