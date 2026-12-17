// The Definitions endpoints over real HTTP against a built Orbit server, as orbit_app. The domain and
// its database rules are tested in definitions.test.ts and test/concurrency; this tests the boundary:
// who may do what, the request contract, how each outcome is answered and what it reveals, caching,
// and that the Library is what was saved (another session, later, sees the same).
import { fileURLToPath } from 'node:url'
import { fetch, setup } from '@nuxt/test-utils/e2e'
import { afterAll, describe, expect, it } from 'vitest'
import { createSession, setName, upsertAccount } from '../server/utils/accounts'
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
/** A workspace with its owner, a steward, a member and an outsider. */
async function world() {
  const owner = await person('Olive')
  const steward = await person('Sam')
  const member = await person('Alex')
  const outsider = await person('Stan')
  const ws = await createWorkspace(db, owner.id, `Place ${n}`)
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws.id}, 'admin'), (${member.id}, ${ws.id}, 'member')`
  return { ws: ws.id, owner, steward, member, outsider }
}

const api = (path: string, who?: Person, init: RequestInit = {}) =>
  fetch(path, { ...init, redirect: 'manual', headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...(who ? { cookie: who.cookie } : {}), ...init.headers } })
const create = (ws: string, who: Person | undefined, body: unknown) =>
  api(`/api/workspaces/${ws}/definitions`, who, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })
const library = (ws: string, who?: Person) => api(`/api/workspaces/${ws}/definitions`, who)
const failure = async (res: Response) => ({ http: res.status, ...(await res.json()).data })
const count = async (ws: string) => (await db<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.definitions WHERE workspace_id = ${ws}`)[0]!.n

const PERSON = { name: 'Person', fields: [{ name: 'email', type: 'string' }, { name: 'age', type: 'number', optional: true }, { name: 'subscribed', type: 'boolean', optional: false }] }

