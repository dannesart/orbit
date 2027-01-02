// Workflows (migration 012, server/utils/workflows.ts, shared/features/workflows.ts): a permanent
// identity and one draft, made together; the draft saved by revision. What a draft may hold, who may
// make and change one, workspace isolation, revisions (stale and unchanged saves included), and what
// the database itself holds whatever code writes: identities and times its own, the draft made with
// its Workflow and never removed, revisions in sequence and never for nothing.
import type postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import { mayCreateWorkflows, mayEditWorkflowDraft } from '../server/utils/authority'
import { createDefinition, createDefinitionVersion } from '../server/utils/definitions'
import { createWorkflow, getWorkflow, listWorkflows, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import { emptyGraph, parseDraftContent, parseWorkflowGraph, sameDraft } from '../shared/features/workflows'
import { startTestDatabase } from './db'

let app: Awaited<ReturnType<typeof startTestDatabase>> // as orbit_app, as the server runs
let root: Awaited<ReturnType<typeof startTestDatabase>> // as the superuser
beforeAll(async () => { [app, root] = await Promise.all([startTestDatabase({ asApp: true }), startTestDatabase()]) })
afterAll(async () => { await Promise.all([app.close(), root.close()]) })
const sql = () => app.sql

let n = 0
async function person(name: string, db = sql()) {
  const email = `${name.toLowerCase()}${++n}@example.com`
  const account = await upsertAccount(db, `auth-${email}`, email)
  await setName(db, account.id, name)
  return { id: account.id }
}
async function world(db = sql()) {
  const [owner, steward, member, other, outsider] = [
    await person('Owner', db), await person('Steward', db), await person('Member', db), await person('Other', db), await person('Outsider', db),
  ]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${member.id}, ${ws}, 'member'), (${other.id}, ${ws}, 'member')`
  const make = async (who: { id: string }, name = 'Welcome a new employee', description?: string) => {
    const r = await createWorkflow(db, who.id, ws, { name, description })
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.workflow
  }
  const save = (who: { id: string }, id: string, change: Partial<{ basedOn: unknown; name: unknown; description: unknown; graph: unknown }> = {}, workspace = ws) =>
    saveWorkflowDraft(db, who.id, workspace, id, { basedOn: 1, name: 'Welcome a new employee', description: '', graph: emptyGraph(), ...change })
  return { ws, owner, steward, member, other, outsider, make, save }
}
const count = async (ws: string, db = sql()) => ({
  workflows: (await db<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.workflows WHERE workspace_id = ${ws}`)[0]!.n,
  drafts: (await db<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.workflow_drafts WHERE workspace_id = ${ws}`)[0]!.n,
})
const [S1, S2, S3] = ['0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a02', '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a03']
const draftRow = async (id: string, db = sql()) =>
  (await db`SELECT revision, name, description, graph, updated_by, updated_at FROM orbit.workflow_drafts WHERE workflow_id = ${id}`)[0]

describe('What a draft may hold', () => {
  it('an empty graph is still a graph: steps and connections, both lists, and nothing else', () => {
    expect(parseWorkflowGraph({ steps: [], connections: [] })).toEqual({ graph: { steps: [], connections: [] } })
    expect(parseWorkflowGraph({ connections: [], steps: [] })).toEqual({ graph: { steps: [], connections: [] } })
    for (const graph of [null, [], 'empty', {}, { steps: [] }, { steps: [], connections: [], layout: {} }, { steps: {}, connections: [] }]) {
      expect(parseWorkflowGraph(graph)).toEqual({ problems: ['Send its graph as its steps and connections.'] })
    }
    expect(parseWorkflowGraph({ steps: [{ id: 'a' }], connections: [] })).toEqual({ problems: ['Step 1 isn’t a kind of step Orbit has: an Input, or a Feature.'] })
    expect(parseWorkflowGraph({ steps: [], connections: [{ from: 'a', to: 'b' }] })).toEqual({ problems: ['Connection 1 must name the step it’s from and the step it’s to.'] })
  })

  it('a name, trimmed, 1 to 64 characters; a description of at most 280; all three parts, always', () => {
    expect(parseDraftContent({ name: '  Onboarding ', description: ' Two\nlines. ', graph: emptyGraph() }))
      .toEqual({ ok: true, value: { name: 'Onboarding', description: 'Two\nlines.', graph: emptyGraph() } })
    expect(parseDraftContent({ name: ' ', description: '', graph: emptyGraph() })).toEqual({ ok: false, problems: ['Give it a name, such as Welcome a new employee.'] })
    expect(parseDraftContent({ name: 'x'.repeat(65), description: 'y'.repeat(281), graph: null })).toEqual({
      ok: false, problems: ['Keep its name under 64 characters.', 'Keep its description under 280 characters.', 'Send its graph as its steps and connections.'],
    })
    expect(parseDraftContent({ name: 'Bell\u0007', description: 'Tab\there', graph: emptyGraph() }).ok).toBe(false)
    expect(parseDraftContent({ name: 'A', description: undefined, graph: emptyGraph() })).toEqual({ ok: false, problems: ['Send its name, description and graph together.'] })
  })

  it('is the same draft whatever the order of a graph’s keys or the spaces around its words', () => {
    const a = { name: 'A', description: 'B', graph: emptyGraph() }
    expect(sameDraft(a, { name: ' A ', description: 'B ', graph: { connections: [], steps: [] } as never })).toBe(true)
    expect(sameDraft(a, { ...a, name: 'C' })).toBe(false)
    expect(sameDraft(a, { ...a, description: '' })).toBe(false)
  })
})

describe('Making a Workflow', () => {
  it('makes its identity and its draft together: revision 1, the name and description given, and an Input that doesn’t say what it starts with yet', async () => {
    const w = await world()
    const made = await w.make(w.member, '  Welcome a new employee ', ' From offer to first day. ')
    expect(made).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      createdAt: expect.any(String),
      createdBy: { you: true, name: 'Member' },
      draft: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), revision: 1, name: 'Welcome a new employee', description: 'From offer to first day.', graph: { steps: [{ id: expect.stringMatching(/^[0-9a-f-]{36}$/), kind: 'input', position: { x: 0, y: 0 } }], connections: [] }, updatedAt: expect.any(String) },
      mayEdit: true,
    })
    expect(await count(w.ws)).toEqual({ workflows: 1, drafts: 1 })
    const [identity] = await sql()`SELECT workspace_id, created_by FROM orbit.workflows WHERE id = ${made.id}`
    expect(identity).toEqual({ workspace_id: w.ws, created_by: w.member.id })
    expect(await draftRow(made.id)).toMatchObject({ revision: 1, updated_by: w.member.id })
  })

  it('needs only a name: no description is none, and nothing else is chosen first (its Input asks later)', async () => {
    const w = await world()
    const made = await w.make(w.owner, 'Empty')
    expect(made.draft).toMatchObject({ name: 'Empty', description: '', graph: { steps: [{ kind: 'input' }], connections: [] } })
    expect(made.draft.graph.steps[0]).not.toHaveProperty('definition')
    const other = await w.make(w.owner, 'Other')
    expect(other.draft.graph.steps[0]!.id).not.toBe(made.draft.graph.steps[0]!.id) // each its own identity
  })

  it('may share its name with another: names are never identity', async () => {
    const w = await world()
    const [a, b] = [await w.make(w.owner, 'Same'), await w.make(w.steward, 'Same')]
    expect(a.id).not.toBe(b.id)
    expect((await listWorkflows(sql(), w.member.id, w.ws))!.workflows.map((x) => x.name)).toEqual(['Same', 'Same'])
  })

  it('refuses a name or description Orbit can’t keep, and makes nothing', async () => {
    const w = await world()
    expect(await createWorkflow(sql(), w.owner.id, w.ws, { name: '' })).toEqual({ ok: false, reason: 'invalid_workflow', problems: ['Give it a name, such as Welcome a new employee.'] })
    expect(await createWorkflow(sql(), w.owner.id, w.ws, { name: 'A', description: 'x'.repeat(281) })).toEqual({ ok: false, reason: 'invalid_workflow', problems: ['Keep its description under 280 characters.'] })
    expect(await createWorkflow(sql(), w.owner.id, w.ws, { name: 42 })).toMatchObject({ ok: false, reason: 'invalid_workflow' })
    expect(await count(w.ws)).toEqual({ workflows: 0, drafts: 0 })
  })

  it('is any member’s to do, whatever their role; outsiders and unknown workspaces learn nothing', async () => {
    const w = await world()
    for (const who of [w.owner, w.steward, w.member]) expect((await createWorkflow(sql(), who.id, w.ws, { name: 'Mine' })).ok).toBe(true)
    expect(await createWorkflow(sql(), w.outsider.id, w.ws, { name: 'Theirs' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await createWorkflow(sql(), w.owner.id, '00000000-0000-4000-8000-000000000000', { name: 'Nowhere' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await createWorkflow(sql(), w.owner.id, 'not-an-id', { name: 'Nowhere' })).toEqual({ ok: false, reason: 'not_found' })
    expect((await count(w.ws)).workflows).toBe(3)
  })
})

describe('Looking at Workflows', () => {
  it('lists the workspace’s Workflows for every member, alphabetically, each as its draft has it', async () => {
    const w = await world()
    await w.make(w.member, 'beta', 'Second.')
    await w.make(w.owner, 'Alpha')
    for (const who of [w.owner, w.steward, w.member]) {
      const library = await listWorkflows(sql(), who.id, w.ws)
      expect(library!.mayCreate).toBe(true)
      expect(library!.workflows.map((x) => [x.name, x.description, x.steps, x.revision])).toEqual([['Alpha', '', 1, 1], ['beta', 'Second.', 1, 1]])
    }
  })

  it('shows every member each Workflow, and whether they may change it', async () => {
    const w = await world()
    const made = await w.make(w.member)
    const seen = async (who: { id: string }) => (await getWorkflow(sql(), who.id, w.ws, made.id))!
    expect((await seen(w.owner)).mayEdit).toBe(true)
    expect((await seen(w.steward)).mayEdit).toBe(true)
    expect(await seen(w.member)).toMatchObject({ mayEdit: true, createdBy: { you: true, name: 'Member' } })
    expect(await seen(w.other)).toMatchObject({ mayEdit: false, createdBy: { you: false, name: 'Member' } })
  })

  it('is isolated: outsiders, other workspaces and unknown ids get nothing, not even whether it exists', async () => {
    const w = await world()
    const elsewhere = await world()
    const made = await w.make(w.owner)
    expect(await listWorkflows(sql(), w.outsider.id, w.ws)).toBeNull()
    expect(await getWorkflow(sql(), w.outsider.id, w.ws, made.id)).toBeNull()
    expect(await getWorkflow(sql(), elsewhere.owner.id, elsewhere.ws, made.id)).toBeNull() // the right id, asked in the wrong workspace
    expect(await getWorkflow(sql(), w.owner.id, w.ws, '00000000-0000-4000-8000-000000000000')).toBeNull()
    expect(await getWorkflow(sql(), w.owner.id, w.ws, 'nope')).toBeNull()
    expect((await listWorkflows(sql(), elsewhere.owner.id, elsewhere.ws))!.workflows).toEqual([])
  })

  it('names its maker only while they still belong here', async () => {
    const w = await world()
    const made = await w.make(w.other)
    await sql()`DELETE FROM orbit.memberships WHERE user_id = ${w.other.id} AND workspace_id = ${w.ws}`
    expect((await getWorkflow(sql(), w.member.id, w.ws, made.id))!.createdBy).toEqual({ you: false, name: null })
  })
})

describe('Saving a draft', () => {
  it('makes the next revision from the latest, with what was sent, recorded as theirs', async () => {
    const w = await world()
    const made = await w.make(w.member)
    const before = await draftRow(made.id)
    const saved = await w.save(w.member, made.id, { basedOn: 1, name: ' Welcome someone ', description: ' Offer to first day. ' })
    expect(saved).toMatchObject({ ok: true, changed: true, workflow: { draft: { revision: 2, name: 'Welcome someone', description: 'Offer to first day.' } } })
    const after = await draftRow(made.id)
    expect(after).toMatchObject({ revision: 2, updated_by: w.member.id })
    expect((after!.updated_at as Date).getTime()).toBeGreaterThanOrEqual((before!.updated_at as Date).getTime())
    expect(await w.save(w.steward, made.id, { basedOn: 2, name: 'Welcome' })).toMatchObject({ ok: true, changed: true, workflow: { draft: { revision: 3 } } })
    expect(await draftRow(made.id)).toMatchObject({ revision: 3, name: 'Welcome', description: '', updated_by: w.steward.id })
  })

  it('makes no revision for a draft exactly as saved, and says so', async () => {
    const w = await world()
    const made = await w.make(w.owner, 'Same', 'As before.')
    const before = await draftRow(made.id)
    const saved = await w.save(w.owner, made.id, { name: '  Same ', description: 'As before. ', graph: made.draft.graph })
    expect(saved).toMatchObject({ ok: true, changed: false, workflow: { draft: { revision: 1, name: 'Same' } } })
    expect(await draftRow(made.id)).toEqual(before)
  })

  it('accepts an empty Workflow as a complete draft: nothing about it is missing', async () => {
    const w = await world()
    const made = await w.make(w.owner, 'Empty')
    expect(await w.save(w.owner, made.id, { name: 'Still empty', graph: { steps: [], connections: [] } })).toMatchObject({ ok: true, changed: true })
  })

  it('refuses a save from an earlier revision, saving nothing and naming the latest', async () => {
    const w = await world()
    const made = await w.make(w.member)
    expect((await w.save(w.steward, made.id, { basedOn: 1, name: 'Theirs' })).ok).toBe(true)
    const before = await draftRow(made.id)
    const late = await w.save(w.member, made.id, { basedOn: 1, name: 'Mine' })
    expect(late).toEqual({ ok: false, reason: 'stale', latest: 2, problems: ['This Workflow was saved after you opened it. Nothing of yours was saved, and your changes are still here.'] })
    expect(await draftRow(made.id)).toEqual(before)
    // Even when what it says happens to be what's saved now: never decided for them.
    expect(await w.save(w.member, made.id, { basedOn: 1, name: 'Theirs' })).toMatchObject({ ok: false, reason: 'stale', latest: 2 })
  })

  it('keeps a graph exactly: steps, their kinds and places, and connections, read back as saved', async () => {
    const w = await world()
    const made = await w.make(w.member)
    const graph = {
      steps: [
        { id: S1, kind: 'input', position: { x: 0, y: 0 } },
        { id: S2, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 300, y: -40 } },
        { id: S3, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 600, y: 0 } },
      ],
      connections: [{ source: S1, target: S2 }],
    }
    expect(await w.save(w.member, made.id, { graph })).toMatchObject({ ok: true, changed: true, workflow: { draft: { revision: 2, graph } } })
    expect((await getWorkflow(sql(), w.other.id, w.ws, made.id))!.draft.graph).toEqual(graph)
    expect((await listWorkflows(sql(), w.other.id, w.ws))!.workflows[0]!.steps).toBe(3)
    // Moving a step is a change (a place is draft content); the same graph in another order isn't.
    const moved = { ...graph, steps: graph.steps.map((s) => (s.id === S3 ? { ...s, position: { x: 640, y: 80 } } : s)) }
    expect(await w.save(w.member, made.id, { basedOn: 2, graph: moved })).toMatchObject({ ok: true, changed: true, workflow: { draft: { revision: 3 } } })
    const reordered = { steps: [...moved.steps].reverse(), connections: moved.connections }
    expect(await w.save(w.member, made.id, { basedOn: 3, graph: reordered })).toMatchObject({ ok: true, changed: false, workflow: { draft: { revision: 3 } } })
    // Removing a step with its connection, and an unfinished path, are fine to save.
    expect(await w.save(w.member, made.id, { basedOn: 3, graph: { steps: moved.steps.slice(1), connections: [] } })).toMatchObject({ ok: true, changed: true })
  })

  it('refuses a graph that breaks Orbit’s rules at the server, whatever the browser allowed, saving nothing', async () => {
    const w = await world()
    const made = await w.make(w.owner)
    const steps = [
      { id: S1, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 0, y: 0 } },
      { id: S2, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 300, y: 0 } },
    ]
    expect(await w.save(w.owner, made.id, { graph: { steps, connections: [{ source: S1, target: S2 }, { source: S2, target: S1 }] } }))
      .toEqual({ ok: false, reason: 'invalid_workflow', problems: ['Connection 2: That would make a loop. The flow runs one way.'] })
    expect(await w.save(w.owner, made.id, { graph: { steps, connections: [{ source: S1, target: S3 }] } }))
      .toEqual({ ok: false, reason: 'invalid_workflow', problems: ['Connection 1: Connections are between steps of this Workflow.'] })
    expect((await draftRow(made.id))!.revision).toBe(1)
  })

  it('refuses a revision that doesn’t exist yet, or that isn’t a revision', async () => {
    const w = await world()
    const made = await w.make(w.owner)
    expect(await w.save(w.owner, made.id, { basedOn: 2, name: 'Ahead' })).toEqual({ ok: false, reason: 'invalid_base', problems: ['This draft has no revision 2 to start from.'] })
    for (const basedOn of [0, -1, 1.5, '1', null, undefined]) {
      expect(await w.save(w.owner, made.id, { basedOn, name: 'Odd' })).toEqual({ ok: false, reason: 'invalid_base', problems: ['Say which revision this draft started from.'] })
    }
    expect((await draftRow(made.id))!.revision).toBe(1)
  })

  it('refuses anything that isn’t Orbit’s model of a graph, saving nothing', async () => {
    const w = await world()
    const made = await w.make(w.owner)
    expect(await w.save(w.owner, made.id, { name: 'With a step', graph: { steps: [{ id: 's1', feature: 'console' }], connections: [] } }))
      .toEqual({ ok: false, reason: 'invalid_workflow', problems: ['Step 1 isn’t a kind of step Orbit has: an Input, or a Feature.'] })
    expect(await w.save(w.owner, made.id, { name: '', description: undefined })).toMatchObject({ ok: false, reason: 'invalid_workflow' })
    expect((await draftRow(made.id))!.revision).toBe(1)
  })

  it('is for its maker, the owner and stewards; another member may look but not change it', async () => {
    const w = await world()
    const made = await w.make(w.member)
    expect(await w.save(w.other, made.id, { name: 'Not theirs' })).toEqual({ ok: false, reason: 'forbidden' })
    let revision = 1
    for (const who of [w.member, w.owner, w.steward]) {
      expect(await w.save(who, made.id, { basedOn: revision, name: `By ${revision}` })).toMatchObject({ ok: true, changed: true })
      revision++
    }
    // A member's own Workflow, a steward's: the member may change only their own.
    const stewards = await w.make(w.steward)
    expect(await w.save(w.member, stewards.id, {})).toEqual({ ok: false, reason: 'forbidden' })
  })

  it('follows authority as it is now: a steward demoted may change only what they made; a maker removed, nothing', async () => {
    const w = await world()
    const owners = await w.make(w.owner)
    const stewards = await w.make(w.steward)
    await sql()`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    expect(await w.save(w.steward, owners.id, { name: 'Not now' })).toEqual({ ok: false, reason: 'forbidden' })
    expect((await w.save(w.steward, stewards.id, { name: 'Still mine' })).ok).toBe(true)

    const members = await w.make(w.member)
    await sql()`DELETE FROM orbit.memberships WHERE user_id = ${w.member.id} AND workspace_id = ${w.ws}`
    expect(await w.save(w.member, members.id, { name: 'Gone' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await getWorkflow(sql(), w.member.id, w.ws, members.id)).toBeNull()
    // Making it didn't make it theirs: the workspace still has it, and its owner may change it.
    expect((await w.save(w.owner, members.id, { name: 'Kept by the workspace' })).ok).toBe(true)
  })

  it('is isolated: another workspace’s Workflow, or an outsider, is not found', async () => {
    const w = await world()
    const elsewhere = await world()
    const made = await w.make(w.owner)
    expect(await w.save(w.outsider, made.id, { name: 'X' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.save(elsewhere.owner, made.id, { name: 'X' }, elsewhere.ws)).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.save(w.owner, '00000000-0000-4000-8000-000000000000', { name: 'X' })).toEqual({ ok: false, reason: 'not_found' })
    expect((await draftRow(made.id))!.revision).toBe(1)
  })
})

