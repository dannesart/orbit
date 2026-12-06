// A Definition's next versions (server/utils/definitions.ts, createDefinitionVersion), on migration
// 009 as it is: version 2 from version 1, every kind of contract change, what isn't one (unchanged,
// reordered), numbering, stale drafts, who may, isolation between workspaces, and that earlier
// versions stay exactly as they were. Concurrent attempts are in test/concurrency.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createDefinition, createDefinitionVersion, getDefinition, listDefinitions, parseBasedOn } from '../server/utils/definitions'
import { createWorkspace } from '../server/utils/workspaces'
import { sameFields } from '../shared/features/definitions'
import { startTestDatabase } from './db'

let app: Awaited<ReturnType<typeof startTestDatabase>> // as orbit_app, as the server runs
let root: Awaited<ReturnType<typeof startTestDatabase>> // as the superuser: what the database holds whoever writes
beforeAll(async () => { [app, root] = await Promise.all([startTestDatabase({ asApp: true }), startTestDatabase()]) })
afterAll(async () => { await Promise.all([app.close(), root.close()]) })
const sql = () => app.sql

let n = 0
async function person(name: string) {
  const email = `${name.toLowerCase()}${++n}@example.com`
  const account = await upsertAccount(sql(), `auth-${email}`, email)
  await setName(sql(), account.id, name)
  return { id: account.id }
}
/** A workspace with its owner, a steward, a member and an outsider, and a Definition (version 1) made by the owner. */
async function world() {
  const [owner, steward, member, outsider] = [await person('Owner'), await person('Steward'), await person('Member'), await person('Outsider')]
  const ws = await createWorkspace(sql(), owner.id, `Place ${n}`)
  await sql()`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws.id}, 'admin'), (${member.id}, ${ws.id}, 'member')`
  const made = await createDefinition(sql(), owner.id, ws.id, 'Person', V1)
  if (!made.ok) throw new Error(JSON.stringify(made))
  const next = (who: { id: string }, basedOn: unknown, fields: unknown, definitionId = made.definition.id, workspaceId = ws.id) =>
    createDefinitionVersion(sql(), who.id, workspaceId, definitionId, basedOn, fields)
  return { ws: ws.id, owner, steward, member, outsider, id: made.definition.id, v1: made.definition.versions[0]!, next }
}
const V1 = [{ name: 'email', type: 'string' }, { name: 'age', type: 'number', optional: true }, { name: 'subscribed', type: 'boolean' }]
type Result = Awaited<ReturnType<typeof createDefinitionVersion>>
const made = (r: Result) => {
  if (!r.ok) throw new Error(JSON.stringify(r))
  return r.definition
}
const stored = async (id: string) =>
  sql()<{ version: number; name: string; fields: unknown; created_at: Date; created_by: string }[]>`SELECT version, name, fields, created_at, created_by FROM orbit.definition_versions WHERE definition_id = ${id} ORDER BY version`

describe('Making version 2 from version 1', () => {
  it('adds version 2 to the same identity, and leaves version 1 exactly as it was, to the byte and the moment', async () => {
    const w = await world()
    const before = await stored(w.id)
    const d = made(await w.next(w.steward, 1, [...V1, { name: 'phone', type: 'string', optional: true }]))
    expect(d.id).toBe(w.id)
    expect(d.versions.map((v) => v.version)).toEqual([1, 2])
    expect(d.versions[0]).toEqual(w.v1)
    expect(d.versions[1]).toMatchObject({ version: 2, name: 'Person', fields: [...V1.slice(0, 2), { name: 'subscribed', type: 'boolean' }, { name: 'phone', type: 'string', optional: true }] })
    const after = await stored(w.id)
    expect(after[0]).toEqual(before[0]) // fields, name, creator and time: untouched
    expect(after[1]!.created_by).toBe(w.steward.id)
    expect(await sql()`SELECT count(*)::int AS n FROM orbit.definitions WHERE id = ${w.id}`).toEqual([{ n: 1 }]) // one identity, never a copy
  })

  it('is every member’s to see: the Library lists the latest version, and every version can still be read', async () => {
    const w = await world()
    made(await w.next(w.owner, 1, V1.slice(0, 2)))
    const library = await listDefinitions(sql(), w.member.id, w.ws)
    expect(library!.definitions).toEqual([expect.objectContaining({ id: w.id, version: 2, properties: 2 })])
    const seen = await getDefinition(sql(), w.member.id, w.ws, w.id)
    expect(seen!.versions.map((v) => [v.version, v.fields.length])).toEqual([[1, 3], [2, 2]])
    expect(seen!.versions[0]).toEqual(w.v1)
    expect(seen!.mayCreateVersions).toBe(false)
    expect((await getDefinition(sql(), w.steward.id, w.ws, w.id))!.mayCreateVersions).toBe(true)
    expect((await getDefinition(sql(), w.owner.id, w.ws, w.id))!.mayCreateVersions).toBe(true)
  })
})