describe('making a Definition', () => {
  it('answers 201 with its server-issued identity, version 1, and exactly the properties sent', async () => {
    const w = await world()
    const res = await create(w.ws, w.steward, PERSON)
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const made = await res.json()
    expect(made).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),
      name: 'Person',
      description: '',
      icon: 'definition',
      color: 'slate',
      createdAt: expect.any(String),
      versions: [{ version: 1, name: 'Person', createdAt: made.createdAt, fields: [
        { name: 'email', type: 'string' },
        { name: 'age', type: 'number', optional: true },
        { name: 'subscribed', type: 'boolean' }, // required is the absence of optional
      ] }],
      mayCreateVersions: true,
    })
  })

  it('is for the owner and stewards; a member is refused, and an outsider learns nothing', async () => {
    const w = await world()
    expect((await create(w.ws, w.owner, PERSON)).status).toBe(201)
    expect((await create(w.ws, w.steward, PERSON)).status).toBe(201)
    const refused = await create(w.ws, w.member, PERSON)
    expect(refused.status).toBe(403)
    expect((await refused.json()).statusMessage).toBe('Only the owner and stewards can make Definitions here.')
    // An outsider gets what a workspace that doesn't exist gets.
    expect(await failure(await create(w.ws, w.outsider, PERSON))).toEqual({ http: 404, reason: 'not_found' })
    expect(await failure(await create('00000000-0000-4000-8000-000000000000', w.owner, PERSON))).toEqual({ http: 404, reason: 'not_found' })
    expect(await failure(await create('not-a-uuid', w.owner, PERSON))).toEqual({ http: 404, reason: 'not_found' })
    expect((await create(w.ws, undefined, PERSON)).status).toBe(401)
    expect(await count(w.ws)).toBe(2)
  })

  it('never takes an identity, version, owner, workspace or time from the request', async () => {
    const w = await world()
    for (const extra of [{ id: '11111111-1111-4111-8111-111111111111' }, { version: 7 }, { createdBy: w.member.id }, { workspaceId: w.ws }, { createdAt: '2000-01-01' }]) {
      expect(await failure(await create(w.ws, w.owner, { ...PERSON, ...extra })), JSON.stringify(extra)).toEqual({ http: 422, reason: 'unexpected_property', field: Object.keys(extra)[0] })
    }
    expect(await count(w.ws)).toBe(0)
  })

  it('refuses malformed requests and unsound Definitions, in Orbit’s words, saving nothing', async () => {
    const w = await world()
    for (const body of ['{not json', '[]', 'null', '"x"', '1', '{"name":"Person"}', '{"fields":[]}']) {
      expect((await create(w.ws, w.owner, body)).status, body).toBe(422)
    }
    const cases: [unknown, string, string][] = [
      [{ name: '   ', fields: PERSON.fields }, 'invalid_name', 'Give it a name, such as Person or Invoice.'],
      [{ name: 'x'.repeat(65), fields: PERSON.fields }, 'invalid_name', expect.any(String) as unknown as string],
      [{ name: 7, fields: PERSON.fields }, 'invalid_name', expect.any(String) as unknown as string],
      [{ name: 'Person', fields: [] }, 'invalid_fields', expect.any(String) as unknown as string],
      [{ name: 'Person', fields: 'email' }, 'invalid_fields', expect.any(String) as unknown as string],
      [{ name: 'Person', fields: [{ name: '', type: 'string' }] }, 'invalid_fields', 'Every property needs a name.'],
      [{ name: 'Person', fields: [{ name: 'a', type: 'string' }, { name: 'a', type: 'number' }] }, 'invalid_fields', 'Two properties are called “a”.'],
      [{ name: 'Person', fields: [{ name: 'a', type: 'date' }] }, 'invalid_fields', expect.any(String) as unknown as string],
      [{ name: 'Person', fields: [{ name: 'a', type: 'string', optional: 'yes' }] }, 'invalid_fields', expect.any(String) as unknown as string],
      [{ name: 'Person', fields: [{ name: 'a', type: 'string', id: 'x' }] }, 'invalid_fields', expect.any(String) as unknown as string],
      [{ name: 'Person', fields: [{ name: 'home', type: 'object', fields: [{ name: 'city', type: 'number' }, { name: 'city', type: 'string' }] }] }, 'invalid_fields', 'In home: Two properties are called “city”.'],
    ]
    for (const [body, reason, first] of cases) {
      const res = await create(w.ws, w.owner, body)
      const answer = await res.json()
      expect({ http: res.status, reason: answer.data.reason, first: answer.data.problems[0] }, JSON.stringify(body)).toEqual({ http: 422, reason, first })
    }
    expect(await count(w.ws)).toBe(0)
  })

  it('makes two Definitions with one name: two identities, not one', async () => {
    const w = await world()
    const a = await (await create(w.ws, w.owner, PERSON)).json()
    const b = await (await create(w.ws, w.steward, PERSON)).json()
    expect(a.id).not.toBe(b.id)
    const listed = (await (await library(w.ws, w.member)).json()).definitions
    expect(listed.map((d: { id: string }) => d.id).sort()).toEqual([a.id, b.id].sort())
  })
})

describe('the Library', () => {
  it('is what was saved: everyone in the workspace sees it, from any session, later', async () => {
    const w = await world()
    const empty = await library(w.ws, w.member)
    expect(empty.status).toBe(200)
    expect(empty.headers.get('cache-control')).toBe('private, no-store')
    expect(await empty.json()).toEqual({ definitions: [], mayCreate: false })
    expect(await (await library(w.ws, w.steward)).json()).toEqual({ definitions: [], mayCreate: true })

    const made = await (await create(w.ws, w.owner, PERSON)).json()
    const laterSession = { ...w.member, cookie: `orbit_session=${await createSession(db, w.member.id)}` }
    for (const who of [w.owner, w.steward, w.member, laterSession]) {
      const res = await library(w.ws, who)
      expect((await res.json()).definitions).toEqual([{ id: made.id, name: 'Person', description: '', icon: 'definition', color: 'slate', version: 1, properties: 3, createdAt: made.createdAt }])
      const one = await api(`/api/workspaces/${w.ws}/definitions/${made.id}`, who)
      expect(one.status).toBe(200)
      expect(one.headers.get('cache-control')).toBe('private, no-store')
      expect(await one.json()).toEqual({ ...made, mayCreateVersions: who === w.owner || who === w.steward })
    }
  })

  it('shows nothing to outsiders or signed-out visitors, and nothing across workspaces', async () => {
    const w = await world()
    const other = await world()
    const made = await (await create(w.ws, w.owner, PERSON)).json()
    expect(await failure(await library(w.ws, w.outsider))).toEqual({ http: 404, reason: 'not_found' })
    expect((await library(w.ws)).status).toBe(401)
    expect((await api(`/api/workspaces/${w.ws}/definitions/${made.id}`, w.outsider)).status).toBe(404)
    expect((await api(`/api/workspaces/${w.ws}/definitions/${made.id}`)).status).toBe(401)
    // The owner of another workspace: not through theirs, and not through this one.
    expect((await api(`/api/workspaces/${other.ws}/definitions/${made.id}`, other.owner)).status).toBe(404)
    expect((await api(`/api/workspaces/${w.ws}/definitions/${made.id}`, other.owner)).status).toBe(404)
    expect((await (await library(other.ws, other.owner)).json()).definitions).toEqual([])
    // Nor can anyone make one in a workspace through another's address.
    expect((await create(other.ws, w.owner, PERSON)).status).toBe(404)
    expect(await count(other.ws)).toBe(0)
  })

  it('answers 404 for a Definition that isn’t there', async () => {
    const w = await world()
    for (const id of ['00000000-0000-4000-8000-000000000000', 'not-a-uuid']) {
      const res = await api(`/api/workspaces/${w.ws}/definitions/${id}`, w.member)
      expect(res.status, id).toBe(404)
      expect((await res.json()).statusMessage).toBe('Definition not found')
    }
  })
})

