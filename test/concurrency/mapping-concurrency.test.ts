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