describe('What changes a contract', () => {
  const cases: [string, unknown[]][] = [
    ['adding a property', [...V1, { name: 'phone', type: 'string' }]],
    ['removing a property', V1.slice(1)],
    ['renaming a property', [{ name: 'email address', type: 'string' }, ...V1.slice(1)]],
    ['changing a property’s type', [{ name: 'email', type: 'number' }, ...V1.slice(1)]],
    ['making a required property optional', [{ name: 'email', type: 'string', optional: true }, ...V1.slice(1)]],
    ['making an optional property required', [V1[0], { name: 'age', type: 'number' }, V1[2]]],
  ]
  for (const [what, fields] of cases) {
    it(`makes version 2 for ${what}`, async () => {
      const w = await world()
      const d = made(await w.next(w.owner, 1, fields))
      expect(d.versions.at(-1)!.version).toBe(2)
      expect(d.versions[0]).toEqual(w.v1)
    })
  }

  it('numbers versions 1, 2, 3, 4 with no gaps, each from the one before', async () => {
    const w = await world()
    made(await w.next(w.owner, 1, [...V1, { name: 'a', type: 'string' }]))
    made(await w.next(w.steward, 2, [...V1, { name: 'b', type: 'string' }]))
    const d = made(await w.next(w.owner, 3, [...V1, { name: 'c', type: 'string' }]))
    expect(d.versions.map((v) => v.version)).toEqual([1, 2, 3, 4])
    expect(d.versions.map((v) => v.fields.at(-1)!.name)).toEqual(['subscribed', 'a', 'b', 'c'])
  })
})