describe('a Definition’s next version', () => {
  const nextVersion = (ws: string, id: string, who: Person | undefined, body: unknown) =>
    api(`/api/workspaces/${ws}/definitions/${id}/versions`, who, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })
  const versions = async (id: string) => (await db<{ version: number; fields: unknown; created_at: Date }[]>`SELECT version, fields, created_at FROM orbit.definition_versions WHERE definition_id = ${id} ORDER BY version`)
  const PHONE = [...PERSON.fields, { name: 'phone', type: 'string', optional: true }]
  async function withPerson() {
    const w = await world()
    const made = await (await create(w.ws, w.owner, PERSON)).json()
    return { ...w, id: made.id as string, made }
  }

  it('answers 201 with the Definition and every version: version 2 from version 1, which is exactly as it was', async () => {
    const w = await withPerson()
    const before = await versions(w.id)
    const res = await nextVersion(w.ws, w.id, w.steward, { basedOn: 1, fields: PHONE })
    expect(res.status).toBe(201)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const d = await res.json()
    expect(d.id).toBe(w.id)
    expect(d.versions[0]).toEqual(w.made.versions[0])
    expect(d.versions[1]).toEqual({ version: 2, name: 'Person', createdAt: expect.any(String), fields: [
      { name: 'email', type: 'string' }, { name: 'age', type: 'number', optional: true }, { name: 'subscribed', type: 'boolean' }, { name: 'phone', type: 'string', optional: true },
    ] })
    expect((await versions(w.id))[0]).toEqual(before[0])
  })

  it('is for the owner and stewards; a member is refused, an outsider and the signed-out learn nothing', async () => {
    const w = await withPerson()
    const refused = await nextVersion(w.ws, w.id, w.member, { basedOn: 1, fields: PHONE })
    expect(refused.status).toBe(403)
    expect((await refused.json()).statusMessage).toBe('Only the owner and stewards can make new versions here.')
    expect(await failure(await nextVersion(w.ws, w.id, w.outsider, { basedOn: 1, fields: PHONE }))).toEqual({ http: 404, reason: 'not_found' })
    expect((await nextVersion(w.ws, w.id, undefined, { basedOn: 1, fields: PHONE })).status).toBe(401)
    expect(await versions(w.id)).toHaveLength(1)
    expect((await nextVersion(w.ws, w.id, w.owner, { basedOn: 1, fields: PHONE })).status).toBe(201)
  })

  it('never reaches another workspace’s Definition, or one that isn’t there', async () => {
    const w = await withPerson()
    const other = await world()
    for (const [ws, id, who] of [[other.ws, w.id, other.owner], [w.ws, w.id, other.owner], [w.ws, '00000000-0000-4000-8000-000000000000', w.owner], [w.ws, 'not-a-uuid', w.owner]] as const) {
      const res = await nextVersion(ws, id, who, { basedOn: 1, fields: PHONE })
      expect(res.status, `${ws} ${id}`).toBe(404)
      expect((await res.json()).statusMessage).toBe('Definition not found')
    }
    expect(await versions(w.id)).toHaveLength(1)
  })

  it('takes exactly { basedOn, fields }: never a number, name, identity or time from the request', async () => {
    const w = await withPerson()
    for (const extra of [{ version: 7 }, { name: 'Other' }, { id: w.id }, { createdAt: '2000-01-01' }, { createdBy: w.member.id }]) {
      expect(await failure(await nextVersion(w.ws, w.id, w.owner, { basedOn: 1, fields: PHONE, ...extra })), JSON.stringify(extra))
        .toEqual({ http: 422, reason: 'unexpected_property', field: Object.keys(extra)[0] })
    }
    for (const body of ['{not json', '[]', 'null', '{"fields":[]}', `{"basedOn":1}`]) expect((await nextVersion(w.ws, w.id, w.owner, body)).status, body).toBe(422)
    expect(await failure(await nextVersion(w.ws, w.id, w.owner, { basedOn: '1', fields: PHONE }))).toMatchObject({ http: 422, reason: 'invalid_base' })
    expect(await failure(await nextVersion(w.ws, w.id, w.owner, { basedOn: 5, fields: PHONE }))).toMatchObject({ http: 422, reason: 'invalid_base' })
    expect(await failure(await nextVersion(w.ws, w.id, w.owner, { basedOn: 1, fields: [{ name: 'a', type: 'string' }, { name: 'a', type: 'number' }] })))
      .toMatchObject({ http: 422, reason: 'invalid_fields', problems: ['Two properties are called “a”.'] })
    expect(await versions(w.id)).toHaveLength(1)
  })

  it('refuses an unchanged or reordered contract, naming the latest version', async () => {
    const w = await withPerson()
    expect(await failure(await nextVersion(w.ws, w.id, w.owner, { basedOn: 1, fields: [...PERSON.fields].reverse() })))
      .toEqual({ http: 422, reason: 'unchanged', version: 1, problems: [expect.stringContaining('Nothing in the contract has changed from version 1')] })
    expect(await versions(w.id)).toHaveLength(1)
  })

  it('A → B → A is a new version 3; A → B → B is refused as unchanged from version 2', async () => {
    const w = await withPerson()
    const B = PERSON.fields.slice(0, 2)
    expect((await nextVersion(w.ws, w.id, w.owner, { basedOn: 1, fields: B })).status).toBe(201)
    expect(await failure(await nextVersion(w.ws, w.id, w.owner, { basedOn: 2, fields: B })))
      .toMatchObject({ http: 422, reason: 'unchanged', version: 2 })
    const res = await nextVersion(w.ws, w.id, w.owner, { basedOn: 2, fields: PERSON.fields })
    expect(res.status).toBe(201)
    const d = await res.json()
    expect(d.versions.map((v: { version: number }) => v.version)).toEqual([1, 2, 3])
    expect(d.versions[2].fields).toEqual(d.versions[0].fields) // the same contract, as its own version 3
    expect(d.versions[0]).toEqual(w.made.versions[0])
  })

  it('refuses a stale draft with 409 and the latest version, publishing nothing', async () => {
    const w = await withPerson()
    expect((await nextVersion(w.ws, w.id, w.steward, { basedOn: 1, fields: PHONE })).status).toBe(201)
    const res = await nextVersion(w.ws, w.id, w.owner, { basedOn: 1, fields: PERSON.fields.slice(1) })
    expect(await failure(res)).toEqual({ http: 409, reason: 'stale', latest: 2, problems: [expect.stringContaining('Version 2 was published while you were editing')] })
    expect(await versions(w.id)).toHaveLength(2)
  })

  it('keeps every version, readable by every member, from any session, later; the Library shows the latest', async () => {
    const w = await withPerson()
    const two = await (await nextVersion(w.ws, w.id, w.owner, { basedOn: 1, fields: PHONE })).json()
    const three = await (await nextVersion(w.ws, w.id, w.steward, { basedOn: 2, fields: PERSON.fields.slice(0, 1) })).json()
    expect(three.versions.map((v: { version: number }) => v.version)).toEqual([1, 2, 3])
    const laterSession = { ...w.member, cookie: `orbit_session=${await createSession(db, w.member.id)}` }
    for (const who of [w.member, laterSession]) {
      const seen = await (await api(`/api/workspaces/${w.ws}/definitions/${w.id}`, who)).json()
      expect(seen).toEqual({ ...three, mayCreateVersions: false })
      expect(seen.versions[0]).toEqual(w.made.versions[0])
      expect(seen.versions[1]).toEqual(two.versions[1])
      expect((await (await library(w.ws, who)).json()).definitions).toEqual([expect.objectContaining({ id: w.id, version: 3, properties: 1 })])
    }
  })
})