// The Input's Definition and sample keep every rule Example data had: an exact version, pinned, and what's
// authored kept exactly as authored (the same model, exampleData.ts). Written here as an Input.
describe('The Input’s Definition and its sample', () => {
  const STEP = '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9b01'
  const graphWith = (example?: { definition: unknown; values: unknown }) => ({
    steps: [{ id: STEP, kind: 'input', position: { x: 0, y: 0 }, ...(example ? { definition: example.definition, ...(Object.keys(example.values as object).length ? { sample: example.values } : {}) } : {}) }],
    connections: [],
  })
  async function definitions(w: Awaited<ReturnType<typeof world>>) {
    const contact = await createDefinition(sql(), w.owner.id, w.ws, 'Contact', [{ name: 'email', type: 'string' }])
    if (!contact.ok) throw new Error('no contact')
    const person = await createDefinition(sql(), w.steward.id, w.ws, 'Person', [
      { name: 'name', type: 'string' },
      { name: 'age', type: 'number', optional: true },
      { name: 'subscribed', type: 'boolean', optional: true },
      { name: 'address', type: 'object', fields: [{ name: 'street', type: 'string' }] },
      { name: 'manager', type: 'reference', optional: true, definition: { id: contact.definition.id, version: 1 } },
    ])
    if (!person.ok) throw new Error('no person')
    return { person: person.definition.id, contact: contact.definition.id }
  }

  it('keeps an incomplete sample exactly as authored, and a complete one, on any member’s own Workflow', async () => {
    const w = await world()
    const d = await definitions(w)
    const made = await w.make(w.member) // a member may use the workspace's Definitions, though they can't make them
    const incomplete = { definition: { id: d.person, version: 1 }, values: { name: '', age: '12a', subscribed: false, address: {} } }
    expect(await w.save(w.member, made.id, { graph: graphWith(incomplete) })).toMatchObject({ ok: true, changed: true })
    expect((await getWorkflow(sql(), w.other.id, w.ws, made.id))!.draft.graph.steps[0]).toEqual({ id: STEP, kind: 'input', position: { x: 0, y: 0 }, definition: incomplete.definition, sample: incomplete.values })
    const complete = { definition: { id: d.person, version: 1 }, values: { name: 'Ada', age: '0', address: { street: 'Main street 1' }, manager: { email: 'a@b' } } }
    expect(await w.save(w.member, made.id, { basedOn: 2, graph: graphWith(complete) })).toMatchObject({ ok: true, changed: true, workflow: { draft: { revision: 3 } } })
    expect((await getWorkflow(sql(), w.member.id, w.ws, made.id))!.draft.graph.steps[0]).toMatchObject({ definition: complete.definition, sample: complete.values })
  })

  it('keeps number text that isn’t ordinary decimal notation exactly as typed, across saving and loading', async () => {
    const w = await world()
    const d = await definitions(w)
    const made = await w.make(w.owner)
    for (const [basedOn, typed] of [[1, '1e3'], [2, ' 0x10 '], [3, 'Infinity'], [4, '+5'], [5, '.5']] as const) {
      const example = { definition: { id: d.person, version: 1 }, values: { name: 'Ada', age: typed, address: { street: 'x' } } }
      expect(await w.save(w.owner, made.id, { basedOn, graph: graphWith(example) })).toMatchObject({ ok: true, changed: true })
      expect((await getWorkflow(sql(), w.owner.id, w.ws, made.id))!.draft.graph.steps[0]).toMatchObject({ sample: { age: typed } })
    }
  })

  it('stays pinned when a newer version of its Definition is published', async () => {
    const w = await world()
    const d = await definitions(w)
    const made = await w.make(w.owner)
    const example = { definition: { id: d.person, version: 1 }, values: { name: 'Ada' } }
    expect((await w.save(w.owner, made.id, { graph: graphWith(example) })).ok).toBe(true)
    const v2 = await createDefinitionVersion(sql(), w.owner.id, w.ws, d.person, 1, [{ name: 'name', type: 'string' }, { name: 'email', type: 'string' }])
    expect(v2.ok).toBe(true)
    expect((await getWorkflow(sql(), w.owner.id, w.ws, made.id))!.draft.graph.steps[0]).toMatchObject({ definition: { id: d.person, version: 1 } })
    // An earlier version stays choosable, and so does the new one.
    expect((await w.save(w.owner, made.id, { basedOn: 2, graph: graphWith({ definition: { id: d.person, version: 2 }, values: {} }) })).ok).toBe(true)
  })

  it('refuses another workspace’s Definition, or one that doesn’t exist, alike, saving nothing', async () => {
    const w = await world()
    const elsewhere = await world()
    const theirs = await definitions(elsewhere)
    const ours = await definitions(w)
    const made = await w.make(w.owner)
    const refused = { ok: false, reason: 'invalid_workflow', problems: ['Step 1: its Input’s Definition version isn’t one of this workspace’s.'] }
    expect(await w.save(w.owner, made.id, { graph: graphWith({ definition: { id: theirs.person, version: 1 }, values: {} }) })).toEqual(refused)
    expect(await w.save(w.owner, made.id, { graph: graphWith({ definition: { id: '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9fff', version: 1 }, values: {} }) })).toEqual(refused)
    expect(await w.save(w.owner, made.id, { graph: graphWith({ definition: { id: ours.person, version: 9 }, values: {} }) })).toEqual(refused)
    expect((await draftRow(made.id))!.revision).toBe(1)
  })

  it('refuses values its Definition version doesn’t have, or of the wrong kind, but never for being unfinished', async () => {
    const w = await world()
    const d = await definitions(w)
    const made = await w.make(w.owner)
    const at = (values: unknown) => w.save(w.owner, made.id, { graph: graphWith({ definition: { id: d.person, version: 1 }, values }) })
    expect(await at({ nickname: 'x' })).toEqual({ ok: false, reason: 'invalid_workflow', problems: ['Step 1: nickname isn’t one of its Definition’s properties.'] })
    expect(await at({ subscribed: 'yes' })).toEqual({ ok: false, reason: 'invalid_workflow', problems: ['Step 1: subscribed is yes or no.'] })
    expect(await at({ manager: { phone: '1' } })).toEqual({ ok: false, reason: 'invalid_workflow', problems: ['Step 1: manager › phone isn’t one of its Definition’s properties.'] })
    expect(await at({ age: 12 })).toMatchObject({ ok: false, reason: 'invalid_workflow' }) // numbers are kept as typed text
    expect((await draftRow(made.id))!.revision).toBe(1)
    expect(await at({})).toMatchObject({ ok: true, changed: true }) // a Definition, no sample: a legitimate draft
  })

  it('may be looked at by every member, and changed only by those who may change the draft', async () => {
    const w = await world()
    const d = await definitions(w)
    const made = await w.make(w.member)
    const example = { definition: { id: d.person, version: 1 }, values: { name: 'Ada' } }
    expect((await w.save(w.member, made.id, { graph: graphWith(example) })).ok).toBe(true)
    expect((await getWorkflow(sql(), w.other.id, w.ws, made.id))!.draft.graph.steps[0]).toMatchObject({ definition: example.definition, sample: example.values })
    expect(await w.save(w.other, made.id, { basedOn: 2, graph: graphWith({ ...example, values: {} }) })).toEqual({ ok: false, reason: 'forbidden' })
  })
})