describe('What doesn’t make a version', () => {
  it('refuses an unchanged contract: nothing to make, said plainly, and nothing stored', async () => {
    const w = await world()
    const r = await w.next(w.owner, 1, V1)
    expect(r).toEqual({ ok: false, reason: 'unchanged', version: 1, problems: [expect.stringContaining('Nothing in the contract has changed from version 1')] })
    expect(await stored(w.id)).toHaveLength(1)
  })

  it('refuses reordering alone: order is for people, not the contract', async () => {
    const w = await world()
    const r = await w.next(w.owner, 1, [...V1].reverse())
    expect(r).toMatchObject({ ok: false, reason: 'unchanged', version: 1 })
    // `optional: false` written out is the same as left out: still version 1.
    expect(await w.next(w.owner, 1, [V1[2], { ...V1[0], optional: false }, V1[1]])).toMatchObject({ reason: 'unchanged', version: 1 })
    expect(await stored(w.id)).toHaveLength(1)
  })

  it('A → B → A: allows a version exactly like an earlier one, as a version of its own', async () => {
    const w = await world()
    made(await w.next(w.owner, 1, V1.slice(0, 2))) // B: without subscribed
    const before = await stored(w.id)
    const d = made(await w.next(w.owner, 2, [...V1].reverse())) // A again, in another order
    expect(d.versions.map((v) => v.version)).toEqual([1, 2, 3])
    // Version 3 has v1's contract, but it's version 3: its own identity, not version 1 again.
    expect(d.versions[2]!.version).toBe(3)
    expect(sameFields(d.versions[2]!.fields, d.versions[0]!.fields)).toBe(true)
    expect(d.versions[2]).not.toEqual(d.versions[0])
    // Earlier versions are untouched.
    expect((await stored(w.id)).slice(0, 2)).toEqual(before)
  })

  it('A → B → B: refuses a version exactly like the latest, said plainly, nothing stored', async () => {
    const w = await world()
    const b = V1.slice(0, 2)
    made(await w.next(w.owner, 1, b))
    expect(await w.next(w.owner, 2, [...b].reverse())).toEqual({
      ok: false, reason: 'unchanged', version: 2, problems: [expect.stringContaining('Nothing in the contract has changed from version 2')],
    })
    expect(await stored(w.id)).toHaveLength(2)
    // A → B → A → A: once v3 is like v1, a v4 like it is refused as unchanged from v3.
    made(await w.next(w.owner, 2, V1))
    expect(await w.next(w.owner, 3, V1)).toMatchObject({ ok: false, reason: 'unchanged', version: 3 })
    expect(await stored(w.id)).toHaveLength(3)
  })

  it('refuses unsound properties in Orbit’s words, at any level, as in version 1', async () => {
    const w = await world()
    expect(await w.next(w.owner, 1, [])).toMatchObject({ reason: 'invalid_fields', problems: ['Add at least one property.'] })
    expect(await w.next(w.owner, 1, [{ name: 'email', type: 'string' }, { name: 'email', type: 'number' }])).toMatchObject({ reason: 'invalid_fields' })
    expect(await w.next(w.owner, 1, [{ name: 'home', type: 'object', fields: [{ name: 'city', type: 'string' }, { name: 'City', type: 'string' }] }])).toMatchObject({ reason: 'invalid_fields', problems: ['In home: “city” and “City” differ only in capital letters. Use one name, or two clearly different ones.'] })
    expect(await w.next(w.owner, 1, [{ name: 'email', type: 'string', version: 9 }])).toMatchObject({ reason: 'invalid_fields' })
    expect(await stored(w.id)).toHaveLength(1)
  })

  it('needs to know which version the draft started from: a whole version that exists', async () => {
    expect(parseBasedOn(2)).toEqual({ basedOn: 2 })
    for (const bad of [undefined, null, '1', 0, -1, 1.5, Number.NaN, Infinity]) expect(parseBasedOn(bad)).toHaveProperty('error')
    const w = await world()
    expect(await w.next(w.owner, '1', V1.slice(1))).toMatchObject({ reason: 'invalid_base' })
    expect(await w.next(w.owner, 2, V1.slice(1))).toEqual({ ok: false, reason: 'invalid_base', problems: ['There’s no version 2 of this Definition to start from.'] })
    expect(await stored(w.id)).toHaveLength(1)
  })
})

describe('A stale draft', () => {
  it('is refused once a newer version exists: never published, merged or moved onto it', async () => {
    const w = await world()
    made(await w.next(w.steward, 1, [...V1, { name: 'phone', type: 'string' }])) // version 2, meanwhile
    const before = await stored(w.id)
    const r = await w.next(w.owner, 1, [...V1, { name: 'fax', type: 'string' }]) // drafted from version 1
    expect(r).toEqual({
      ok: false, reason: 'stale', latest: 2,
      problems: ['Version 2 was published while you were editing, so this draft from version 1 can’t be saved. Nothing was published, and your draft is still here.'],
    })
    expect(await stored(w.id)).toEqual(before)
  })

  it('is stale before it is unchanged: a draft like the newer version is still from an older one', async () => {
    const w = await world()
    const two = [...V1, { name: 'phone', type: 'string' }]
    made(await w.next(w.steward, 1, two))
    expect(await w.next(w.owner, 1, two)).toMatchObject({ reason: 'stale', latest: 2 })
  })
})

