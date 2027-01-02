// The Workflows, Knowledge and Mapping endpoints over real HTTP against a built Orbit server, as orbit_app. The domain and
// its database rules are tested in workflows.test.ts, knowledge.test.ts and test/concurrency; this tests the boundary:
// who may do what, the request contract, how each outcome is answered and what it reveals, caching,
// and that what's saved is what anyone sees later (another session, after a reload).
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { fetch, setup } from '@nuxt/test-utils/e2e'
import { afterAll, describe, expect, it } from 'vitest'
import { createSession, setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition } from '../server/utils/definitions'
import { applyMapping, saveMappingDraft } from '../server/utils/mappings'
import { createWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import { startTestDatabase } from './db'
import { startFakeSupabase } from './fake-supabase'
import { ownOrigin } from './own-origin'

const supabase = await startFakeSupabase()
const testDb = await startTestDatabase({ asApp: true })
afterAll(async () => {
  supabase.close()
  await testDb.close()
})
process.env.NUXT_DATABASE_URL = testDb.url
process.env.NUXT_SUPABASE_URL = supabase.url
process.env.NUXT_SUPABASE_KEY = 'sb_publishable_test'
await setup({ rootDir: fileURLToPath(new URL('..', import.meta.url)), server: true, browser: false, ...(await ownOrigin()) })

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
  fetch(path, { ...init, redirect: 'manual', headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...(who ? { cookie: who.cookie } : {}), ...init.headers } })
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
  it('answers 201 with its server-issued identity and its draft: revision 1, an Input that doesn’t say what it starts with yet', async () => {
    const w = await world()
    const res = await create(w.ws, w.member, { name: ' Welcome a new employee ', description: 'From offer to first day.' })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      createdAt: expect.any(String),
      createdBy: { you: true, name: 'Alex' },
      draft: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), revision: 1, name: 'Welcome a new employee', description: 'From offer to first day.', graph: { steps: [{ id: expect.stringMatching(/^[0-9a-f-]{36}$/), kind: 'input', position: { x: 0, y: 0 } }], connections: [] }, updatedAt: expect.any(String) },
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
        .toEqual([['Alpha', '', 1, 1], ['beta', 'Second.', 1, 1]])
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
    const res = await save(w.ws, workflow.id, w.owner, draft({ graph: workflow.draft.graph }))
    expect(await res.json()).toMatchObject({ changed: false, workflow: { draft: { revision: 1 } } })
  })

  it('refuses a save from an earlier revision as a conflict (409), naming the latest, saving nothing', async () => {
    const w = await world()
    const workflow = await made(w, w.member)
    expect((await save(w.ws, workflow.id, w.steward, draft({ name: 'Theirs' }))).status).toBe(200)
    const res = await save(w.ws, workflow.id, w.member, draft({ name: 'Mine' }))
    expect(await failure(res)).toEqual({ http: 409, reason: 'stale', latest: 2, problems: [expect.stringContaining('was saved after you opened it')] })
    expect((await (await read(w.ws, workflow.id, w.member)).json()).draft).toMatchObject({ revision: 2, name: 'Theirs' })
  })

  it('keeps its Save history, with a comment when one is sent: for any member, and no one else', async () => {
    const w = await world()
    const workflow = await made(w, w.member)
    expect(await (await save(w.ws, workflow.id, w.member, { ...draft({ name: 'Renamed', graph: workflow.draft.graph, description: workflow.draft.description }), comment: 'Shorter' })).json()).toMatchObject({ changed: true, appliedMeanwhile: [] })
    const res = await read(w.ws, `${workflow.id}/saves`, w.other)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ more: false, saves: [{ activity: 'Renamed the Workflow', comment: 'Shorter', savedBy: { you: false, name: expect.any(String) } }, { activity: 'Created the Workflow', comment: null }] })
    expect((await read(w.ws, `${workflow.id}/saves`, w.outsider)).status).toBe(404)
    expect(await failure(await save(w.ws, workflow.id, w.member, { ...draft({ basedOn: 2, name: 'Renamed', graph: workflow.draft.graph, description: workflow.draft.description }), comment: 'About nothing' }))).toMatchObject({ http: 422, reason: 'invalid_workflow' })
  })

  it('takes exactly its revision, name, description and graph; refuses a graph that isn’t Orbit’s model', async () => {
    const w = await world()
    const workflow = await made(w, w.owner)
    expect(await failure(await save(w.ws, workflow.id, w.owner, { ...draft(), revision: 5 }))).toMatchObject({ http: 422, reason: 'unexpected_property' })
    expect(await failure(await save(w.ws, workflow.id, w.owner, draft({ basedOn: '1' })))).toMatchObject({ http: 422, reason: 'invalid_base' })
    expect(await failure(await save(w.ws, workflow.id, w.owner, draft({ basedOn: 9 })))).toMatchObject({ http: 422, reason: 'invalid_base' })
    expect(await failure(await save(w.ws, workflow.id, w.owner, { basedOn: 1, name: 'No graph', description: '' }))).toMatchObject({ http: 422, reason: 'invalid_workflow' })
    expect(await failure(await save(w.ws, workflow.id, w.owner, draft({ graph: { steps: [{ id: 'a' }], connections: [] } }))))
      .toEqual({ http: 422, reason: 'invalid_workflow', problems: ['Step 1 isn’t a kind of step Orbit has: an Input, or a Feature.'] })
    expect((await (await read(w.ws, workflow.id, w.owner)).json()).draft.revision).toBe(1)
  })

  it('keeps a graph across sessions exactly as saved, and refuses a graph change from someone who may only look', async () => {
    const w = await world()
    const workflow = await made(w, w.member)
    const graph = {
      steps: [
        { id: '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', kind: 'input', position: { x: 0, y: 0 } },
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

  it('keeps an Input and its sample for this workspace’s own Definition across sessions, and refuses another workspace’s (422)', async () => {
    const w = await world()
    const elsewhere = await world()
    const ours = await createDefinition(db, w.owner.id, w.ws, 'Person', [{ name: 'name', type: 'string' }, { name: 'age', type: 'number', optional: true }])
    const theirs = await createDefinition(db, elsewhere.owner.id, elsewhere.ws, 'Secret', [{ name: 'x', type: 'string' }])
    if (!ours.ok || !theirs.ok) throw new Error('not made')
    const workflow = await made(w, w.member)
    const step = '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9c01'
    const graph = (definition: unknown, sample?: unknown) => ({ steps: [{ id: step, kind: 'input', position: { x: 0, y: 0 }, definition, ...(sample ? { sample } : {}) }], connections: [] })
    const input = graph({ id: ours.definition.id, version: 1 }, { age: '12a' }) // a sample incomplete and not yet valid: kept as authored
    expect((await save(w.ws, workflow.id, w.member, draft({ graph: input }))).status).toBe(200)
    expect((await (await read(w.ws, workflow.id, w.other)).json()).draft.graph).toEqual(input)
    expect(await failure(await save(w.ws, workflow.id, w.member, draft({ basedOn: 2, graph: graph({ id: theirs.definition.id, version: 1 }) }))))
      .toEqual({ http: 422, reason: 'invalid_workflow', problems: ['Step 1: its Input’s Definition version isn’t one of this workspace’s.'] })
    expect(await failure(await save(w.ws, workflow.id, w.member, draft({ basedOn: 2, graph: graph({ id: ours.definition.id, version: 1 }, { shoeSize: '9' }) }))))
      .toEqual({ http: 422, reason: 'invalid_workflow', problems: ['Step 1: shoeSize isn’t one of its Definition’s properties.'] })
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

// ---- Knowledge (K1) ----
// In this suite's build rather than one of its own: every HTTP suite builds and starts Orbit, and one
// more build in parallel pushes them all past their setup time.
describe('Knowledge over HTTP', () => {
  const base = (ws: string) => `/api/workspaces/${ws}/knowledge`
  const create = (ws: string, who: Person | undefined, value: unknown) => api(base(ws), who, { method: 'POST', body: body(value) })
  const save = (ws: string, id: string, who: Person | undefined, value: unknown) => api(`${base(ws)}/${id}/revisions`, who, { method: 'POST', body: body(value) })
  const failure = async (res: Response) => ({ http: res.status, ...(await res.json()).data })
  const DOC = { title: 'How we decide', description: 'Our principles', content: '# Principles\n\nBe **kind**.' }

  describe('Writing and reading over HTTP', () => {
    it('makes a document (201, revision 1), then a revision from it; members read every revision; nothing is ever cached', async () => {
      const w = await world()
      const made = await create(w.ws, w.steward, DOC)
      expect(made.status).toBe(201)
      expect(made.headers.get('cache-control')).toBe('private, no-store')
      const doc = await made.json()
      expect(doc).toMatchObject({ current: { revision: 1, title: 'How we decide', author: { you: true, name: 'Sam' } }, mayEdit: true })

      const saved = await save(w.ws, doc.id, w.owner, { basedOn: 1, title: 'How we decide', description: 'Our principles', content: '# Principles\n\nBe **kind** and clear.' })
      expect(saved.status).toBe(200)
      expect(await saved.json()).toMatchObject({ changed: true, document: { current: { revision: 2, author: { name: 'Olive' } } } })
      const unchanged = await save(w.ws, doc.id, w.owner, { basedOn: 2, title: 'How we decide', description: 'Our principles', content: '# Principles\n\nBe **kind** and clear.' })
      expect(await unchanged.json()).toMatchObject({ changed: false, document: { current: { revision: 2 } } })

      const read = await api(`${base(w.ws)}/${doc.id}`, w.member)
      expect(read.status).toBe(200)
      expect(read.headers.get('cache-control')).toBe('private, no-store')
      expect(await read.json()).toMatchObject({ current: { revision: 2 }, shown: { revision: 2 }, mayEdit: false, revisions: [{ revision: 2 }, { revision: 1 }] })
      expect(await (await api(`${base(w.ws)}/${doc.id}?revision=1`, w.member)).json()).toMatchObject({ shown: { revision: 1, content: '# Principles\n\nBe **kind**.' } })
      expect((await (await api(`${base(w.ws)}/${doc.id}?revision=7`, w.member)).json()).shown).toBeNull()

      const library = await (await api(`${base(w.ws)}?q=CLEAR`, w.member)).json()
      expect(library).toMatchObject({ total: 1, mayEdit: false, documents: [{ id: doc.id, revision: 2, excerpt: expect.stringContaining('clear') }] })
    })

    it('refuses a stale save with 409 and the current revision, saving nothing', async () => {
      const w = await world()
      const doc = await (await create(w.ws, w.steward, DOC)).json()
      await save(w.ws, doc.id, w.owner, { ...DOC, basedOn: 1, content: 'Olive’s' })
      const stale = await save(w.ws, doc.id, w.steward, { ...DOC, basedOn: 1, content: 'Sam’s' })
      expect(await failure(stale)).toMatchObject({ http: 409, reason: 'stale', latest: 2 })
      expect((await (await api(`${base(w.ws)}/${doc.id}`, w.member)).json()).current.content).toBe('Olive’s')
    })

    it('answers who may not with 403 for members and 404 for outsiders and other workspaces, alike for unknown ids', async () => {
      const w = await world()
      const other = await world()
      const doc = await (await create(w.ws, w.owner, DOC)).json()
      expect(await failure(await create(w.ws, w.member, DOC))).toMatchObject({ http: 403, reason: 'forbidden' })
      expect(await failure(await save(w.ws, doc.id, w.member, { ...DOC, basedOn: 1, content: 'x' }))).toMatchObject({ http: 403, reason: 'forbidden' })
      expect(await failure(await create(w.ws, w.outsider, DOC))).toMatchObject({ http: 404, reason: 'not_found' })
      for (const [ws, who] of [[w.ws, w.outsider], [other.ws, other.owner]] as const) {
        expect((await api(`${base(ws)}/${doc.id}`, who)).status).toBe(404)
        expect((await save(ws, doc.id, who, { ...DOC, basedOn: 1, content: 'x' })).status).toBe(404)
      }
      expect((await api(base(w.ws), w.outsider)).status).toBe(404)
      expect((await api(`${base(w.ws)}/0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01`, w.member)).status).toBe(404)
      expect((await api(base(w.ws))).status).toBe(401)
    })

    it('takes exactly what each request says, refusing anything else before deciding anything', async () => {
      const w = await world()
      const doc = await (await create(w.ws, w.owner, DOC)).json()
      expect(await failure(await create(w.ws, w.owner, { ...DOC, revision: 5 }))).toMatchObject({ http: 422, reason: 'unexpected_property', field: 'revision' })
      expect(await failure(await create(w.ws, w.owner, { ...DOC, createdBy: w.member.id }))).toMatchObject({ http: 422, reason: 'unexpected_property' })
      expect(await failure(await create(w.ws, w.owner, 'not json'))).toMatchObject({ http: 422, reason: 'invalid_body' })
      expect(await failure(await create(w.ws, w.owner, { title: '' }))).toMatchObject({ http: 422, reason: 'invalid_document', problems: ['Give the document a title.'] })
      expect(await failure(await save(w.ws, doc.id, w.owner, { ...DOC }))).toMatchObject({ http: 422, reason: 'invalid_base' })
      expect(await failure(await save(w.ws, doc.id, w.owner, { ...DOC, basedOn: 1, author: 'x' }))).toMatchObject({ http: 422, reason: 'unexpected_property' })
    })
  })

  describe('Reading a document page', () => {
    it('sends the rendered, safe document in the first HTML, says when it’s an earlier revision, and offers Edit only to those who may', async () => {
      const w = await world()
      const content = '# Principles\n\nBe **kind**.\n\n<script>alert("x")</script>\n\n[bad](javascript:alert(1)) [good](https://example.com)\n\n![chart](https://example.com/c.png)'
      const doc = await (await create(w.ws, w.owner, { ...DOC, content })).json()
      await save(w.ws, doc.id, w.owner, { ...DOC, basedOn: 1, content: `${content}\n\nMore.` })
      const page = async (who: Person, query = '') => (await api(`/w/${w.ws}/knowledge/${doc.id}${query}`, who, { headers: { accept: 'text/html' } })).text()

      const html = await page(w.member)
      const body = html.slice(html.indexOf('data-document-content'), html.indexOf('data-revision-history'))
      expect(body).toContain('<h1>Principles</h1>')
      expect(body).toContain('<strong>kind</strong>')
      expect(body).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
      expect(body).not.toMatch(/<script|<img\b|href="javascript/i)
      expect(body).toContain('href="https://example.com" target="_blank" rel="noopener noreferrer nofollow"')
      expect(body).toContain('Image: chart')
      expect(html).not.toContain('data-edit-document') // members read only
      expect(html).not.toContain('data-historical')
      expect(await page(w.steward)).toContain('data-edit-document')

      const earlier = await page(w.steward, '?revision=1')
      expect(earlier).toContain('data-historical')
      expect(earlier).toContain('data-read-current')
      expect(earlier).not.toContain('data-edit-document') // earlier revisions are read-only
      expect(earlier).toMatch(/data-revision-link="2"[\s\S]*data-revision-current/)
    })

    it('shows what changed between two revisions in the first HTML, safely, to members only', async () => {
      const w = await world()
      const other = await world()
      const content = '# Principles\n\nBe **kind**.\n\nSee [ours](https://a.example/).'
      const doc = await (await create(w.ws, w.owner, { ...DOC, content })).json()
      await save(w.ws, doc.id, w.owner, { ...DOC, basedOn: 1, content: `${content.replace('a.example', 'b.example')}\n\n<script>alert("x")</script>` })
      const compare = (who: Person | undefined, query: string, ws = w.ws) => api(`${base(ws)}/${doc.id}/comparison${query}`, who)
      const answer = await compare(w.member, '?revision=2&compare=1')
      expect(answer.status).toBe(200)
      expect(answer.headers.get('cache-control')).toBe('private, no-store')
      expect(await answer.json()).toMatchObject({ earlier: 1, later: 2, title: null, content: { kind: 'compared', segments: [{ kind: 'same' }, { kind: 'change' }] } })
      for (const query of ['', '?revision=2', '?revision=2&compare=2', '?revision=2&compare=x', '?revision=0&compare=1']) expect((await compare(w.member, query)).status, query).toBe(400)
      expect((await compare(w.member, '?revision=2&compare=9')).status).toBe(404)
      expect((await compare(w.outsider, '?revision=2&compare=1')).status).toBe(404)
      expect((await compare(other.owner, '?revision=2&compare=1', other.ws)).status).toBe(404)
      expect((await compare(undefined, '?revision=2&compare=1')).status).toBe(401)

      const page = async (query: string) => (await api(`/w/${w.ws}/knowledge/${doc.id}${query}`, w.member, { headers: { accept: 'text/html' } })).text()
      const html = await page('?revision=2&compare=1')
      const body = html.slice(html.indexOf('data-comparison-body'), html.indexOf('data-revision-history'))
      expect(body).toContain('<h1>Principles</h1>')
      expect(body).toContain('now goes to https://b.example/. Before, it went to https://a.example/.')
      expect(body).toContain('&lt;script&gt;')
      expect(body).not.toMatch(/<script/i)
      // The history offers each other revision to compare with the one being read, and never that one with itself.
      for (const [query, own, other] of [['', 2, 1], ['?revision=1', 1, 2], ['?revision=1&compare=2', 1, 2]] as const) {
        const read = await page(query)
        expect(read.match(/data-compare-revision="\d+"/g), query).toEqual([`data-compare-revision="${other}"`])
        expect(read).toContain(`/w/${w.ws}/knowledge/${doc.id}?revision=${own}&amp;compare=${other}`)
        expect(read).toContain('aria-label="Compare revision 1 with revision 2"')
      }
      expect(await page('?revision=2&compare=9')).toContain('data-revision-not-found')
      expect(await page('?revision=2&compare=2')).not.toContain('data-comparison-body')
    })

    it('opens the editor only for the owner and stewards', async () => {
      const w = await world()
      const doc = await (await create(w.ws, w.owner, DOC)).json()
      const edit = async (who: Person) => (await api(`/w/${w.ws}/knowledge/${doc.id}/edit`, who, { headers: { accept: 'text/html' } })).text()
      expect(await edit(w.steward)).toContain('data-knowledge-editor')
      const asMember = await edit(w.member)
      expect(asMember).toContain('data-may-not-edit')
      expect(asMember).not.toContain('data-knowledge-editor')
    })
  })
})

// ---- A Transform step's Mapping (M8.1) ----
describe('A Transform step’s Mapping over HTTP', () => {
  async function setup() {
    const w = await world()
    const define = async (name: string, fields: unknown) => {
      const r = await createDefinition(db, w.owner.id, w.ws, name, fields)
      if (!r.ok) throw new Error(JSON.stringify(r))
      return { id: r.definition.id, version: 1 }
    }
    const input = await define('Person', [{ name: 'name', type: 'string' }])
    const output = await define('Badge', [{ name: 'label', type: 'string' }])
    const wf = await made(w, w.member)
    const step = randomUUID()
    const consoleStep = randomUUID()
    const graph = { steps: [
      { id: step, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 0, y: 0 } },
      { id: consoleStep, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 200, y: 0 } },
    ], connections: [] }
    expect((await save(w.ws, wf.id, w.member, draft({ basedOn: 1, graph }))).status).toBe(200)
    const base = (s = step) => `/api/workspaces/${w.ws}/workflows/${wf.id}/steps/${s}/mapping`
    const label = [{ name: 'label', source: { kind: 'call', fn: 'uppercase', args: [{ kind: 'property', name: 'name' }] } }]
    const mapping = (change: Record<string, unknown> = {}) => ({ basedOn: null, input, output, properties: label, aside: [], ...change })
    const put = (who: Person | undefined, value: unknown, s = step) => api(`${base(s)}/draft`, who, { method: 'PUT', body: body(value) })
    const apply = (who: Person | undefined, value: unknown) => api(`${base()}/apply`, who, { method: 'POST', body: body(value) })
    return { ...w, wf, step, consoleStep, input, output, base, mapping, put, apply }
  }

  it('reads, saves and applies, answering each outcome as the domain does, never cached', async () => {
    const m = await setup()
    const read = await api(m.base(), m.other)
    expect(read.status).toBe(200)
    expect(read.headers.get('cache-control')).toBe('private, no-store')
    expect(await read.json()).toMatchObject({ draft: null, applied: null, mayEdit: false, assessment: { state: 'incomplete' } })

    const saved = await m.put(m.member, m.mapping())
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ changed: true, configuration: { draft: { revision: 1 }, assessment: { state: 'applicable', plan: { version: 1 } } } })
    expect(await failure(await m.put(m.steward, m.mapping()))).toMatchObject({ http: 409, reason: 'stale', latest: 1 })

    const applied = await m.apply(m.member, { basedOn: 1 })
    expect(applied.status).toBe(200)
    expect(await applied.json()).toMatchObject({ changed: true, configuration: { applied: { version: 1 }, assessment: { state: 'unchanged' } } })
    expect(await (await m.apply(m.member, { basedOn: 1 })).json()).toMatchObject({ changed: false })

    // Only the server's assessment decides: an unfinished draft is refused, with that assessment.
    await m.put(m.member, m.mapping({ basedOn: 1, properties: [] }))
    const refused = await failure(await m.apply(m.member, { basedOn: 2 }))
    expect(refused).toMatchObject({ http: 409, reason: 'not_applicable', state: 'incomplete', problems: ['label needs a value.'] })
    expect(refused.assessment.problems[0]).toMatchObject({ category: 'unfinished', code: 'missing_output_property', at: { output: ['label'], expression: [] } })
  })

  it('takes exactly what each request says, and answers who may not as the Workflow does', async () => {
    const m = await setup()
    expect(await failure(await m.put(m.member, { ...m.mapping(), ready: true }))).toMatchObject({ http: 422, reason: 'unexpected_property', field: 'ready' })
    expect(await failure(await m.apply(m.member, { basedOn: 1, assessment: { state: 'applicable' } }))).toMatchObject({ http: 422, reason: 'unexpected_property' })
    expect(await failure(await m.put(m.member, m.mapping({ input: { id: 'x', version: 1 } })))).toMatchObject({ http: 422, reason: 'invalid_draft' })
    expect(await failure(await m.put(m.other, m.mapping()))).toMatchObject({ http: 403, reason: 'forbidden' })
    expect(await failure(await m.put(m.outsider, m.mapping()))).toMatchObject({ http: 404, reason: 'not_found' })
    expect(await failure(await m.put(m.member, m.mapping(), m.consoleStep))).toMatchObject({ http: 422, reason: 'not_configurable' })
    expect(await failure(await m.put(m.member, m.mapping(), randomUUID()))).toMatchObject({ http: 404, reason: 'step_not_found' })
    expect((await api(m.base(), m.outsider)).status).toBe(404)
    expect((await api(m.base())).status).toBe(401)
  })

  it('says how every Transform step’s Mapping stands, for the Designer, derived on each read', async () => {
    const m = await setup()
    const summaries = `/api/workspaces/${m.ws}/workflows/${m.wf.id}/mappings`
    const before = await api(summaries, m.other)
    expect(before.status).toBe(200)
    expect(before.headers.get('cache-control')).toBe('private, no-store')
    expect(await before.json()).toEqual({ steps: [{ stepId: m.step, draft: null, applied: null, state: 'incomplete', problems: { unfinished: 2, invalid: 0, unresolved: 0 } }] })
    await m.put(m.member, m.mapping())
    await m.apply(m.member, { basedOn: 1 })
    await m.put(m.member, m.mapping({ basedOn: 1, properties: [] }))
    expect(await (await api(summaries, m.other)).json()).toEqual({ steps: [{
      stepId: m.step, draft: { revision: 2, input: m.input, output: m.output }, applied: { input: m.input, output: m.output, version: 1 },
      state: 'incomplete', problems: { unfinished: 1, invalid: 0, unresolved: 0 },
    }] })
    expect((await api(summaries, m.outsider)).status).toBe(404)
    expect((await api(summaries)).status).toBe(401)
  })
})

describe('Running a Workflow over HTTP', () => {
  it('runs with a Value given by hand, answers with what the Console showed, never cached; reading the run later never has it', async () => {
    const w = await world()
    const person = await createDefinition(db, w.owner.id, w.ws, 'Person', [{ name: 'name', type: 'string' }])
    if (!person.ok) throw new Error('not made')
    const workflow = await made(w, w.member)
    const [start, consoleStep] = [randomUUID(), randomUUID()]
    const v1 = { id: person.definition.id, version: 1 }
    const graph = {
      steps: [
        { id: start, kind: 'input', position: { x: 0, y: 0 }, definition: v1, sample: { name: 'Sample Sam' } },
        { id: consoleStep, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 200, y: 0 } },
      ],
      connections: [{ source: start, target: consoleStep }],
    }
    expect((await save(w.ws, workflow.id, w.member, draft({ graph }))).status).toBe(200)
    const given = (value: unknown, definition: unknown = v1) => body({ workflowId: workflow.id, input: { definition, value } })

    const runs = `/api/workspaces/${w.ws}/executions`
    const res = await api(runs, w.other, { method: 'POST', body: given({ name: 'Zelda Quill 7719' }) })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const answer = await res.json()
    expect(answer.execution.outcome).toBe('succeeded')
    expect(answer.shown).toEqual([{ stepId: consoleStep, data: { name: 'Zelda Quill 7719' } }])
    expect(answer.execution.run[0]).toMatchObject({ kind: 'input', expects: v1, source: 'manual' })
    expect(answer.values).toEqual({ input: { definition: v1, data: { name: 'Zelda Quill 7719' } }, output: { definition: v1, data: { name: 'Zelda Quill 7719' } } })

    for (const path of [runs, `${runs}/${answer.execution.id}`]) {
      const later = await api(path, w.member)
      expect(later.status).toBe(200)
      expect(later.headers.get('cache-control')).toBe('private, no-store')
      expect(await later.text()).not.toContain('Zelda')
    }
    // Refusals are never cached either, and say nothing ran: an outsider, no one signed in, no Value, a
    // Value for another version (409, with what it expects), a Value that isn't what it expects (422, why).
    const refused = await api(runs, w.outsider, { method: 'POST', body: given({ name: 'x' }) })
    expect(refused.status).toBe(404)
    expect(refused.headers.get('cache-control')).toBe('private, no-store')
    expect((await api(runs, undefined, { method: 'POST', body: given({ name: 'x' }) })).status).toBe(401)
    expect((await api(runs, w.other, { method: 'POST', body: body({ workflowId: workflow.id }) })).status).toBe(400)
    expect((await api(runs, w.other, { method: 'POST', body: body({ workflowId: workflow.id, input: { definition: 'v1', value: {} } }) })).status).toBe(400)
    const stale = await api(runs, w.other, { method: 'POST', body: given({ name: 'x' }, { id: person.definition.id, version: 2 }) })
    expect(stale.status).toBe(409)
    expect((await stale.json()).data).toEqual({ reason: 'stale_contract', expected: v1 })
    const wrong = await api(runs, w.other, { method: 'POST', body: given({ name: 'Zelda Quill 7719', age: 7 }) })
    expect(wrong.status).toBe(422)
    expect(wrong.headers.get('cache-control')).toBe('private, no-store')
    const said = await wrong.json()
    expect(said.data).toEqual({ reason: 'rejected', rejection: { reason: 'invalid_value', issues: [{ problem: 'unexpected', path: ['age'] }] } })
    expect(JSON.stringify(said)).not.toContain('Zelda')
    expect((await (await api(runs, w.member)).json()).executions).toHaveLength(1)
    // One Workflow's runs (its overview): only its own; an id that isn't one is refused.
    const its = await api(`${runs}?workflow=${workflow.id}`, w.member)
    expect(its.status).toBe(200)
    expect(its.headers.get('cache-control')).toBe('private, no-store')
    expect((await its.json()).executions.map((e: { workflow: { id: string }; revision: number }) => [e.workflow.id, e.revision])).toEqual([[workflow.id, 2]])
    expect((await (await api(`${runs}?workflow=${randomUUID()}`, w.member)).json()).executions).toEqual([])
    expect((await api(`${runs}?workflow=not-an-id`, w.member)).status).toBe(400)
  })
})

describe('a Workflow’s Test cases (Mission 9.3.2)', () => {
  it('are written by whoever may change the Workflow, read by every member, read exactly, and never touch its draft', async () => {
    const w = await world()
    const def = await createDefinition(db, w.owner.id, w.ws, 'Person', [{ name: 'firstName', type: 'string' }, { name: 'age', type: 'number', optional: true }])
    if (!def.ok) throw new Error('no Definition')
    const person = { id: def.definition.id, version: 1 }
    const workflow = await made(w, w.member)
    const tests = `/api/workspaces/${w.ws}/workflows/${workflow.id}/tests`
    const content = (over: Record<string, unknown> = {}) => ({ name: 'No first name', input: { definition: person, value: { age: 31 } }, expectation: { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] }, ...over })

    // Made by the Workflow's maker (a member); the server issues the identity and revision 1.
    const res = await api(tests, w.member, { method: 'POST', body: body(content()) })
    expect(res.status).toBe(201)
    const testCase = await res.json()
    expect(testCase).toMatchObject({ workflowId: workflow.id, current: { revision: 1, name: 'No first name', input: { definition: person, value: { age: 31 } } }, mayEdit: true })
    expect((await (await read(w.ws, workflow.id, w.member)).json()).draft.revision).toBe(1) // the Workflow's draft is untouched

    // Read exactly: nothing ambiguous in a Value is read silently (the raw text, as sent).
    const raw = (text: string) => api(tests, w.member, { method: 'POST', body: text })
    expect(await failure(await raw('{"name":"Twice","input":{"definition":' + JSON.stringify(person) + ',"value":{"age":1,"age":2}},"expectation":{"kind":"succeeds"}}')))
      .toMatchObject({ http: 422, reason: 'not_exact', problems: [expect.stringContaining('twice')] })
    expect(await failure(await raw('{"name":"Big","input":{"definition":' + JSON.stringify(person) + ',"value":{"age":12345678901234567890}},"expectation":{"kind":"succeeds"}}')))
      .toMatchObject({ http: 422, reason: 'not_exact' })
    expect(await failure(await raw('{"name": "Broken", '))).toMatchObject({ http: 422, reason: 'invalid_body' })
    expect(await failure(await api(tests, w.member, { method: 'POST', body: body({ ...content(), revision: 7 }) }))).toMatchObject({ http: 422, reason: 'unexpected_property' })
    expect(await failure(await api(tests, w.member, { method: 'POST', body: body(content({ expectation: { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'format', path: ['email'] }] } })) })))
      .toMatchObject({ http: 422, reason: 'invalid_test_case' })
    // A deliberately invalid Value is kept exactly: null included.
    expect((await api(tests, w.member, { method: 'POST', body: body(content({ name: 'Nothing at all', input: { definition: person, value: null } })) })).status).toBe(201)

    // Who may: another member reads but may not write; outsiders and no one learn nothing.
    expect(await failure(await api(tests, w.other, { method: 'POST', body: body(content()) }))).toMatchObject({ http: 403, reason: 'forbidden' })
    const listed = await api(tests, w.other)
    expect(listed.status).toBe(200)
    expect(listed.headers.get('cache-control')).toBe('private, no-store')
    const suite = await listed.json()
    expect(suite.mayEdit).toBe(false)
    expect(suite.testCases.map((t: { name: string }) => t.name)).toEqual(['No first name', 'Nothing at all'])
    expect((await api(`${tests}/${testCase.id}`, w.other)).status).toBe(200)
    expect((await api(tests, w.outsider)).status).toBe(404)
    expect((await api(`${tests}/${testCase.id}`, w.outsider)).status).toBe(404)
    expect((await api(tests)).status).toBe(401)

    // Revisions: the next one from the current; unchanged makes none; a stale save is refused (409, the latest).
    const put = (who: Person, value: unknown) => api(`${tests}/${testCase.id}`, who, { method: 'PUT', body: body(value) })
    const second = await put(w.steward, { basedOn: 1, ...content({ name: 'Without a first name' }) })
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ changed: true, testCase: { current: { revision: 2, name: 'Without a first name' } } })
    expect(await (await put(w.member, { basedOn: 2, ...content({ name: ' Without a first name ' }) })).json()).toMatchObject({ changed: false, testCase: { current: { revision: 2 } } })
    expect(await failure(await put(w.owner, { basedOn: 1, ...content({ name: 'Mine' }) }))).toMatchObject({ http: 409, reason: 'stale', latest: 2 })
    expect(await failure(await put(w.other, { basedOn: 2, ...content({ name: 'Theirs' }) }))).toMatchObject({ http: 403, reason: 'forbidden' })
    expect((await (await read(w.ws, workflow.id, w.member)).json()).draft.revision).toBe(1) // still untouched
  })

  it('has its own places beside the Overview, rendered for a member: the Test suite, a Test case, and its Executions', async () => {
    const w = await world()
    const def = await createDefinition(db, w.owner.id, w.ws, 'Person', [{ name: 'firstName', type: 'string' }])
    if (!def.ok) throw new Error('no Definition')
    const workflow = await made(w, w.member)
    const res = await api(`/api/workspaces/${w.ws}/workflows/${workflow.id}/tests`, w.member, { method: 'POST', body: body({ name: 'Ada arrives', input: { definition: { id: def.definition.id, version: 1 }, value: { firstName: 'Ada' } }, expectation: { kind: 'succeeds' } }) })
    const testCase = await res.json()
    const page = async (path: string) => {
      const r = await fetch(path, { headers: { cookie: w.other.cookie } })
      expect(r.status, path).toBe(200)
      return r.text()
    }
    const suite = await page(`/w/${w.ws}/workflows/${workflow.id}/tests`)
    expect(suite).toContain('data-workflow-places')
    expect(suite).toMatch(/aria-current="page"[^>]*data-workflow-place="tests"/)
    expect(suite).toContain('data-overview-designer') // the same Workflow header in every place
    expect(suite).not.toMatch(/data-overview-run(?![\w-])/) // Run is its Executions'
    const one = await page(`/w/${w.ws}/workflows/${workflow.id}/tests/${testCase.id}`)
    expect(one).toContain('What are we testing?')
    expect(one).toContain('data-focused-context')
    expect(one).not.toContain('data-workflow-places') // writing one has its full attention
    const details = await page(`/w/${w.ws}/workflows/${workflow.id}/details?from=tests`)
    expect(details).toContain('data-focused-context')
    expect(details).toContain(`/w/${w.ws}/workflows/${workflow.id}/tests`) // back to where it was opened
    expect(details).toMatch(/data-workflow-details-(form|forbidden)/)
    expect(one).toContain('Ada arrives')
    const runs = await page(`/w/${w.ws}/workflows/${workflow.id}/executions`)
    expect(runs).toMatch(/aria-current="page"[^>]*data-workflow-place="executions"/)
  })

  it('takes the largest Test case it keeps whole; its own bounds, not the size of requests, decide what is too large', async () => {
    const w = await world()
    const def = await createDefinition(db, w.owner.id, w.ws, 'Person', [{ name: 'firstName', type: 'string' }])
    if (!def.ok) throw new Error('no Definition')
    const person = { id: def.definition.id, version: 1 }
    const workflow = await made(w, w.member)
    const tests = `/api/workspaces/${w.ws}/workflows/${workflow.id}/tests`
    // A Value near its own bound (256 KiB), with 50 properties the Definition doesn't have, and an
    // expectation naming each of them (the most reasons one Test case names): over half a megabyte.
    const keys = Array.from({ length: 50 }, (_, i) => `k${String(i).padStart(2, '0')}${'é'.repeat(2_560)}`)
    const value = Object.fromEntries(keys.map((k) => [k, 'ok']))
    const expectation = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }, ...keys.slice(0, 49).map((k) => ({ problem: 'unexpected', path: [k] }))] }
    const largest = body({ name: 'The largest', input: { definition: person, value }, expectation })
    expect(Buffer.byteLength(JSON.stringify(value))).toBeGreaterThan(250_000)
    expect(Buffer.byteLength(JSON.stringify(value))).toBeLessThanOrEqual(256 * 1024)
    expect(Buffer.byteLength(largest)).toBeGreaterThan(500_000)
    const saved = await api(tests, w.member, { method: 'POST', body: largest })
    expect(saved.status).toBe(201)
    const kept = await saved.json()
    expect(kept.current.input.value).toEqual(value) // whole, exactly
    const again = await api(`${tests}/${kept.id}`, w.member, { method: 'PUT', body: body({ basedOn: 1, name: 'The largest, again', input: { definition: person, value }, expectation }) })
    expect(again.status).toBe(200)

    // Larger than a Test case is kept, but within what the API reads: the Test case's own refusal (422).
    const over = body({ name: 'Too large', input: { definition: person, value: { firstName: 'x'.repeat(900 * 1024) } }, expectation: { kind: 'succeeds' } })
    expect(await failure(await api(tests, w.member, { method: 'POST', body: over }))).toMatchObject({ http: 422, reason: 'too_large' })
    // Larger than any request the API reads: refused before the endpoint (413).
    const huge = body({ name: 'Huge', input: { definition: person, value: { firstName: 'x'.repeat(1100 * 1024) } }, expectation: { kind: 'succeeds' } })
    expect(await failure(await api(tests, w.member, { method: 'POST', body: huge }))).toMatchObject({ http: 413, reason: 'request_too_large' })
  })
})

