// Composed Definitions (server/utils/definitions.ts, migration 010): local objects, references to exact
// versions of the workspace's own Definitions, and both together, as Orbit's model has them; what the
// server refuses (missing, foreign, malformed, cyclic, too deep), what the database refuses whoever
// writes, how versions compare (nested order, reference identity), and that publishing a newer
// referenced version changes nothing that uses an older one. Concurrency is in test/concurrency.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setName, upsertAccount } from '../server/utils/accounts'
import {
  createDefinition, createDefinitionVersion, getDefinition, listCatalogue, parseVersionFields,
} from '../server/utils/definitions'
import { createWorkspace } from '../server/utils/workspaces'
import { type Field, MAX_OBJECT_LEVELS, checkContract, validate } from '../shared/features/definitions'
import { startTestDatabase } from './db'

let app: Awaited<ReturnType<typeof startTestDatabase>> // as orbit_app, as the server runs
let root: Awaited<ReturnType<typeof startTestDatabase>> // as the superuser: what the database holds whoever writes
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
/** A workspace with its owner, a steward, a member and an outsider. */
async function world(db = sql()) {
  const [owner, steward, member, outsider] = [await person('Owner', db), await person('Steward', db), await person('Member', db), await person('Outsider', db)]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${member.id}, ${ws}, 'member')`
  const make = async (name: string, fields: unknown, who = owner) => {
    const r = await createDefinition(db, who.id, ws, name, fields)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.definition
  }
  const next = (id: string, basedOn: number, fields: unknown, who = owner) => createDefinitionVersion(db, who.id, ws, id, basedOn, fields)
  return { ws, owner, steward, member, outsider, make, next, db }
}
const ok = <T extends { ok: boolean }>(r: T) => {
  if (!r.ok) throw new Error(JSON.stringify(r))
  return r as Extract<T, { ok: true }>
}
const ref = (id: string, version: number) => ({ id, version })
const ADDRESS = [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }]
/** A local object `levels` deep (each holding the next), with one text property at the bottom. */
const nest = (levels: number): Field[] => (levels === 0 ? [{ name: 'leaf', type: 'string' }] : [{ name: `level${levels}`, type: 'object', fields: nest(levels - 1) }])
const counts = async (ws: string, db = sql()) => {
  const [c] = await db<{ definitions: number; versions: number; references: number }[]>`
    SELECT (SELECT count(*)::int FROM orbit.definitions WHERE workspace_id = ${ws}) AS definitions,
           (SELECT count(*)::int FROM orbit.definition_versions WHERE workspace_id = ${ws}) AS versions,
           (SELECT count(*)::int FROM orbit.definition_version_references WHERE workspace_id = ${ws}) AS "references"`
  return c!
}
const referencesOf = async (id: string, db = sql()) =>
  (await db<{ version: number; to: string; toVersion: number }[]>`
    SELECT version, referenced_definition_id AS to, referenced_version AS "toVersion" FROM orbit.definition_version_references
    WHERE definition_id = ${id} ORDER BY version, referenced_definition_id, referenced_version`).map((r) => [r.version, r.to, r.toVersion])

describe('Local objects', () => {
  it('makes a Definition with nested local objects, optional at any level, stored exactly in Orbit’s model', async () => {
    const w = await world()
    const d = await w.make('Person', [
      { name: 'email', type: 'string' },
      { name: 'contact', type: 'object', fields: [
        { name: 'phone', type: 'string', optional: true },
        { name: 'postal', type: 'object', optional: true, fields: [{ name: 'city', type: 'string' }, { name: 'code', type: 'number', optional: false }] },
      ] },
    ])
    expect(d.versions[0]!.fields).toEqual([
      { name: 'email', type: 'string' },
      { name: 'contact', type: 'object', fields: [
        { name: 'phone', type: 'string', optional: true },
        { name: 'postal', type: 'object', optional: true, fields: [{ name: 'city', type: 'string' }, { name: 'code', type: 'number' }] },
      ] },
    ])
    // Absent is never empty, zero or false, at any level: an absent optional object asks nothing inside it.
    const v = { id: d.id, version: 1, name: 'Person', workspaceId: w.ws, fields: d.versions[0]!.fields }
    expect(validate(v, { email: '', contact: {} })).toEqual([])
    expect(validate(v, { email: 'a', contact: { postal: {} } }).map((i) => [i.problem, i.path])).toEqual([['missing', ['contact', 'postal', 'city']], ['missing', ['contact', 'postal', 'code']]])
    expect(validate(v, { email: 'a', contact: { postal: null } }).map((i) => i.problem)).toEqual(['wrong_type'])
    expect(await referencesOf(d.id)).toEqual([]) // local objects are its own: nothing referenced
  })

  it('applies the naming rule within each object, and refuses an object nested deeper than Orbit allows', async () => {
    const w = await world()
    const before = await counts(w.ws)
    expect(await createDefinition(sql(), w.owner.id, w.ws, 'P', [{ name: 'a', type: 'object', fields: [{ name: 'x', type: 'string' }, { name: 'x', type: 'number' }] }]))
      .toEqual({ ok: false, reason: 'invalid_fields', problems: ['In a: Two properties are called “x”.'] })
    // The same name in different objects is fine: siblings only.
    expect((await createDefinition(sql(), w.owner.id, w.ws, 'P', [{ name: 'x', type: 'string' }, { name: 'a', type: 'object', fields: [{ name: 'x', type: 'string' }] }])).ok).toBe(true)
    expect((await createDefinition(sql(), w.owner.id, w.ws, 'Deepest', nest(MAX_OBJECT_LEVELS - 1))).ok).toBe(true)
    const tooDeep = await createDefinition(sql(), w.owner.id, w.ws, 'Too deep', nest(MAX_OBJECT_LEVELS))
    expect(tooDeep).toMatchObject({ ok: false, reason: 'invalid_fields', problems: [expect.stringContaining(`At most ${MAX_OBJECT_LEVELS} are allowed`)] })
    expect((await counts(w.ws)).definitions).toBe(before.definitions + 2)
  })

  it('counts every property, inside objects too, against the limit', () => {
    const inside = Array.from({ length: 200 }, (_, i) => ({ name: `p${i}`, type: 'string' }))
    expect(parseVersionFields([{ name: 'all', type: 'object', fields: inside }])).toEqual({ problems: ['A Definition has at most 200 properties, counting those inside objects.'] })
    expect(parseVersionFields([{ name: 'all', type: 'object', fields: inside.slice(1) }])).toHaveProperty('fields')
  })
})

describe('References to exact versions', () => {
  it('references exactly the version chosen, records it in the database, and keeps it when a newer one is published', async () => {
    const w = await world()
    const address = await w.make('Address', ADDRESS)
    const person = await w.make('Person', [{ name: 'email', type: 'string' }, { name: 'home', type: 'reference', definition: ref(address.id, 1) }])
    expect(person.versions[0]!.fields[1]).toEqual({ name: 'home', type: 'reference', definition: { id: address.id, version: 1 } })
    expect(await referencesOf(person.id)).toEqual([[1, address.id, 1]])
    // Address v2: Person v1 still references Address v1, exactly, and nothing about it changed.
    ok(await w.next(address.id, 1, [...ADDRESS, { name: 'postcode', type: 'string', optional: true }]))
    const now = (await getDefinition(sql(), w.member.id, w.ws, person.id))!
    expect(now.versions).toEqual(person.versions.map((v) => v)) // never upgraded, substituted or copied
    expect(await referencesOf(person.id)).toEqual([[1, address.id, 1]])
  })

  it('composes local objects and references: references inside objects, the same version twice, each recorded once', async () => {
    const w = await world()
    const address = await w.make('Address', ADDRESS)
    const phone = await w.make('Phone', [{ name: 'number', type: 'string' }])
    const person = await w.make('Person', [
      { name: 'home', type: 'reference', definition: ref(address.id, 1) },
      { name: 'contact', type: 'object', optional: true, fields: [
        { name: 'work', type: 'reference', optional: true, definition: ref(address.id, 1) },
        { name: 'mobile', type: 'reference', definition: ref(phone.id, 1) },
      ] },
    ])
    expect((await referencesOf(person.id)).sort()).toEqual([[1, address.id, 1], [1, phone.id, 1]].sort())
    const v = { id: person.id, version: 1, name: 'Person', workspaceId: w.ws, fields: person.versions[0]!.fields }
    const resolve = (r: { id: string; version: number }) => {
      const d = [address, phone].find((x) => x.id === r.id)
      const found = d?.versions.find((x) => x.version === r.version)
      return found ? { id: r.id, version: r.version, name: found.name, workspaceId: w.ws, fields: found.fields } : null
    }
    expect(checkContract(v, resolve)).toEqual([])
    expect(validate(v, { home: { street: 'a', city: 'b' }, contact: { mobile: { number: '1' } } }, resolve)).toEqual([])
    expect(validate(v, { home: { street: 'a' } }, resolve).map((i) => [i.problem, i.path])).toEqual([['missing', ['home', 'city']]])
  })

  it('resolves transitively within the workspace, and counts depth across references', async () => {
    const w = await world()
    // C is 14 objects deep (its deepest object at level 15); B references C (16); A references B (17: too deep).
    const c = await w.make('C', nest(MAX_OBJECT_LEVELS - 2))
    const b = await w.make('B', [{ name: 'c', type: 'reference', definition: ref(c.id, 1) }])
    const before = await counts(w.ws)
    const a = await createDefinition(sql(), w.owner.id, w.ws, 'A', [{ name: 'b', type: 'reference', definition: ref(b.id, 1) }])
    expect(a).toMatchObject({ ok: false, reason: 'invalid_fields', problems: [expect.stringContaining('would nest 17 levels deep')] })
    expect(await counts(w.ws)).toEqual(before)
    // A shallower chain resolves all the way: A → B → C.
    const shallow = await w.make('Shallow', [{ name: 'x', type: 'string' }])
    const middle = await w.make('Middle', [{ name: 's', type: 'reference', definition: ref(shallow.id, 1) }])
    expect((await w.make('Top', [{ name: 'm', type: 'reference', definition: ref(middle.id, 1) }])).versions[0]!.fields).toHaveLength(1)
  })

  it('may reference an earlier version of the same Definition: a different, finite contract', async () => {
    const w = await world()
    const node = await w.make('Node', [{ name: 'label', type: 'string' }])
    const two = ok(await w.next(node.id, 1, [{ name: 'label', type: 'string' }, { name: 'previous', type: 'reference', optional: true, definition: ref(node.id, 1) }]))
    expect(two.definition.versions[1]!.fields[1]).toEqual({ name: 'previous', type: 'reference', optional: true, definition: { id: node.id, version: 1 } })
    expect(await referencesOf(node.id)).toEqual([[2, node.id, 1]])
    // Never itself, or a version that doesn't exist yet: there's nothing to resolve.
    expect(await w.next(node.id, 2, [{ name: 'label', type: 'string' }, { name: 'self', type: 'reference', definition: ref(node.id, 3) }]))
      .toMatchObject({ ok: false, reason: 'invalid_fields', problems: [expect.stringContaining('can’t be found here')] })
  })
})

describe('What is never published', () => {
  it('refuses a missing reference: nothing is stored, and the words name only what was sent', async () => {
    const w = await world()
    const address = await w.make('Address', ADDRESS)
    const before = await counts(w.ws)
    const missingId = '00000000-0000-4000-8000-000000000000'
    for (const definition of [ref(missingId, 1), ref(address.id, 2)]) {
      expect(await createDefinition(sql(), w.owner.id, w.ws, 'Person', [{ name: 'home', type: 'reference', definition }])).toEqual({
        ok: false, reason: 'invalid_fields', problems: [`home refers to ${definition.id} · v${definition.version}, which can’t be found here.`],
      })
    }
    expect(await counts(w.ws)).toEqual(before)
  })

  it('refuses another workspace’s version exactly as if it didn’t exist, disclosing nothing about it', async () => {
    const mine = await world()
    const theirs = await world()
    const secret = await theirs.make('Confidential salary bands', [{ name: 'band', type: 'number' }])
    const before = await counts(mine.ws)
    const r = await createDefinition(sql(), mine.owner.id, mine.ws, 'Leak', [{ name: 'x', type: 'object', fields: [{ name: 's', type: 'reference', definition: ref(secret.id, 1) }] }])
    expect(r).toEqual({ ok: false, reason: 'invalid_fields', problems: [`x › s refers to ${secret.id} · v1, which can’t be found here.`] })
    expect(JSON.stringify(r)).not.toMatch(/Confidential|band/)
    expect(await counts(mine.ws)).toEqual(before)
    // Nor through a next version.
    const own = await mine.make('Own', ADDRESS)
    expect(await mine.next(own.id, 1, [...ADDRESS, { name: 's', type: 'reference', definition: ref(secret.id, 1) }])).toMatchObject({ reason: 'invalid_fields' })
    // The catalogue never offers it, and the Definition isn't visible.
    expect((await listCatalogue(sql(), mine.member.id, mine.ws))!.definitions.map((d) => d.id)).toEqual([own.id])
    expect(await getDefinition(sql(), mine.owner.id, mine.ws, secret.id)).toBeNull()
  })

  it('judges authority before references: outsiders learn nothing, members are refused', async () => {
    const w = await world()
    const address = await w.make('Address', ADDRESS)
    const fields = [{ name: 'home', type: 'reference', definition: ref(address.id, 1) }]
    expect(await createDefinition(sql(), w.outsider.id, w.ws, 'P', fields)).toEqual({ ok: false, reason: 'not_found' })
    expect(await createDefinition(sql(), w.member.id, w.ws, 'P', fields)).toEqual({ ok: false, reason: 'forbidden' })
    expect(await createDefinition(sql(), w.outsider.id, w.ws, 'P', [{ name: 'home', type: 'reference', definition: ref('00000000-0000-4000-8000-000000000000', 1) }]))
      .toEqual({ ok: false, reason: 'not_found' }) // not "can't be found": the workspace itself isn't confirmed
    expect(ok(await createDefinition(sql(), w.steward.id, w.ws, 'P', fields)).definition.versions).toHaveLength(1)
  })
})

describe('Versions of composed contracts', () => {
  it('treats nested reordering as no change, and every nested change as one', async () => {
    const w = await world()
    const v1 = [{ name: 'a', type: 'string' }, { name: 'o', type: 'object', fields: [{ name: 'x', type: 'string' }, { name: 'y', type: 'number', optional: true }] }]
    const d = await w.make('Nested', v1)
    expect(await w.next(d.id, 1, [{ name: 'o', type: 'object', fields: [{ name: 'y', type: 'number', optional: true }, { name: 'x', type: 'string' }] }, { name: 'a', type: 'string' }]))
      .toMatchObject({ ok: false, reason: 'unchanged', version: 1 })
    const changes: unknown[][] = [
      [{ name: 'a', type: 'string' }, { name: 'o', type: 'object', fields: [{ name: 'x', type: 'string' }] }], // removed inside
      [{ name: 'a', type: 'string' }, { name: 'o', type: 'object', fields: [{ name: 'x', type: 'number' }, { name: 'y', type: 'number', optional: true }] }], // retyped inside
      [{ name: 'a', type: 'string' }, { name: 'o', type: 'object', fields: [{ name: 'x', type: 'string' }, { name: 'y', type: 'number' }] }], // required inside
      [{ name: 'a', type: 'string' }, { name: 'o', type: 'object', optional: true, fields: [{ name: 'x', type: 'string' }, { name: 'y', type: 'number', optional: true }] }], // the object optional
    ]
    let latest = 1
    for (const fields of changes) {
      ok(await w.next(d.id, latest, fields))
      latest++
    }
    expect(latest).toBe(5)
  })

  it('changing which version a reference uses is a contract change, even between identical structures', async () => {
    const w = await world()
    const address = await w.make('Address', ADDRESS)
    ok(await w.next(address.id, 1, [{ name: 'street', type: 'string' }])) // v2: different
    ok(await w.next(address.id, 2, ADDRESS)) // v3: exactly v1's structure, a version of its own
    const person = await w.make('Person', [{ name: 'home', type: 'reference', definition: ref(address.id, 1) }])
    expect(await w.next(person.id, 1, [{ name: 'home', type: 'reference', definition: ref(address.id, 1) }])).toMatchObject({ reason: 'unchanged' })
    const repointed = ok(await w.next(person.id, 1, [{ name: 'home', type: 'reference', definition: ref(address.id, 3) }]))
    expect(repointed.definition.versions.map((v) => (v.fields[0] as { definition: unknown }).definition)).toEqual([ref(address.id, 1), ref(address.id, 3)])
    expect(await referencesOf(person.id)).toEqual([[1, address.id, 1], [2, address.id, 3]])
    // A local object with the same properties is never the same as a reference.
    ok(await w.next(person.id, 2, [{ name: 'home', type: 'object', fields: ADDRESS }]))
  })

  it('is stale before its references are judged: an older draft is never published, whatever it references', async () => {
    const w = await world()
    const address = await w.make('Address', ADDRESS)
    const d = await w.make('Person', [{ name: 'email', type: 'string' }])
    ok(await w.next(d.id, 1, [{ name: 'email', type: 'string' }, { name: 'name', type: 'string' }]))
    expect(await w.next(d.id, 1, [{ name: 'home', type: 'reference', definition: ref(address.id, 1) }])).toMatchObject({ reason: 'stale', latest: 2 })
    expect(await w.next(d.id, 1, [{ name: 'home', type: 'reference', definition: ref('00000000-0000-4000-8000-000000000000', 1) }])).toMatchObject({ reason: 'stale' })
  })
})

describe('The catalogue', () => {
  it('gives every member every version of every Definition here, and nobody else anything', async () => {
    const w = await world()
    const address = await w.make('Address', ADDRESS)
    ok(await w.next(address.id, 1, [{ name: 'street', type: 'string' }]))
    const person = await w.make('Person', [{ name: 'home', type: 'reference', definition: ref(address.id, 1) }])
    const catalogue = await listCatalogue(sql(), w.member.id, w.ws)
    expect(catalogue).toEqual({
      mayCreate: false,
      definitions: [
        { id: address.id, name: 'Address', description: '', icon: 'definition', color: 'slate', versions: [{ version: 1, name: 'Address', fields: ADDRESS }, { version: 2, name: 'Address', fields: [{ name: 'street', type: 'string' }] }] },
        { id: person.id, name: 'Person', description: '', icon: 'definition', color: 'slate', versions: [{ version: 1, name: 'Person', fields: person.versions[0]!.fields }] },
      ],
    })
    expect((await listCatalogue(sql(), w.steward.id, w.ws))!.mayCreate).toBe(true)
    expect(await listCatalogue(sql(), w.outsider.id, w.ws)).toBeNull()
    expect(await listCatalogue(sql(), w.owner.id, 'not-a-uuid')).toBeNull()
  })
})

describe('What the database holds, whoever writes', () => {
  async function stored(db = root.sql) {
    const w = await world(db)
    const address = await w.make('Address', ADDRESS)
    const other = await world(db)
    const foreign = await other.make('Foreign', ADDRESS)
    return { w, address, foreign, db }
  }

  it('records a version’s references from its own contract, at any depth, and nothing else', async () => {
    const { w, address, db } = await stored()
    const person = await w.make('Person', [
      { name: 'a', type: 'reference', definition: ref(address.id, 1) },
      { name: 'o', type: 'object', fields: [{ name: 'b', type: 'reference', definition: ref(address.id, 1) }, { name: 'p', type: 'object', fields: [{ name: 'c', type: 'reference', definition: ref(address.id, 1) }] }] },
    ])
    expect(await referencesOf(person.id, db)).toEqual([[1, address.id, 1]])
  })

  it('refuses a version referencing a missing version, another workspace’s, itself or a later one: Definition and version alike roll back', async () => {
    const { w, address, foreign, db } = await stored()
    const before = await counts(w.ws, db)
    /** A new Definition and its version 1, written directly; `fields` may name the new Definition itself. */
    const attempt = (fields: unknown | ((self: string) => unknown)) => db.begin(async (tx) => {
      const [d] = await tx<{ id: string }[]>`INSERT INTO orbit.definitions (workspace_id, name, created_by) VALUES (${w.ws}, 'X', ${w.owner.id}) RETURNING id`
      const contract = typeof fields === 'function' ? (fields as (self: string) => unknown)(d!.id) : fields
      await tx`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by) VALUES (${d!.id}, ${w.ws}, 1, 'X', ${tx.json(contract as never)}, ${w.owner.id})`
    })
    await expect(attempt([{ name: 'r', type: 'reference', definition: ref('00000000-0000-4000-8000-000000000000', 1) }])).rejects.toThrow(/definition_version_references_to/)
    await expect(attempt([{ name: 'r', type: 'reference', definition: ref(address.id, 2) }])).rejects.toThrow(/definition_version_references_to/)
    await expect(attempt([{ name: 'o', type: 'object', fields: [{ name: 'r', type: 'reference', definition: ref(foreign.id, 1) }] }])).rejects.toThrow(/definition_version_references_to/)
    await expect(attempt([{ name: 'r', type: 'reference', definition: { id: 'not-a-uuid', version: 1 } }])).rejects.toThrow()
    await expect(attempt([{ name: 'r', type: 'reference', definition: { id: address.id, version: 1.5 } }])).rejects.toThrow()
    // Itself, or a later version of its own Definition: never.
    await expect(attempt((self: string) => [{ name: 'me', type: 'reference', definition: ref(self, 1) }])).rejects.toThrow(/definition_version_references_earlier/)
    await expect(attempt((self: string) => [{ name: 'later', type: 'reference', definition: ref(self, 2) }])).rejects.toThrow(/definition_version_references_earlier/)
    expect(await counts(w.ws, db)).toEqual(before)
  })

  it('never lets orbit_app write or change references, and nobody change or delete them', async () => {
    const w = await world()
    const address = await w.make('Address', ADDRESS)
    const person = await w.make('Person', [{ name: 'home', type: 'reference', definition: ref(address.id, 1) }])
    await expect(sql()`INSERT INTO orbit.definition_version_references (workspace_id, definition_id, version, referenced_definition_id, referenced_version) VALUES (${w.ws}, ${person.id}, 1, ${person.id}, 1)`).rejects.toThrow(/permission denied/)
    await expect(sql()`UPDATE orbit.definition_version_references SET referenced_version = 1 WHERE definition_id = ${person.id}`).rejects.toThrow(/permission denied/)
    await expect(sql()`DELETE FROM orbit.definition_version_references WHERE definition_id = ${person.id}`).rejects.toThrow(/permission denied/)
    // Not even the superuser: they're as permanent as the version.
    const db = root.sql
    const x = await world(db)
    const a = await x.make('A', ADDRESS)
    const mine = await x.make('B', [{ name: 'a', type: 'reference', definition: ref(a.id, 1) }])
    await expect(db`DELETE FROM orbit.definition_version_references WHERE definition_id = ${mine.id}`).rejects.toThrow(/published contract/)
    await expect(db`UPDATE orbit.definition_version_references SET referenced_version = 2 WHERE definition_id = ${mine.id}`).rejects.toThrow(/published contract/)
  })
})