describe('Who may, and isolation', () => {
  it('lets the owner and stewards make versions; members are refused; outsiders learn nothing', async () => {
    const w = await world()
    const change = [...V1, { name: 'phone', type: 'string' }]
    expect(await w.next(w.member, 1, change)).toEqual({ ok: false, reason: 'forbidden' })
    expect(await w.next(w.outsider, 1, change)).toEqual({ ok: false, reason: 'not_found' })
    expect(await stored(w.id)).toHaveLength(1)
    expect((await w.next(w.steward, 1, change)).ok).toBe(true)
  })

  it('never reaches another workspace’s Definition, or an unknown one, through any workspace', async () => {
    const a = await world()
    const b = await world()
    const change = [...V1, { name: 'phone', type: 'string' }]
    // b's owner, through b's workspace, naming a's Definition: as if it didn't exist.
    expect(await b.next(b.owner, 1, change, a.id)).toEqual({ ok: false, reason: 'not_found' })
    // b's owner, through a's workspace: not a member there.
    expect(await b.next(b.owner, 1, change, a.id, a.ws)).toEqual({ ok: false, reason: 'not_found' })
    expect(await a.next(a.owner, 1, change, '00000000-0000-4000-8000-000000000000')).toEqual({ ok: false, reason: 'not_found' })
    expect(await a.next(a.owner, 1, change, 'not-a-uuid')).toEqual({ ok: false, reason: 'not_found' })
    expect(await a.next(a.owner, 1, change, a.id, 'not-a-uuid')).toEqual({ ok: false, reason: 'not_found' })
    expect(await stored(a.id)).toHaveLength(1)
    // A member of b doesn't see a's Definition either.
    expect(await getDefinition(sql(), b.member.id, b.ws, a.id)).toBeNull()
  })

  it('checks authority where it writes: a steward demoted before the write is refused', async () => {
    const w = await world()
    await sql()`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    expect(await w.next(w.steward, 1, V1.slice(1))).toEqual({ ok: false, reason: 'forbidden' })
  })
})

describe('What the database holds, whoever writes', () => {
  it('refuses changing or deleting a version, a gap, a repeat and a version under another workspace', async () => {
    const db = root.sql
    const u = (await upsertAccount(db, 'auth-root', 'root@example.com')).id
    const ws = await createWorkspace(db, u, 'Root')
    const other = await createWorkspace(db, u, 'Other')
    const d = await createDefinition(db, u, ws.id, 'Thing', [{ name: 'a', type: 'string' }])
    if (!d.ok) throw new Error('not made')
    const id = d.definition.id
    const two = await createDefinitionVersion(db, u, ws.id, id, 1, [{ name: 'b', type: 'string' }])
    expect(two.ok).toBe(true)
    const insert = (version: number, workspace = ws.id) =>
      db`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by) VALUES (${id}, ${workspace}, ${version}, 'Thing', ${db.json([{ name: 'c', type: 'string' }])}, ${u})`
    await expect(db`UPDATE orbit.definition_versions SET fields = ${db.json([{ name: 'x', type: 'string' }])} WHERE definition_id = ${id} AND version = 1`).rejects.toThrow(/published/)
    await expect(db`DELETE FROM orbit.definition_versions WHERE definition_id = ${id} AND version = 1`).rejects.toThrow(/published/)
    await expect(insert(4)).rejects.toThrow(/next version is 3/) // a gap
    await expect(insert(2)).rejects.toThrow() // a repeat
    await expect(insert(3, other.id)).rejects.toThrow() // under another workspace
    expect((await db`SELECT version FROM orbit.definition_versions WHERE definition_id = ${id} ORDER BY version`).map((r) => r.version)).toEqual([1, 2])
  })

  it('gives orbit_app no way to change or delete a version', async () => {
    const w = await world()
    await expect(sql()`UPDATE orbit.definition_versions SET name = 'Other' WHERE definition_id = ${w.id}`).rejects.toThrow()
    await expect(sql()`DELETE FROM orbit.definition_versions WHERE definition_id = ${w.id}`).rejects.toThrow()
    expect(await stored(w.id)).toHaveLength(1)
  })
})