describe('a Workflow run with unusual but permitted property names', () => {
  it('keeps __proto__, constructor, toString and valueOf as ordinary properties from its Input, through its Transform, to its Console and output', async () => {
    const w = await world()
    const fields = [
      { name: '__proto__', type: 'string' },
      { name: 'constructor', type: 'string' },
      { name: 'toString', type: 'string' },
      { name: 'valueOf', type: 'number' },
      { name: 'prototype', type: 'object', fields: [{ name: '__proto__', type: 'string' }, { name: 'hasOwnProperty', type: 'boolean' }] },
    ]
    const define = async (name: string) => {
      const r = await createDefinition(db, w.owner.id, w.ws, name, fields)
      if (!r.ok) throw new Error(JSON.stringify(r))
      return { id: r.definition.id, version: 1 }
    }
    const odd = await define('Odd names')
    const out = await define('Odd names, again')
    const made = await createWorkflow(db, w.member.id, w.ws, { name: 'Odd names' })
    if (!made.ok) throw new Error(JSON.stringify(made))
    const [start, transform, show] = [randomUUID(), randomUUID(), randomUUID()]
    const graph = {
      steps: [
        { id: start, kind: 'input', position: { x: 0, y: 0 }, definition: odd },
        { id: transform, kind: 'feature', feature: { id: 'orbit.transform', version: 1 }, position: { x: 200, y: 0 } },
        { id: show, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 400, y: 0 } },
      ],
      connections: [{ source: start, target: transform }, { source: transform, target: show }],
    }
    const saved = await saveWorkflowDraft(db, w.member.id, w.ws, made.workflow.id, { basedOn: 1, name: 'Odd names', description: '', graph })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    const properties = [
      ...['__proto__', 'constructor', 'toString', 'valueOf'].map((name) => ({ name, source: { kind: 'property', name } })),
      // A local object is built property by property (copying one whole isn't a Mapping's to do).
      { name: 'prototype', source: { kind: 'construct', presence: { when: 'always' }, properties: [
        { name: '__proto__', source: { kind: 'path', path: ['prototype', '__proto__'] } },
        { name: 'hasOwnProperty', source: { kind: 'path', path: ['prototype', 'hasOwnProperty'] } },
      ] } },
    ]
    const draft = await saveMappingDraft(db, w.member.id, w.ws, made.workflow.id, transform, { basedOn: null, input: odd, output: out, properties, aside: [] } as never)
    if (!draft.ok) throw new Error(JSON.stringify(draft))
    const applied = await applyMapping(db, w.member.id, w.ws, made.workflow.id, transform, { basedOn: draft.configuration.draft!.revision })
    if (!applied.ok) throw new Error(JSON.stringify(applied))

    // Sent as a browser sends it: JSON text, where "__proto__" is a key like any other.
    const value = '{"__proto__":"a key, not a prototype","constructor":"built","toString":"said","valueOf":7,"prototype":{"__proto__":"inside","hasOwnProperty":true}}'
    const res = await api(`/api/workspaces/${w.ws}/executions`, w.member, { method: 'POST', body: `{"workflowId":"${made.workflow.id}","input":{"definition":${JSON.stringify(odd)},"value":${value}}}` })
    const text = await res.text()
    expect(res.status, text).toBe(201)
    const run = JSON.parse(text) // JSON.parse keeps "__proto__" as an own key, as it was sent
    expect(run.execution.outcome).toBe('succeeded')
    expect(run.execution.steps).toMatchObject({ total: 3, succeeded: 3 })
    // What entered, what the Console showed and what came out: each the same keys, the same values, in order.
    for (const [where, data] of [['input', run.values.input.data ?? run.values.input], ['output', run.values.output.data ?? run.values.output], ['console', run.shown[0].data]] as const) {
      expect(JSON.stringify(data), where).toBe(value)
      expect(Object.getPrototypeOf(data), where).toBe(Object.prototype)
      expect(Object.keys(data), where).toEqual(['__proto__', 'constructor', 'toString', 'valueOf', 'prototype'])
      expect(Object.keys(data.prototype), where).toEqual(['__proto__', 'hasOwnProperty'])
    }
  })
})

