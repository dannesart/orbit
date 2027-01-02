// Save history (migration 028, server/utils/workflowSaves.ts, shared/features/workflowSaves.ts): every save of
// a Workflow's design, and every Mapping version applied, kept as an immutable checkpoint holding one exact
// composition; what a save started before someone else's Apply does; and which checkpoint each run ran.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition } from '../server/utils/definitions'
import { getExecution, startExecution } from '../server/utils/executions'
import { applyMapping, saveMappingDraft } from '../server/utils/mappings'
import { createTestCase } from '../server/utils/testCases'
import { runTests } from '../server/utils/testRuns'
import { listWorkflowSaves } from '../server/utils/workflowSaves'
import { createWorkflow, getWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import type { WorkflowGraph } from '../shared/features/workflowGraph'
import { type Checkpoint, changeWords, changesBetween, parseSaveComment } from '../shared/features/workflowSaves'
import { startTestDatabase } from './db'

let app: Awaited<ReturnType<typeof startTestDatabase>> // as orbit_app, as the server runs
let root: Awaited<ReturnType<typeof startTestDatabase>> // as the superuser
beforeAll(async () => { [app, root] = await Promise.all([startTestDatabase({ asApp: true }), startTestDatabase()]) })
afterAll(async () => { await Promise.all([app.close(), root.close()]) })

const ADA = { firstName: 'Ada', lastName: 'Lovelace' }
let n = 0
async function world(db = app.sql) {
  const person = async (name: string) => {
    const email = `${name.toLowerCase()}${++n}@example.com`
    const account = await upsertAccount(db, `auth-${email}`, email)
    await setName(db, account.id, name)
    return { id: account.id }
  }
  const [olive, mia, outsider] = [await person('Olive'), await person('Mia'), await person('Outsider')]
  const ws = (await createWorkspace(db, olive.id, `Place ${n}`)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${mia.id}, ${ws}, 'admin')`
  const define = async (name: string, fields: unknown) => {
    const r = await createDefinition(db, olive.id, ws, name, fields)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return { id: r.definition.id, version: 1 }
  }
  const input = await define('Person', [{ name: 'firstName', type: 'string' }, { name: 'lastName', type: 'string' }])
  const output = await define('Badge', [{ name: 'label', type: 'string' }])
  const made = await createWorkflow(db, olive.id, ws, { name: 'Badges' })
  if (!made.ok) throw new Error('not made')
  const workflow = made.workflow.id
  const [start, transform, console_] = [made.workflow.draft.graph.steps[0]!.id, randomUUID(), randomUUID()]
  const graph = (sample?: Record<string, unknown>, x = 300): WorkflowGraph => ({
    steps: [
      { id: start, kind: 'input', position: { x: 0, y: 0 }, definition: input, ...(sample ? { sample } : {}) },
      { id: transform, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x, y: 0 } },
      { id: console_, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 600, y: 0 } },
    ],
    connections: [{ source: start, target: transform }, { source: transform, target: console_ }],
  } as WorkflowGraph)
  const revision = async () => (await db<{ revision: number }[]>`SELECT revision FROM orbit.workflow_drafts WHERE workflow_id = ${workflow}`)[0]!.revision
  const save = async (who: { id: string }, change: { basedOn?: number; name?: string; description?: string; graph?: WorkflowGraph; comment?: unknown } = {}) =>
    saveWorkflowDraft(db, who.id, ws, workflow, { basedOn: await revision(), name: 'Badges', description: '', graph: graph(), ...change })
  const apply = async (who: { id: string }, property: string) => {
    const [now] = await db<{ revision: number }[]>`SELECT revision FROM orbit.transform_configurations WHERE step_id = ${transform}`
    const saved = await saveMappingDraft(db, who.id, ws, workflow, transform, { basedOn: now?.revision ?? null, input, output, properties: [{ name: 'label', source: { kind: 'property', name: property } }], aside: [] })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    const applied = await applyMapping(db, who.id, ws, workflow, transform, { basedOn: saved.configuration.draft!.revision })
    if (!applied.ok) throw new Error(JSON.stringify(applied))
    return applied
  }
  const history = async (who = olive) => (await listWorkflowSaves(db, who.id, ws, workflow))!.saves
  const run = async () => {
    const r = await startExecution(db, mia.id, ws, workflow, { definition: input, value: ADA, source: 'manual' })
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.execution
  }
  const rows = () => db<{ id: string; draft_id: string; draft_revision: number; graph: WorkflowGraph; mappings: unknown[]; saved_by: string | null }[]>`
    SELECT id, draft_id, draft_revision, graph, mappings, saved_by FROM orbit.workflow_saves WHERE workflow_id = ${workflow} ORDER BY draft_revision`
  return { db, ws, olive, mia, outsider, input, output, workflow, start, transform, console: console_, graph, revision, save, apply, history, run, rows, draftId: made.workflow.draft.id }
}

describe('What Save history keeps', () => {
  it('starts with making the Workflow, then keeps each save: who, when, what changed, and what they said', async () => {
    const w = await world()
    expect(await w.save(w.olive, { graph: w.graph() })).toMatchObject({ ok: true, changed: true, appliedMeanwhile: [] })
    expect(await w.save(w.mia, { name: 'Visitor badges', comment: '  Named for reception  ' })).toMatchObject({ ok: true, changed: true })
    const saves = await w.history()
    expect(saves.map((s) => [s.activity, s.comment, s.savedBy])).toEqual([
      ['Renamed the Workflow', 'Named for reception', { you: false, name: 'Mia' }],
      ['Added 2 steps, changed what the Input expects', null, { you: true, name: 'Olive' }],
      ['Created the Workflow', null, { you: true, name: 'Olive' }],
    ])
    // Nothing in it is a number people could take for a version.
    expect(Object.keys(saves[0]!).sort()).toEqual(['activity', 'comment', 'id', 'savedAt', 'savedBy'])
    expect((await w.rows()).every((r) => r.draft_id === w.draftId)).toBe(true)
  })

  it('keeps nothing for a save that changes nothing, and nothing for one that changes only the sample', async () => {
    const w = await world()
    await w.save(w.olive)
    const before = await w.history()
    expect(await w.save(w.olive)).toMatchObject({ ok: true, changed: false })
    const at = await w.revision()
    const sampled = await w.save(w.olive, { graph: w.graph({ firstName: 'Secret sample' }) })
    expect(sampled).toMatchObject({ ok: true, changed: true, workflow: { draft: { revision: at + 1 } } })
    expect((await getWorkflow(w.db, w.olive.id, w.ws, w.workflow))!.draft.graph.steps[0]).toMatchObject({ sample: { firstName: 'Secret sample' } })
    expect(await w.history()).toEqual(before)
    // Sent in another order, with only the sample changed: still nothing to keep.
    const g = w.graph({ firstName: 'Another secret' })
    expect(await w.save(w.olive, { graph: { ...g, steps: [...g.steps].reverse() } })).toMatchObject({ ok: true, changed: true })
    expect(await w.history()).toEqual(before)
  })

  it('never keeps a sample’s Values, whatever else a save changes', async () => {
    const w = await world()
    await w.save(w.olive, { graph: w.graph({ firstName: 'Secret sample' }), name: 'Renamed' })
    const rows = await w.rows()
    expect(JSON.stringify(rows)).not.toContain('Secret sample')
    expect(rows.at(-1)!.graph).toEqual(w.graph())
  })

  it('applying another Mapping version is a save: exactly which version, by whoever applied it. A Mapping’s draft isn’t', async () => {
    const w = await world()
    await w.save(w.olive)
    const before = await w.revision()
    const unfinished = await saveMappingDraft(w.db, w.mia.id, w.ws, w.workflow, w.transform, { basedOn: null, input: w.input, output: w.output, properties: [], aside: [] })
    expect(unfinished).toMatchObject({ ok: true, changed: true })
    expect([await w.revision(), (await w.history()).length]).toEqual([before, 2])
    await w.apply(w.mia, 'firstName')
    await w.apply(w.olive, 'lastName')
    expect((await w.history()).slice(0, 2).map((s) => [s.activity, s.savedBy!.name])).toEqual([['Applied Mapping v2 to Transform', 'Olive'], ['Applied Mapping v1 to Transform', 'Mia']])
    expect((await w.rows()).slice(-2).map((r) => r.mappings)).toEqual([1, 2].map((version) => [{ stepId: w.transform, mappingId: expect.any(String), version }]))
    // Applying what's applied already changes nothing, and keeps nothing.
    const now = await w.revision()
    expect((await w.apply(w.mia, 'lastName')).changed).toBe(false)
    expect([await w.revision(), (await w.history()).length]).toEqual([now, 4])
  })

  it('takes a short comment, only with a save that history keeps', async () => {
    const w = await world()
    await w.save(w.olive)
    const before = await w.revision()
    for (const change of [{ comment: 'Nothing changed' }, { comment: 'Only the sample', graph: w.graph({ firstName: 'x' }) }, { comment: 'x'.repeat(281), name: 'Long' }, { comment: 7, name: 'Odd' }]) {
      expect(await w.save(w.olive, change)).toMatchObject({ ok: false, reason: 'invalid_workflow' })
    }
    expect(await w.revision()).toBe(before)
    expect(await w.save(w.olive, { comment: '   ', name: 'Blank is none' })).toMatchObject({ ok: true })
    expect((await w.history())[0]!.comment).toBeNull()
    expect(parseSaveComment('x'.repeat(280))).toEqual({ comment: 'x'.repeat(280) })
  })

  it('is for members only, and says when there are earlier saves than it shows', async () => {
    const w = await world()
    expect(await listWorkflowSaves(w.db, w.outsider.id, w.ws, w.workflow)).toBeNull()
    expect(await listWorkflowSaves(w.db, w.olive.id, w.ws, randomUUID())).toBeNull()
    for (let i = 0; i < 50; i++) await w.save(w.olive, { name: `Name ${i}` })
    const long = (await listWorkflowSaves(w.db, w.mia.id, w.ws, w.workflow))!
    expect([long.saves.length, long.more]).toEqual([50, true])
    expect(long.saves.at(-1)!.activity).toBe('Renamed the Workflow, added 2 steps, changed what the Input expects')
  })
})

describe('Saving a design started before someone applied a Mapping', () => {
  it('is saved, keeps the Mapping they applied, and says so', async () => {
    const w = await world()
    await w.save(w.olive)
    const opened = await w.revision()
    await w.apply(w.mia, 'firstName')
    await w.apply(w.mia, 'lastName')
    const saved = await w.save(w.olive, { basedOn: opened, name: 'Visitor badges' })
    expect(saved).toMatchObject({ ok: true, changed: true, appliedMeanwhile: [{ stepId: w.transform, version: 2, by: { you: false, name: 'Mia' } }] })
    expect((await w.rows()).at(-1)!.mappings).toMatchObject([{ version: 2 }])
    expect((await w.history())[0]!.activity).toBe('Renamed the Workflow')
  })

  it('never silently discards it: removing or replacing that step is refused, and nothing is saved', async () => {
    const w = await world()
    await w.save(w.olive)
    const opened = await w.revision()
    await w.apply(w.mia, 'firstName')
    const g = w.graph()
    const without = { steps: g.steps.filter((s) => s.id !== w.transform), connections: [] }
    const replaced = { ...g, steps: g.steps.map((s) => (s.id === w.transform ? { ...s, feature: { id: 'orbit.console', version: 1 } } : s)) } as WorkflowGraph
    const before = await w.rows()
    for (const graph of [without, replaced]) {
      expect(await w.save(w.olive, { basedOn: opened, graph })).toEqual({
        ok: false, reason: 'stale', latest: opened + 1,
        problems: ['Mia applied a Mapping to a step you removed or replaced. Nothing of yours was saved, and your changes are still here.'],
      })
    }
    expect(await w.rows()).toEqual(before)
    // Having seen it (from the latest), removing the step is theirs to decide.
    expect(await w.save(w.olive, { graph: without })).toMatchObject({ ok: true })
  })

  it('one’s own Apply, in Mapping Studio, never stands in the way, and isn’t news', async () => {
    const w = await world()
    await w.save(w.olive)
    const opened = await w.revision()
    await w.apply(w.olive, 'firstName')
    const g = w.graph()
    expect(await w.save(w.olive, { basedOn: opened, graph: { steps: g.steps.filter((s) => s.id !== w.transform), connections: [] } })).toMatchObject({ ok: true, appliedMeanwhile: [] })
  })

  it('a design saved meanwhile is still refused, a changed sample included', async () => {
    const w = await world()
    await w.save(w.olive)
    const opened = await w.revision()
    await w.save(w.mia, { graph: w.graph({ firstName: 'Theirs' }) })
    await w.apply(w.mia, 'firstName')
    expect(await w.save(w.olive, { basedOn: opened, name: 'Mine' })).toMatchObject({ ok: false, reason: 'stale' })
  })
})

describe('Which save a run ran', () => {
  it('is recorded with the run: the exact save, through Applies, sample changes and later saves', async () => {
    const w = await world()
    await w.save(w.olive)
    await w.apply(w.mia, 'firstName')
    const first = await w.run()
    // A sample change advances the internal counter and keeps nothing: the run is of the same save.
    await w.save(w.olive, { graph: w.graph({ firstName: 'Sample' }) })
    await w.save(w.olive, { graph: w.graph({ firstName: 'Another' }) })
    const sampled = await w.run()
    await w.apply(w.olive, 'lastName')
    const second = await w.run()
    const [now, before] = await w.history()
    expect([first.save!.id, sampled.save!.id, second.save!.id]).toEqual([before!.id, before!.id, now!.id])
    expect(sampled.revision).toBe(first.revision + 2)
    expect(first.save!.savedAt).toBe(before!.savedAt)
    // What ran and what the save holds are the same Mapping version, and a run knows it has been saved since.
    const rows = await w.rows()
    for (const e of [first, sampled, second]) {
      const mapping = e.run.find((s) => s.id === w.transform)!.mapping!
      expect(rows.find((r) => r.id === e.save!.id)!.mappings).toEqual([{ stepId: w.transform, mappingId: mapping.mappingId, version: mapping.version }])
    }
    const read = (id: string) => getExecution(w.db, w.olive.id, w.ws, id)
    expect((await read(first.id))!.now!.saveId).toBe(now!.id)
    expect((await read(second.id))!.now!.saveId).toBe((await read(second.id))!.save!.id)
  })

  it('a Test run and the Executions it makes name the same save', async () => {
    const w = await world()
    await w.save(w.olive)
    await w.apply(w.mia, 'firstName')
    expect((await createTestCase(w.db, w.olive.id, w.ws, w.workflow, { name: 'Ada', input: { definition: w.input, value: ADA }, expectation: { kind: 'succeeds' } })).ok).toBe(true)
    await w.save(w.olive, { graph: w.graph({ firstName: 'Sample' }) })
    const ran = await runTests(w.db, w.mia.id, w.ws, w.workflow)
    if (!ran.ok) throw new Error(JSON.stringify(ran))
    const latest = (await w.history())[0]!
    expect(ran.run.save).toEqual({ id: latest.id, savedAt: latest.savedAt })
    expect((await getExecution(w.db, w.olive.id, w.ws, ran.run.results[0]!.executionId!))!.save!.id).toBe(latest.id)
  })

  it('can’t be said by code, and a composition the save doesn’t hold is refused', async () => {
    const w = await world()
    await w.save(w.olive)
    await w.apply(w.mia, 'firstName')
    const ran = await w.run()
    const [c] = await w.db<{ composition: { id: string; mapping?: { version: number } }[]; steps: unknown }[]>`SELECT composition, steps FROM orbit.executions WHERE id = ${ran.id}`
    const insert = (composition: unknown, save: string | null = null) => w.db`
      INSERT INTO orbit.executions ${w.db({ workspace_id: w.ws, workflow_id: w.workflow, workflow_revision: ran.revision, workflow_name: 'Badges', started_by: w.mia.id, outcome: 'succeeded', composition: w.db.json(composition as never), steps: w.db.json(c!.steps as never), ...(save ? { save_id: save } : {}) } as never)}`
    await expect(insert(c!.composition, ran.save!.id)).rejects.toMatchObject({ code: '42501' })
    const other = c!.composition.map((s) => (s.mapping ? { ...s, mapping: { ...s.mapping, version: 2 } } : s))
    await expect(insert(other)).rejects.toThrow(/isn't what save .* holds/)
  })

  it('refuses a run, or a Test run, that leaves out a Mapping its save applies to a connected step', async () => {
    const w = await world()
    await w.save(w.olive)
    await w.apply(w.mia, 'firstName')
    const ran = await w.run()
    type Step = { id: string; kind: string; source?: string; mapping?: unknown }
    const [c] = await w.db<{ composition: Step[]; steps: unknown[] }[]>`SELECT composition, steps FROM orbit.executions WHERE id = ${ran.id}`
    const run = (composition: Step[]) => w.db`
      INSERT INTO orbit.executions ${w.db({ workspace_id: w.ws, workflow_id: w.workflow, workflow_revision: ran.revision, workflow_name: 'Badges', started_by: w.mia.id, outcome: 'succeeded', composition: w.db.json(composition as never), steps: w.db.json(c!.steps.slice(0, composition.length) as never) } as never)}`
    const testRun = (composition: Step[]) => w.db`
      INSERT INTO orbit.test_runs ${w.db({ workspace_id: w.ws, workflow_id: w.workflow, scope: 'suite', workflow_revision: ran.revision, workflow_name: 'Badges', composition: w.db.json(composition.map((s) => (s.kind === 'input' ? { ...s, source: 'test_case' } : s)) as never), intended: 1, started_by: w.mia.id } as never)}`
    const isTransform = (s: Step) => s.id === w.transform
    for (const [how, without] of [
      ['said to have none', c!.composition.map((s) => (isTransform(s) ? { ...s, mapping: null } : s))],
      ['not said', c!.composition.map((s) => { const { mapping, ...rest } = s; return isTransform(s) ? rest : s })],
      ['its whole step left out', c!.composition.filter((s) => !isTransform(s))],
    ] as const) {
      await expect(run(without), how).rejects.toThrow(/leaves out a Mapping that save .* applies/)
      await expect(testRun(without), how).rejects.toThrow(/leaves out a Mapping that save .* applies/)
    }
    await run(c!.composition) // whole: recorded
  })

  it('asks for no Mapping of a step that isn’t connected, nor one a connected step doesn’t have yet', async () => {
    const w = await world()
    await w.save(w.olive)
    const unfinished = await w.run() // its Transform has no Mapping: that run stops there, and is recorded
    expect(unfinished).toMatchObject({ outcome: 'failed', save: { id: (await w.history())[0]!.id } })
    await w.apply(w.mia, 'firstName')
    const whole = w.graph()
    const aside = await w.save(w.olive, { graph: { ...whole, connections: [{ source: w.start, target: w.console }] } })
    expect(aside).toMatchObject({ ok: true })
    expect((await w.rows()).at(-1)!.mappings).toHaveLength(1) // still the save's
    const ran = await w.run()
    expect(ran.save!.id).toBe((await w.history())[0]!.id)
  })
})

describe('What the database holds, whatever code writes', () => {
  it('refuses a change that isn’t kept, at commit: a design, or an applied Mapping', async () => {
    const w = await world()
    await w.save(w.olive)
    await w.apply(w.olive, 'firstName')
    await w.apply(w.olive, 'lastName')
    const before = [await w.rows(), await w.revision()]
    await expect(w.db`UPDATE orbit.workflow_drafts SET revision = revision + 1, name = 'Unkept' WHERE workflow_id = ${w.workflow}`).rejects.toThrow(/without being kept/)
    // As a release from before Save history applies one: it points the step elsewhere, and says nothing more.
    await expect(w.db`UPDATE orbit.transform_configurations SET applied_version = 1 WHERE step_id = ${w.transform}`).rejects.toThrow(/without being kept/)
    expect([await w.rows(), await w.revision()]).toEqual(before)
    // A sample alone needs no checkpoint.
    await w.db`UPDATE orbit.workflow_drafts SET revision = revision + 1, graph = ${w.db.json(w.graph({ firstName: 'x' }) as never)} WHERE workflow_id = ${w.workflow}`
  })

  it('writes a checkpoint itself, from the Draft: code can’t say what it holds, whose it is or when, or keep the same twice', async () => {
    const w = await world()
    for (const column of ['saved_by', 'graph', 'mappings', 'saved_at', 'draft_revision', 'id', 'name']) {
      await expect(w.db.unsafe(`INSERT INTO orbit.workflow_saves (draft_id, ${column}) SELECT draft_id, ${column} FROM orbit.workflow_saves LIMIT 1`)).rejects.toMatchObject({ code: '42501' })
    }
    await expect(w.db`INSERT INTO orbit.workflow_saves (draft_id) VALUES (${w.draftId})`).rejects.toThrow(/nothing new to keep/)
    await expect(w.db`INSERT INTO orbit.workflow_saves (draft_id) VALUES (gen_random_uuid())`).rejects.toThrow(/There is no Draft/)
    await expect(w.db`UPDATE orbit.workflow_saves SET comment = 'Later' WHERE draft_id = ${w.draftId}`).rejects.toMatchObject({ code: '42501' })
    await expect(w.db`DELETE FROM orbit.workflow_saves WHERE draft_id = ${w.draftId}`).rejects.toMatchObject({ code: '42501' })
  })

  it('keeps checkpoints and identities for good, whoever asks', async () => {
    const w = await world(root.sql)
    await expect(root.sql`UPDATE orbit.workflow_saves SET comment = 'Later' WHERE draft_id = ${w.draftId}`).rejects.toMatchObject({ code: '55000' })
    await expect(root.sql`DELETE FROM orbit.workflow_saves WHERE draft_id = ${w.draftId}`).rejects.toMatchObject({ code: '55000' })
    await expect(root.sql`UPDATE orbit.workflow_drafts SET id = gen_random_uuid(), revision = revision + 1, name = 'x' WHERE id = ${w.draftId}`).rejects.toThrow(/belongs to it for good/)
  })
})

describe('What changed, in words', () => {
  const [a, b] = ['a', 'b']
  const input = (version?: number) => ({ id: 'i', kind: 'input', position: { x: 0, y: 0 }, ...(version ? { definition: { id: 'd', version } } : {}) })
  const feature = (id: string, feature = 'orbit.transform', x = 0) => ({ id, kind: 'feature', feature: { id: feature, version: 1 }, position: { x, y: 0 } })
  const point = (steps: unknown[], more: Partial<Checkpoint> & { connections?: unknown[] } = {}): Checkpoint =>
    ({ name: 'N', description: '', mappings: [], ...more, graph: { steps, connections: more.connections ?? [] } as unknown as WorkflowGraph })
  it('says each in a few words, and moving only when that’s all', () => {
    const says = (x: Checkpoint, y: Checkpoint) => changeWords(changesBetween(x, y))
    expect(says(point([feature(a)]), point([feature(a, 'orbit.transform', 9)]))).toBe('Moved steps')
    expect(says(point([feature(a)]), point([feature(a, 'orbit.transform', 9), feature(b)], { connections: [{ source: a, target: b }] }))).toBe('Added a step')
    expect(says(point([feature(a), feature(b)]), point([feature(a), feature(b)], { connections: [{ source: a, target: b }] }))).toBe('Changed how steps connect')
    expect(says(point([feature(a), feature(b)]), point([feature(a, 'orbit.console')], { description: 'D' }))).toBe('Changed the description, removed a step, changed the Feature of a step')
    expect(says(point([input(1)]), point([input(2)]))).toBe('Changed what the Input expects')
  })
})