describe('Authority rules, as functions', () => {
  const standing = (role: 'admin' | 'member', owner = false) => ({ userId: 'me', role, owner })
  it('lets every member make Workflows', () => {
    expect([standing('admin', true), standing('admin'), standing('member')].map(mayCreateWorkflows)).toEqual([true, true, true])
  })
  it('lets the owner and stewards change any draft, and a member only what they made', () => {
    expect(mayEditWorkflowDraft(standing('admin', true), 'someone')).toBe(true)
    expect(mayEditWorkflowDraft(standing('admin'), 'someone')).toBe(true)
    expect(mayEditWorkflowDraft(standing('member'), 'someone')).toBe(false)
    expect(mayEditWorkflowDraft(standing('member'), 'me')).toBe(true)
  })
})

describe('What the database holds, whatever code writes', () => {
  async function seeded(db = root.sql) {
    const u = (await upsertAccount(db, `auth-db${++n}`, `db${n}@example.com`)).id
    const ws = (await createWorkspace(db, u, `Db ${n}`)).id
    return { u, ws }
  }
  const failsWith = async (work: Promise<unknown>, code: string) => {
    await expect(work).rejects.toMatchObject({ code })
  }

  /** A change to a draft, and its checkpoint, together: the only way one is accepted (migration 028). */
  const keeping = (db: postgres.Sql, workflowId: string, change: (tx: postgres.TransactionSql) => Promise<unknown>) => db.begin(async (tx) => {
    await change(tx)
    await tx`INSERT INTO orbit.workflow_saves (draft_id) SELECT id FROM orbit.workflow_drafts WHERE workflow_id = ${workflowId}`
  })

  it('a Workflow exists only with its draft: both land together, or neither', async () => {
    const { u, ws } = await seeded()
    await failsWith(root.sql.begin(async (tx) => {
      await tx`INSERT INTO orbit.workflows (workspace_id, created_by) VALUES (${ws}, ${u})`
    }), '23000')
    await failsWith(root.sql`INSERT INTO orbit.workflow_drafts (workflow_id, workspace_id, name, graph, updated_by)
      VALUES (gen_random_uuid(), ${ws}, 'Orphan', '{"steps":[],"connections":[]}', ${u})`, '23503')
    expect(await count(ws, root.sql)).toEqual({ workflows: 0, drafts: 0 })
  })

  it('a draft belongs to its Workflow’s workspace, starts at revision 1, and is never removed', async () => {
    const a = await seeded()
    const b = await seeded()
    await failsWith(root.sql.begin(async (tx) => {
      const [wf] = await tx<{ id: string }[]>`INSERT INTO orbit.workflows (workspace_id, created_by) VALUES (${a.ws}, ${a.u}) RETURNING id`
      await tx`INSERT INTO orbit.workflow_drafts (workflow_id, workspace_id, name, graph, updated_by) VALUES (${wf!.id}, ${b.ws}, 'Elsewhere', '{"steps":[],"connections":[]}', ${a.u})`
    }), '23503')
    await failsWith(root.sql.begin(async (tx) => {
      const [wf] = await tx<{ id: string }[]>`INSERT INTO orbit.workflows (workspace_id, created_by) VALUES (${a.ws}, ${a.u}) RETURNING id`
      await tx`INSERT INTO orbit.workflow_drafts (workflow_id, workspace_id, revision, name, graph, updated_by) VALUES (${wf!.id}, ${a.ws}, 5, 'Late', '{"steps":[],"connections":[]}', ${a.u})`
    }), '23000')
    const made = await createWorkflow(root.sql, a.u, a.ws, { name: 'Kept' })
    if (!made.ok) throw new Error('not made')
    await failsWith(root.sql`DELETE FROM orbit.workflow_drafts WHERE workflow_id = ${made.workflow.id}`, '55000')
  })

  it('revisions follow each other, one at a time, and never for nothing', async () => {
    const { u, ws } = await seeded()
    const made = await createWorkflow(root.sql, u, ws, { name: 'Counted' })
    if (!made.ok) throw new Error('not made')
    const id = made.workflow.id
    await failsWith(root.sql`UPDATE orbit.workflow_drafts SET revision = 3, name = 'Jump' WHERE workflow_id = ${id}`, '23000')
    await failsWith(root.sql`UPDATE orbit.workflow_drafts SET revision = 1, name = 'Same number' WHERE workflow_id = ${id}`, '23000')
    await failsWith(root.sql`UPDATE orbit.workflow_drafts SET revision = 2 WHERE workflow_id = ${id}`, '23000') // changes nothing
    await failsWith(root.sql`UPDATE orbit.workflow_drafts SET revision = 2, name = 'Moved', workspace_id = workspace_id, workflow_id = gen_random_uuid() WHERE workflow_id = ${id}`, '23000')
    await keeping(root.sql, id, (tx) => tx`UPDATE orbit.workflow_drafts SET revision = 2, name = 'Next' WHERE workflow_id = ${id}`)
    expect((await draftRow(id, root.sql))!.revision).toBe(2)
  })

  it('keeps names, descriptions and graphs in their shapes', async () => {
    const { u, ws } = await seeded()
    const made = await createWorkflow(root.sql, u, ws, { name: 'Shaped' })
    if (!made.ok) throw new Error('not made')
    const id = made.workflow.id
    await failsWith(root.sql`UPDATE orbit.workflow_drafts SET revision = 2, name = ' padded' WHERE workflow_id = ${id}`, '23514')
    await failsWith(root.sql`UPDATE orbit.workflow_drafts SET revision = 2, name = '' WHERE workflow_id = ${id}`, '23514')
    await failsWith(root.sql`UPDATE orbit.workflow_drafts SET revision = 2, description = ${'x'.repeat(281)} WHERE workflow_id = ${id}`, '23514')
  })

  it('keeps a graph’s shape: both lists present, as lists; a missing key is refused, not let through', async () => {
    const { u, ws } = await seeded()
    const made = await createWorkflow(root.sql, u, ws, { name: 'Graphs' })
    if (!made.ok) throw new Error('not made')
    const id = made.workflow.id
    const refused = [
      '{}', // an empty object: neither list
      '{"connections":[]}', // steps missing
      '{"steps":[]}', // connections missing
      '{"steps":{},"connections":[]}', // steps not a list
      '{"steps":[],"connections":"none"}', // connections not a list
      '{"steps":null,"connections":[]}', // a JSON null is no list either
      '[]', // not an object
      'null',
      '"graph"',
    ]
    // (Bound as text and cast here: the driver would send a string bound as jsonb as a JSON string.)
    for (const graph of refused) {
      await failsWith(root.sql`UPDATE orbit.workflow_drafts SET revision = 2, name = 'Changed', graph = ${graph}::text::jsonb WHERE workflow_id = ${id}`, '23514')
      // Never at creation either.
      await failsWith(root.sql.begin(async (tx) => {
        const [wf] = await tx<{ id: string }[]>`INSERT INTO orbit.workflows (workspace_id, created_by) VALUES (${ws}, ${u}) RETURNING id`
        await tx`INSERT INTO orbit.workflow_drafts (workflow_id, workspace_id, name, graph, updated_by) VALUES (${wf!.id}, ${ws}, 'Shapeless', ${graph}::text::jsonb, ${u})`
      }), '23514')
    }
    // A valid empty graph, in either key order, is accepted.
    await keeping(root.sql, id, (tx) => tx`UPDATE orbit.workflow_drafts SET revision = 2, name = 'Changed', graph = '{"connections":[],"steps":[]}' WHERE workflow_id = ${id}`)
    expect((await draftRow(id, root.sql))!.graph).toEqual({ steps: [], connections: [] })
  })

  it('leaves identities, makers, times and workspaces to the database: orbit_app can’t choose or change them', async () => {
    const w = await world()
    const made = await w.make(w.owner)
    const denied = '42501'
    await failsWith(sql().begin(async (tx) => {
      const [wf] = await tx<{ id: string }[]>`INSERT INTO orbit.workflows (id, workspace_id, created_by) VALUES (gen_random_uuid(), ${w.ws}, ${w.owner.id}) RETURNING id`
      await tx`INSERT INTO orbit.workflow_drafts (workflow_id, workspace_id, name, graph, updated_by) VALUES (${wf!.id}, ${w.ws}, 'X', '{"steps":[],"connections":[]}', ${w.owner.id})`
    }), denied)
    await failsWith(sql()`INSERT INTO orbit.workflows (workspace_id, created_by, created_at) VALUES (${w.ws}, ${w.owner.id}, now() - interval '1 year')`, denied)
    await failsWith(sql()`UPDATE orbit.workflows SET created_by = created_by WHERE id = ${made.id}`, denied)
    await failsWith(sql()`UPDATE orbit.workflows SET created_at = created_at WHERE id = ${made.id}`, denied)
    await failsWith(sql()`UPDATE orbit.workflows SET workspace_id = workspace_id WHERE id = ${made.id}`, denied)
    await failsWith(sql()`DELETE FROM orbit.workflows WHERE id = ${made.id}`, denied)
    await failsWith(sql()`UPDATE orbit.workflow_drafts SET updated_at = now() WHERE workflow_id = ${made.id}`, denied)
    await failsWith(sql()`UPDATE orbit.workflow_drafts SET workspace_id = workspace_id WHERE workflow_id = ${made.id}`, denied)
    await failsWith(sql()`UPDATE orbit.workflow_drafts SET workflow_id = workflow_id WHERE workflow_id = ${made.id}`, denied)
    await failsWith(sql()`DELETE FROM orbit.workflow_drafts WHERE workflow_id = ${made.id}`, denied)
    await failsWith(sql()`UPDATE orbit.workflow_drafts SET id = gen_random_uuid() WHERE workflow_id = ${made.id}`, denied)
    await failsWith(sql()`UPDATE orbit.workflow_drafts SET design_revision = 1 WHERE workflow_id = ${made.id}`, denied)
    // What it may do: change a draft's content by the next revision, and keep it.
    await keeping(sql(), made.id, (tx) => tx`UPDATE orbit.workflow_drafts SET revision = 2, name = 'Renamed', updated_by = ${w.steward.id} WHERE workflow_id = ${made.id}`)
    expect(await draftRow(made.id)).toMatchObject({ revision: 2, name: 'Renamed', updated_by: w.steward.id })
  })

  it('is added by migration 012 alone, changing nothing that was there', async () => {
    const old = await startTestDatabase({ upTo: '011_definition_metadata.sql' })
    try {
      const db = old.sql
      const u = (await upsertAccount(db, 'auth-old', 'old@example.com')).id
      const ws = (await createWorkspace(db, u, 'Old')).id
      await db.begin(async (tx) => {
        const [d] = await tx<{ id: string }[]>`INSERT INTO orbit.definitions (workspace_id, name, created_by) VALUES (${ws}, 'Person', ${u}) RETURNING id`
        await tx`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by) VALUES (${d!.id}, ${ws}, 1, 'Person', ${tx.json([{ name: 'email', type: 'string' }])}, ${u})`
      })
      const facts = async () => ({
        users: await db`SELECT * FROM orbit.users ORDER BY id`,
        workspaces: await db`SELECT * FROM orbit.workspaces ORDER BY id`,
        memberships: await db`SELECT * FROM orbit.memberships ORDER BY id`,
        definitions: await db`SELECT * FROM orbit.definitions ORDER BY id`,
        versions: await db`SELECT * FROM orbit.definition_versions ORDER BY definition_id, version`,
      })
      const before = await facts()
      expect(await migrate(db)).toEqual(['012_workflows.sql', '013_assistant_connections.sql', '014_workspace_assistant_authority.sql', '015_workspace_participation.sql', '016_read_features_capability.sql', '017_knowledge.sql', '018_read_knowledge_capability.sql', '019_mappings.sql', '020_executions.sql', '021_knowledge_appearance.sql', '022_workflow_input.sql', '023_test_cases.sql', '024_test_runs.sql', '025_read_workflows_capability.sql', '026_test_case_suggestions.sql', '027_knowledge_suggestions.sql', '028_workflow_saves.sql'])
      expect(await facts()).toEqual(before)
      expect(await count(ws, db)).toEqual({ workflows: 0, drafts: 0 })
    } finally {
      await old.close()
    }
  }, 30_000) // its own database, built as it was before 012
})