describe('composed Definitions', () => {
  const catalogue = (ws: string, who?: Person) => api(`/api/workspaces/${ws}/definitions/catalogue`, who)
  const nextVersion = (ws: string, id: string, who: Person, body: unknown) =>
    api(`/api/workspaces/${ws}/definitions/${id}/versions`, who, { method: 'POST', body: JSON.stringify(body) })
  const ADDRESS = { name: 'Address', fields: [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }] }

  it('makes a Definition with a local object and a reference to an exact version, readable by every member, later', async () => {
    const w = await world()
    const address = await (await create(w.ws, w.owner, ADDRESS)).json()
    const res = await create(w.ws, w.steward, { name: 'Person', fields: [
      { name: 'email', type: 'string' },
      { name: 'contact', type: 'object', optional: true, fields: [{ name: 'phone', type: 'string' }, { name: 'home', type: 'reference', definition: { id: address.id, version: 1 } }] },
    ] })
    expect(res.status).toBe(201)
    const person = await res.json()
    expect(person.versions[0].fields[1]).toEqual({ name: 'contact', type: 'object', optional: true, fields: [
      { name: 'phone', type: 'string' }, { name: 'home', type: 'reference', definition: { id: address.id, version: 1 } },
    ] })
    const laterSession = { ...w.member, cookie: `orbit_session=${await createSession(db, w.member.id)}` }
    expect(await (await api(`/api/workspaces/${w.ws}/definitions/${person.id}`, laterSession)).json()).toEqual({ ...person, mayCreateVersions: false })
  })

  it('serves the catalogue to members only, privately: every version of this workspace’s Definitions and nothing else', async () => {
    const w = await world()
    const other = await world()
    const address = await (await create(w.ws, w.owner, ADDRESS)).json()
    await create(other.ws, other.owner, { name: 'Elsewhere', fields: [{ name: 'x', type: 'string' }] })
    const res = await catalogue(w.ws, w.member)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(await res.json()).toEqual({ mayCreate: false, definitions: [{ id: address.id, name: 'Address', description: '', icon: 'definition', color: 'slate', versions: [{ version: 1, name: 'Address', fields: ADDRESS.fields }] }] })
    expect(await failure(await catalogue(w.ws, w.outsider))).toEqual({ http: 404, reason: 'not_found' })
    expect((await catalogue(w.ws)).status).toBe(401)
    expect((await catalogue('not-a-uuid', w.owner)).status).toBe(404)
  })

  it('refuses a reference to another workspace’s Definition, or one that doesn’t exist, disclosing nothing', async () => {
    const w = await world()
    const other = await world()
    const secret = await (await create(other.ws, other.owner, { name: 'Payroll secrets', fields: [{ name: 'salary', type: 'number' }] })).json()
    for (const definition of [{ id: secret.id, version: 1 }, { id: '00000000-0000-4000-8000-000000000000', version: 1 }]) {
      const res = await create(w.ws, w.owner, { name: 'Leak', fields: [{ name: 'x', type: 'reference', definition }] })
      const body = await res.text()
      expect(res.status).toBe(422)
      expect(JSON.parse(body).data).toEqual({ reason: 'invalid_fields', problems: [`x refers to ${definition.id} · v1, which can’t be found here.`] })
      expect(body).not.toMatch(/Payroll|salary/)
    }
    expect(await count(w.ws)).toBe(0)
  })

  it('publishes a next version that repoints a reference; the earlier version keeps the one it had', async () => {
    const w = await world()
    const address = await (await create(w.ws, w.owner, ADDRESS)).json()
    expect((await nextVersion(w.ws, address.id, w.owner, { basedOn: 1, fields: [{ name: 'street', type: 'string' }] })).status).toBe(201)
    const person = await (await create(w.ws, w.owner, { name: 'Person', fields: [{ name: 'home', type: 'reference', definition: { id: address.id, version: 1 } }] })).json()
    expect(await failure(await nextVersion(w.ws, person.id, w.owner, { basedOn: 1, fields: [{ name: 'home', type: 'reference', definition: { id: address.id, version: 1 } }] })))
      .toMatchObject({ http: 422, reason: 'unchanged' })
    const res = await nextVersion(w.ws, person.id, w.steward, { basedOn: 1, fields: [{ name: 'home', type: 'reference', definition: { id: address.id, version: 2 } }] })
    expect(res.status).toBe(201)
    const d = await res.json()
    expect(d.versions.map((v: { fields: { definition: unknown }[] }) => v.fields[0]!.definition)).toEqual([{ id: address.id, version: 1 }, { id: address.id, version: 2 }])
    expect((await nextVersion(w.ws, person.id, w.member, { basedOn: 2, fields: [{ name: 'home', type: 'object', fields: [] }] })).status).toBe(403)
  })
})

