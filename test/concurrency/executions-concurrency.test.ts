// Executions as truly concurrent PostgreSQL transactions (npm run test:concurrency; not part of npm
// test): the runner's standing is checked once, by the run's first statement, and held (FOR SHARE)
// until the run is recorded; every later read sees that one snapshot. A controlling session ("X")
// holds row locks to force each order, and pg_stat_activity proves who waits for whom.
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createDefinition } from '../../server/utils/definitions'
import { startExecution } from '../../server/utils/executions'
import { createWorkflow, saveWorkflowDraft } from '../../server/utils/workflows'
import { type Session, startPostgres } from './postgres'

let pg: Awaited<ReturnType<typeof startPostgres>>
let A: Session // running (as orbit_app)
let R: Session // removing someone (superuser)
let X: Session // controlling: holds row locks to force an order (superuser)
beforeAll(async () => {
  pg = await startPostgres()
  A = await pg.session('run')
  R = await pg.session('remove', { superuser: true })
  X = await pg.session('control', { superuser: true })
})
afterAll(() => pg?.stop())

let k = 0
/** A workspace (owner O, member M) and M's saved Workflow: Example data (not set up yet) → Console. */
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email) VALUES (${name + k}, ${`${name}${k}@example.com`}) RETURNING id`)[0]!
  const [O, M] = [await user('owner'), await user('member')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O.id}, ${O.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O.id}, ${w!.id}, 'admin'), (${M.id}, ${w!.id}, 'member')`
    return w!.id
  })
  const made = await createWorkflow(db, M.id, ws, { name: 'Badges' })
  if (!made.ok) throw new Error('not made')
  const id = made.workflow.id
  const defined = await createDefinition(db, O.id, ws, 'Note', [{ name: 'text', type: 'string' }])
  if (!defined.ok) throw new Error('not defined')
  const note = { id: defined.definition.id, version: 1 }
  const [start, consoleStep] = [randomUUID(), randomUUID()]
  const saved = await saveWorkflowDraft(db, M.id, ws, id, {
    basedOn: 1, name: 'Badges', description: '',
    graph: {
      steps: [
        { id: start, kind: 'input', position: { x: 0, y: 0 }, definition: note },
        { id: consoleStep, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 200, y: 0 } },
      ],
      connections: [{ source: start, target: consoleStep }],
    },
  })
  if (!saved.ok) throw new Error('not saved')
  const runs = async () => (await db<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.executions WHERE workspace_id = ${ws}`)[0]!.n
  const remove = (s: Session) => s.sql`DELETE FROM orbit.memberships WHERE user_id = ${M.id} AND workspace_id = ${ws}`
  const run = (s: Session) => startExecution(s.sql, M.id, ws, id, { definition: note, value: { text: 'hello' }, source: 'manual' })
  return { O, M, ws, id, runs, remove, run }
}

afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting

describe('a member removed while they run a Workflow', () => {
  it('running first: their standing is held, the removal waits until the run is recorded', async () => {
    const w = await world()
    // X holds the Workflow row: the run pauses at recording (its reference to the Workflow), after its first statement locked the runner's standing.
    await X.sql`BEGIN`
    await X.sql`SELECT 1 FROM orbit.workflows WHERE id = ${w.id} FOR UPDATE`

    const running = w.run(A)
    await pg.waitsFor(A, X)
    const removing = w.remove(R).execute()
    await pg.waitsFor(R, A) // the standing is held by the run
    await X.sql`ROLLBACK`

    const result = await running
    expect(result).toMatchObject({ ok: true, execution: { outcome: 'succeeded', startedBy: { you: true } } })
    await removing
    expect(await w.runs()).toBe(1)
  })

  it('removal first: the run waits for it, then starts again from a fresh snapshot, finds they no longer belong, and records nothing', async () => {
    const w = await world()
    await R.sql`BEGIN`
    await w.remove(R)

    const running = w.run(A)
    await pg.waitsFor(A, R)
    await R.sql`COMMIT`

    expect(await running).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.runs()).toBe(0)
  })
})
