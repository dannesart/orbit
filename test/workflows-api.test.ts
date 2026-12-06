// The Workflows endpoints over real HTTP against a built Orbit server, as orbit_app. The domain and
// its database rules are tested in workflows.test.ts and test/concurrency; this tests the boundary:
// who may do what, the request contract, how each outcome is answered and what it reveals, caching,
// and that what's saved is what anyone sees later (another session, after a reload).
import { fileURLToPath } from 'node:url'
import { fetch, setup } from '@nuxt/test-utils/e2e'
import { afterAll, describe, expect, it } from 'vitest'
import { createSession, setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition } from '../server/utils/definitions'
import { createWorkspace } from '../server/utils/workspaces'
import { startTestDatabase } from './db'
import { startFakeSupabase } from './fake-supabase'

const supabase = await startFakeSupabase()
const testDb = await startTestDatabase({ asApp: true })
afterAll(async () => {
  supabase.close()
  await testDb.close()
})
process.env.NUXT_DATABASE_URL = testDb.url
process.env.NUXT_SUPABASE_URL = supabase.url
process.env.NUXT_SUPABASE_KEY = 'sb_publishable_test'
await setup({ rootDir: fileURLToPath(new URL('..', import.meta.url)), server: true, browser: false })

const db = testDb.sql
let n = 0
async function person(name: string) {
  const email = `${name.toLowerCase()}${++n}@example.com`
  const account = await setName(db, (await upsertAccount(db, `supabase-${email}`, email)).id, name)
  return { id: account.id, cookie: `orbit_session=${await createSession(db, account.id)}` }
}
type Person = Awaited<ReturnType<typeof person>>
/** A workspace with its owner, a steward, two members and an outsider. */
async function world() {
  const owner = await person('Olive')
  const steward = await person('Sam')
  const member = await person('Alex')
  const other = await person('Robin')
  const outsider = await person('Stan')
  const ws = await createWorkspace(db, owner.id, `Place ${n}`)
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws.id}, 'admin'), (${member.id}, ${ws.id}, 'member'), (${other.id}, ${ws.id}, 'member')`
  return { ws: ws.id, owner, steward, member, other, outsider }
}

const api = (path: string, who?: Person, init: RequestInit = {}) =>
  fetch(path, { ...init, redirect: 'manual', headers: { 'content-type': 'application/json', ...(who ? { cookie: who.cookie } : {}), ...init.headers } })
const body = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value))
const create = (ws: string, who: Person | undefined, value: unknown) => api(`/api/workspaces/${ws}/workflows`, who, { method: 'POST', body: body(value) })
const library = (ws: string, who?: Person) => api(`/api/workspaces/${ws}/workflows`, who)
const read = (ws: string, id: string, who?: Person) => api(`/api/workspaces/${ws}/workflows/${id}`, who)
const save = (ws: string, id: string, who: Person | undefined, value: unknown) => api(`/api/workspaces/${ws}/workflows/${id}/draft`, who, { method: 'PUT', body: body(value) })
const failure = async (res: Response) => ({ http: res.status, ...(await res.json()).data })
const EMPTY = { steps: [], connections: [] }
const draft = (change: Record<string, unknown> = {}) => ({ basedOn: 1, name: 'Welcome a new employee', description: '', graph: EMPTY, ...change })
async function made(w: Awaited<ReturnType<typeof world>>, who: Person, value: unknown = { name: 'Welcome a new employee' }) {
  const res = await create(w.ws, who, value)
  expect(res.status).toBe(201)
  return res.json()
}

describe('making a Workflow', () => {
  it('answers 201 with its server-issued identity and its draft: revision 1, an empty graph', async () => {
    const w = await world()
    const res = await create(w.ws, w.member, { name: ' Welcome a new employee ', description: 'From offer to first day.' })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      createdAt: expect.any(String),
      createdBy: { you: true, name: 'Alex' },
      draft: { revision: 1, name: 'Welcome a new employee', description: 'From offer to first day.', graph: EMPTY, updatedAt: expect.any(String) },
      mayEdit: true,
    })
  })

  it('takes only a name and a description: identities, makers, revisions and graphs aren’t the request’s to choose', async () => {
    const w = await world()
    for (const extra of [{ id: '00000000-0000-4000-8000-000000000000' }, { createdBy: w.owner.id }, { revision: 7 }, { graph: EMPTY }, { workspaceId: w.ws }]) {
      const res = await create(w.ws, w.member, { name: 'Sneaky', ...extra })
      expect(await failure(res)).toMatchObject({ http: 422, reason: 'unexpected_property' })
    }
    expect(await failure(await create(w.ws, w.member, 'not json'))).toMatchObject({ http: 422, reason: 'invalid_body' })
    expect(await failure(await create(w.ws, w.member, { name: '' }))).toEqual({ http: 422, reason: 'invalid_workflow', problems: ['Give it a name, such as Welcome a new employee.'] })
    expect((await (await library(w.ws, w.owner)).json()).workflows).toEqual([])
  })

  it('is refused to the signed out (401) and outsiders (404, as if the workspace didn’t exist)', async () => {
    const w = await world()
    expect((await create(w.ws, undefined, { name: 'X' })).status).toBe(401)
    const res = await create(w.ws, w.outsider, { name: 'X' })
    expect(await failure(res)).toEqual({ http: 404, reason: 'not_found' })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  })
})

describe('the Library and a Workflow', () => {
  it('lists every Workflow for every member, as saved, and the same for another session later', async () => {
    const w = await world()
    await made(w, w.member, { name: 'beta', description: 'Second.' })
    await made(w, w.owner, { name: 'Alpha' })
    for (const who of [w.owner, w.steward, w.other]) {
      const res = await library(w.ws, who)
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
      const answer = await res.json()
      expect(answer.mayCreate).toBe(true)
      expect(answer.workflows.map((x: { name: string; description: string; steps: number; revision: number }) => [x.name, x.description, x.steps, x.revision]))
        .toEqual([['Alpha', '', 0, 1], ['beta', 'Second.', 0, 1]])
    }
  })

  it('shows a Workflow to every member, with whether they may change it; to nobody else', async () => {
    const w = await world()
    const elsewhere = await world()
    const workflow = await made(w, w.member)
    expect((await (await read(w.ws, workflow.id, w.other)).json()).mayEdit).toBe(false)
    expect((await (await read(w.ws, workflow.id, w.steward)).json()).mayEdit).toBe(true)
    expect((await read(w.ws, workflow.id)).status).toBe(401)
    for (const [ws, who, id] of [[w.ws, w.outsider, workflow.id], [elsewhere.ws, elsewhere.owner, workflow.id], [w.ws, w.owner, '00000000-0000-4000-8000-000000000000'], [w.ws, w.owner, 'nope']] as const) {
      const res = await read(ws, id, who)
      expect(await failure(res)).toEqual({ http: 404, reason: 'not_found' })
      expect(res.headers.get('cache-control')).toBe('private, no-store')
    }
    expect(await failure(await library(w.ws, w.outsider))).toEqual({ http: 404, reason: 'not_found' })
  })
})

describe('saving a draft', () => {
  it('makes the next revision, and anyone opening it later sees exactly that', async () => {
    const w = await world()
    const workflow = await made(w, w.member)
    const res = await save(w.ws, workflow.id, w.member, draft({ name: 'Welcome someone', description: 'Offer to first day.' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toMatchObject({ changed: true, workflow: { draft: { revision: 2, name: 'Welcome someone', description: 'Offer to first day.', graph: EMPTY } } })
    // Another session, later: the same draft.
    const again = await (await read(w.ws, workflow.id, w.other)).json()
    expect(again.draft).toMatchObject({ revision: 2, name: 'Welcome someone', description: 'Offer to first day.' })
  })

  it('answers a draft exactly as saved without a new revision', async () => {
    const w = await world()
    const workflow = await made(w, w.owner)
    const res = await save(w.ws, workflow.id, w.owner, draft())
    expect(await res.json()).toMatchObject({ changed: false, workflow: { draft: { revision: 1 } } })
  })

  it('refuses a save from an earlier revision as a conflict (409), naming the latest, saving nothing', async () => {
    const w = await world()
    const workflow = await made(w, w.member)
    expect((await save(w.ws, workflow.id, w.steward, draft({ name: 'Theirs' }))).status).toBe(200)
    const res = await save(w.ws, workflow.id, w.member, draft({ name: 'Mine' }))
    expect(await failure(res)).toEqual({ http: 409, reason: 'stale', latest: 2, problems: [expect.stringContaining('revision 2')] })
    expect((await (await read(w.ws, workflow.id, w.member)).json()).draft).toMatchObject({ revision: 2, name: 'Theirs' })
  })

  it('takes exactly its revision, name, description and graph; refuses a graph that isn’t Orbit’s model', async () => {
    const w = await world()
    const workflow = await made(w, w.owner)
    expect(await failure(await save(w.ws, workflow.id, w.owner, { ...draft(), revision: 5 }))).toMatchObject({ http: 422, reason: 'unexpected_property' })
    expect(await failure(await save(w.ws, workflow.id, w.owner, draft({ basedOn: '1' })))).toMatchObject({ http: 422, reason: 'invalid_base' })
    expect(await failure(await save(w.ws, workflow.id, w.owner, draft({ basedOn: 9 })))).toMatchObject({ http: 422, reason: 'invalid_base' })
    expect(await failure(await save(w.ws, workflow.id, w.owner, { basedOn: 1, name: 'No graph', description: '' }))).toMatchObject({ http: 422, reason: 'invalid_workflow' })
    expect(await failure(await save(w.ws, workflow.id, w.owner, draft({ graph: { steps: [{ id: 'a' }], connections: [] } }))))
      .toEqual({ http: 422, reason: 'invalid_workflow', problems: ['Step 1 isn’t a kind of step Orbit has: Example data, or a Feature.'] })
    expect((await (await read(w.ws, workflow.id, w.owner)).json()).draft.revision).toBe(1)
  })

  it('keeps a graph across sessions exactly as saved, and refuses a graph change from someone who may only look', async () => {
    const w = await world()
    const workflow = await made(w, w.member)
    const graph = {
      steps: [
        { id: '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', kind: 'example', position: { x: 0, y: 0 } },
        { id: '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a02', kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 288, y: 0 } },
      ],
      connections: [{ source: '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', target: '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a02' }],
    }
    const res = await save(w.ws, workflow.id, w.member, draft({ graph }))
    expect(res.status).toBe(200)
    expect((await (await read(w.ws, workflow.id, w.other)).json()).draft).toMatchObject({ revision: 2, graph })
    expect((await (await library(w.ws, w.other)).json()).workflows[0].steps).toBe(2)
    expect(await failure(await save(w.ws, workflow.id, w.other, draft({ basedOn: 2, graph: { steps: graph.steps, connections: [] } })))).toEqual({ http: 403, reason: 'forbidden' })
    expect((await (await read(w.ws, workflow.id, w.member)).json()).draft.graph).toEqual(graph)
  })

  it('keeps Example data for this workspace’s own Definition across sessions, and refuses another workspace’s (422)', async () => {
    const w = await world()
    const elsewhere = await world()
    const ours = await createDefinition(db, w.owner.id, w.ws, 'Person', [{ name: 'name', type: 'string' }, { name: 'age', type: 'number', optional: true }])
    const theirs = await createDefinition(db, elsewhere.owner.id, elsewhere.ws, 'Secret', [{ name: 'x', type: 'string' }])
    if (!ours.ok || !theirs.ok) throw new Error('not made')
    const workflow = await made(w, w.member)
    const step = '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9c01'
    const graph = (definition: unknown, values: unknown) => ({ steps: [{ id: step, kind: 'example', position: { x: 0, y: 0 }, example: { definition, values } }], connections: [] })
    const example = graph({ id: ours.definition.id, version: 1 }, { age: '12a' }) // incomplete and not yet valid: kept as authored
    expect((await save(w.ws, workflow.id, w.member, draft({ graph: example }))).status).toBe(200)
    expect((await (await read(w.ws, workflow.id, w.other)).json()).draft.graph).toEqual(example)
    expect(await failure(await save(w.ws, workflow.id, w.member, draft({ basedOn: 2, graph: graph({ id: theirs.definition.id, version: 1 }, {}) }))))
      .toEqual({ http: 422, reason: 'invalid_workflow', problems: ['Step 1: its example’s Definition version isn’t one of this workspace’s.'] })
    expect((await (await read(w.ws, workflow.id, w.member)).json()).draft.revision).toBe(2)
  })

  it('is for its maker, the owner and stewards (403 for another member); 404 for anyone outside', async () => {
    const w = await world()
    const elsewhere = await world()
    const workflow = await made(w, w.member)
    expect(await failure(await save(w.ws, workflow.id, w.other, draft({ name: 'Not theirs' })))).toEqual({ http: 403, reason: 'forbidden' })
    expect((await save(w.ws, workflow.id, w.owner, draft({ name: 'Owner’s change' }))).status).toBe(200)
    expect((await save(w.ws, workflow.id, undefined, draft({ basedOn: 2 }))).status).toBe(401)
    expect(await failure(await save(w.ws, workflow.id, w.outsider, draft({ basedOn: 2, name: 'X' })))).toEqual({ http: 404, reason: 'not_found' })
    expect(await failure(await save(elsewhere.ws, workflow.id, elsewhere.owner, draft({ basedOn: 2, name: 'X' })))).toEqual({ http: 404, reason: 'not_found' })
    expect((await (await read(w.ws, workflow.id, w.member)).json()).draft).toMatchObject({ revision: 2, name: 'Owner’s change' })
  })
})