describe('a Definition’s metadata', () => {
  const patch = (ws: string, id: string, who: Person | undefined, body: unknown) =>
    api(`/api/workspaces/${ws}/definitions/${id}`, who, { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body) })
  const ABOUT = { name: 'Contact', description: 'Someone we write to.', icon: 'person', color: 'purple' }

  it('is made with a Definition, and shown in the Library, the catalogue and the Definition itself', async () => {
    const w = await world()
    const made = await (await create(w.ws, w.owner, { ...PERSON, description: 'Someone.', icon: 'person', color: 'blue' })).json()
    expect(made).toMatchObject({ name: 'Person', description: 'Someone.', icon: 'person', color: 'blue' })
    expect((await (await library(w.ws, w.member)).json()).definitions[0]).toMatchObject({ id: made.id, description: 'Someone.', icon: 'person', color: 'blue' })
    expect((await (await api(`/api/workspaces/${w.ws}/definitions/catalogue`, w.member)).json()).definitions[0]).toMatchObject({ description: 'Someone.', icon: 'person', color: 'blue' })
    // Without any, a neutral default.
    expect(await (await create(w.ws, w.owner, PERSON)).json()).toMatchObject({ description: '', icon: 'definition', color: 'slate' })
    expect(await failure(await create(w.ws, w.owner, { ...PERSON, icon: '<svg/>' }))).toMatchObject({ http: 422, reason: 'invalid_metadata' })
  })

  it('changes by PATCH, exactly { name, description, icon, color }, without making a version', async () => {
    const w = await world()
    const made = await (await create(w.ws, w.owner, PERSON)).json()
    const res = await patch(w.ws, made.id, w.steward, ABOUT)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const changed = await res.json()
    expect(changed).toEqual({ ...made, ...ABOUT })
    expect(changed.versions).toEqual(made.versions) // version 1, published as "Person", exactly as it was
    for (const extra of [{ version: 2 }, { fields: [] }, { id: made.id }, { workspaceId: w.ws }]) {
      expect(await failure(await patch(w.ws, made.id, w.owner, { ...ABOUT, ...extra })), JSON.stringify(extra)).toMatchObject({ http: 422, reason: 'unexpected_property' })
    }
    expect(await failure(await patch(w.ws, made.id, w.owner, { name: 'Contact' }))).toMatchObject({ http: 422, reason: 'invalid_metadata' })
    expect(await failure(await patch(w.ws, made.id, w.owner, { ...ABOUT, color: 'teal' }))).toMatchObject({ http: 422, reason: 'invalid_metadata' })
    expect(await failure(await patch(w.ws, made.id, w.owner, { ...ABOUT, name: ' ' }))).toMatchObject({ http: 422, reason: 'invalid_name' })
    expect((await (await api(`/api/workspaces/${w.ws}/definitions/${made.id}`, w.member)).json())).toMatchObject({ ...ABOUT, mayCreateVersions: false })
  })

  it('is changed only by the owner and stewards; nobody else learns anything', async () => {
    const w = await world()
    const other = await world()
    const made = await (await create(w.ws, w.owner, PERSON)).json()
    const refused = await patch(w.ws, made.id, w.member, ABOUT)
    expect(refused.status).toBe(403)
    expect((await refused.json()).statusMessage).toBe('Only the owner and stewards can change Definitions here.')
    for (const [ws, who] of [[w.ws, w.outsider], [other.ws, other.owner], [w.ws, other.owner]] as const) {
      const res = await patch(ws, made.id, who, ABOUT)
      expect(res.status).toBe(404)
      expect((await res.json()).statusMessage).toBe('Definition not found')
    }
    expect((await patch(w.ws, made.id, undefined, ABOUT)).status).toBe(401)
    expect((await (await api(`/api/workspaces/${w.ws}/definitions/${made.id}`, w.owner)).json()).name).toBe('Person')
  })
})