describe('Running a Workflow’s Test cases over HTTP (Mission 9.3.3)', () => {
  it('runs the suite or one Test case for any member, through the real boundary: a refusal makes no Execution; answers each outcome, never cached', async () => {
    const w = await world()
    const def = await createDefinition(db, w.owner.id, w.ws, 'Person', [{ name: 'name', type: 'string' }])
    if (!def.ok) throw new Error('no Definition')
    const v1 = { id: def.definition.id, version: 1 }
    const workflow = await made(w, w.member)
    const [start, consoleStep] = [randomUUID(), randomUUID()]
    const graph = {
      steps: [
        { id: start, kind: 'input', position: { x: 0, y: 0 }, definition: v1 },
        { id: consoleStep, kind: 'feature', feature: { id: 'orbit.console', version: 1 }, position: { x: 200, y: 0 } },
      ],
      connections: [{ source: start, target: consoleStep }],
    }
    const tests = `/api/workspaces/${w.ws}/workflows/${workflow.id}/tests`
    // Nothing to challenge yet: nothing runs, nothing is recorded.
    expect(await failure(await api(`${tests}/runs`, w.other, { method: 'POST' }))).toMatchObject({ http: 422, reason: 'not_runnable' })
    expect((await save(w.ws, workflow.id, w.member, draft({ graph }))).status).toBe(200)
    expect(await failure(await api(`${tests}/runs`, w.other, { method: 'POST' }))).toMatchObject({ http: 422, reason: 'empty_suite' })

    const write = async (name: string, value: unknown, expectation: unknown) => {
      const res = await api(tests, w.member, { method: 'POST', body: body({ name, input: { definition: v1, value }, expectation }) })
      expect(res.status).toBe(201)
      return (await res.json()).id as string
    }
    const named = await write('Has a name', { name: 'Zelda Quill 7719' }, { kind: 'succeeds' })
    const nameless = await write('Has no name', {}, { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['name'] }] })

    // The whole suite, by a member who may not write Test cases: recorded whole (201).
    const res = await api(`${tests}/runs`, w.other, { method: 'POST' })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const run = await res.json()
    expect(run).toMatchObject({ scope: 'suite', intended: 2, outcome: 'passed', counts: { passed: 2, failed: 0, notRun: 0 }, startedBy: { you: true } })
    expect(run.results.map((r: { testCase: { id: string }; verdict: string; observed: { kind: string }; executionId: string | null }) => [r.testCase.id, r.verdict, r.observed.kind, !!r.executionId]))
      .toEqual([[named, 'passed', 'executed', true], [nameless, 'passed', 'refused', false]])
    expect(JSON.stringify(run)).not.toContain('Zelda')
    // Exactly one genuine Execution: the accepted Input's. It's listed with the Workflow's runs.
    const listed = await (await api(`/api/workspaces/${w.ws}/executions?workflow=${workflow.id}`, w.member)).json()
    expect(listed.executions.map((e: { id: string }) => e.id)).toEqual([run.results[0].executionId])

    // One Test case: a run of its own, with exactly one result.
    const one = await api(`${tests}/${nameless}/runs`, w.member, { method: 'POST' })
    expect(one.status).toBe(201)
    expect(await one.json()).toMatchObject({ scope: 'case', intended: 1, results: [{ testCase: { id: nameless }, verdict: 'passed' }] })

    // Read back as recorded, by another member; how each Test case stands; a Test case's results, newest first.
    const again = await api(`${tests}/runs/${run.id}`, w.owner)
    expect(again.status).toBe(200)
    expect(await again.json()).toEqual({ ...run, startedBy: { you: false, name: 'Robin' } })
    const status = await (await api(`${tests}/status`, w.member)).json()
    expect(status.suite).toMatchObject({ runId: run.id, outcome: 'passed', covers: { whole: true } })
    expect(status.testCases.map((t: { id: string; latest: { verdict: string; current: unknown } }) => [t.id, t.latest.verdict, t.latest.current]))
      .toEqual([[named, 'passed', { testCase: true, composition: true }], [nameless, 'passed', { testCase: true, composition: true }]])
    const history = await (await api(`${tests}/${nameless}/results`, w.member)).json()
    expect(history.results.map((h: { scope: string }) => h.scope)).toEqual(['case', 'suite'])

    // Who may: outsiders and unknown ids learn nothing; the signed out, nothing at all.
    expect((await api(`${tests}/runs`, w.outsider, { method: 'POST' })).status).toBe(404)
    expect((await api(`${tests}/${randomUUID()}/runs`, w.member, { method: 'POST' })).status).toBe(404)
    expect((await api(`${tests}/runs/${run.id}`, w.outsider)).status).toBe(404)
    expect((await api(`${tests}/runs/${randomUUID()}`, w.member)).status).toBe(404)
    expect((await api(`${tests}/status`, w.outsider)).status).toBe(404)
    expect((await api(`${tests}/${named}/results`, w.outsider)).status).toBe(404)
    expect((await api(`${tests}/runs`, undefined, { method: 'POST' })).status).toBe(401)
  })
})
