// Definitions in a workspace (migration 009, server/utils/definitions.ts): making a Definition with
// its version 1, listing and showing them, who may, isolation between workspaces, and what the
// database itself holds, as orbit_app and, for the invariants, whoever writes. Concurrent sessions
// are tested in test/concurrency/definitions-concurrency.test.ts.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setName, upsertAccount } from '../server/utils/accounts'
import { type Standing, mayCreateDefinitions } from '../server/utils/authority'
import {
  PROPERTIES_MAX, createDefinition, getDefinition, listDefinitions, parseDefinitionName, parseVersionFields,
} from '../server/utils/definitions'
import { type Role, createWorkspace } from '../server/utils/workspaces'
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
  return { id: account.id, email }
}
/** A workspace with its owner, a steward, a member, and an outsider. */
async function world(db = sql()) {
  const [owner, steward, member, outsider] = [await person('Owner', db), await person('Steward', db), await person('Member', db), await person('Outsider', db)]
  const ws = await createWorkspace(db, owner.id, `Place ${n}`)
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws.id}, 'admin'), (${member.id}, ${ws.id}, 'member')`
  return { ws, owner, steward, member, outsider }
}
const PERSON = [{ name: 'full name', type: 'string' }, { name: 'age', type: 'number', optional: true }, { name: 'subscribed', type: 'boolean', optional: false }]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const rows = async (table: 'definitions' | 'definition_versions', db = sql()) => Number((await db`SELECT count(*) AS n FROM ${db('orbit.' + table)}`)[0]!.n)

describe('Making a Definition', () => {
  it('makes the Definition and its immutable version 1 together, with a server-issued identity and database times', async () => {
    const { ws, steward } = await world()
    const result = await createDefinition(sql(), steward.id, ws.id, '  Person ', PERSON)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const d = result.definition
    expect(d.id).toMatch(UUID)
    expect(d.name).toBe('Person')
    expect(d.versions).toHaveLength(1)
    // Exactly Orbit's model: optional written only when true, nothing else.
    expect(d.versions[0]).toMatchObject({ version: 1, name: 'Person', fields: [
      { name: 'full name', type: 'string' }, { name: 'age', type: 'number', optional: true }, { name: 'subscribed', type: 'boolean' },
    ] })
    const [stored] = await sql()`SELECT d.created_at = v.created_at AS same, d.created_by, v.created_by AS version_by FROM orbit.definitions d JOIN orbit.definition_versions v ON v.definition_id = d.id WHERE d.id = ${d.id}`
    expect(stored).toEqual({ same: true, created_by: steward.id, version_by: steward.id })
    expect(new Date(d.createdAt).getTime()).toBeLessThanOrEqual(Date.now() + 1000)
  })

  it('keeps required and optional properties apart, and absent is never empty, zero or false', async () => {
    const { ws, owner } = await world()
    const result = await createDefinition(sql(), owner.id, ws.id, 'Answers', [{ name: 'text', type: 'string' }, { name: 'count', type: 'number', optional: true }, { name: 'ok', type: 'boolean', optional: true }])
    if (!result.ok) throw new Error(JSON.stringify(result))
    const { validate } = await import('../shared/features/definitions')
    const v = { id: result.definition.id, version: 1, name: 'Answers', workspaceId: ws.id, fields: result.definition.versions[0]!.fields }
    expect(validate(v, { text: '' })).toEqual([]) // empty text is a value; absent optional ones are fine
    expect(validate(v, { text: 'x', count: 0, ok: false })).toEqual([]) // zero and false are values
    expect(validate(v, { text: 'x', count: null }).map((i) => i.problem)).toEqual(['wrong_type']) // null isn't absence
    expect(validate(v, {}).map((i) => i.problem)).toEqual(['missing']) // required text has no default
  })

  it('makes two Definitions with one name: two identities, never one', async () => {
    const { ws, owner } = await world()
    const a = await createDefinition(sql(), owner.id, ws.id, 'Contact', PERSON)
    const b = await createDefinition(sql(), owner.id, ws.id, 'Contact', PERSON)
    expect(a.ok && b.ok && a.definition.id !== b.definition.id).toBe(true)
    expect((await listDefinitions(sql(), owner.id, ws.id))!.definitions.filter((d) => d.name === 'Contact')).toHaveLength(2)
  })

  it('refuses an unsound model or a malformed request, all its problems at once, and makes nothing', async () => {
    const { ws, owner } = await world()
    const before = await rows('definitions')
    const cases: [unknown, unknown, string, string[]][] = [
      ['', PERSON, 'invalid_name', ['Give it a name, such as Person or Invoice.']],
      [42, PERSON, 'invalid_name', ['Give it a name, such as Person or Invoice.']],
      ['x'.repeat(65), PERSON, 'invalid_name', ['Keep its name under 64 characters.']],
      ['Tab\there', PERSON, 'invalid_name', ['That name has characters we can’t use.']],
      ['P', [], 'invalid_fields', ['Add at least one property.']],
      ['P', 'not a list', 'invalid_fields', ['Send its properties as a list.']],
      ['P', [{ name: 'a', type: 'string' }, { name: 'a', type: 'number' }], 'invalid_fields', ['Two properties are called “a”.']],
      ['P', [{ name: 'Email', type: 'string' }, { name: 'email', type: 'string' }], 'invalid_fields', ['“Email” and “email” differ only in capital letters. Use one name, or two clearly different ones.']],
      ['P', [{ name: ' a', type: 'string' }], 'invalid_fields', ['Property names can’t start or end with a space.']],
      ['P', [{ name: '', type: 'string' }], 'invalid_fields', ['Every property needs a name.']],
      ['P', [{ name: 'a', type: 'date' }, { type: 'string' }, 'a', { name: 'b', type: 'string', optional: 'yes' }], 'invalid_fields', [
        'Property 1 needs a type: text, number, yes or no, an object, or another Definition.', 'Property 2 needs a name.', 'Property 3 isn’t a property Orbit understands.', 'Property 4 is either required or optional.',
      ]],
      ['P', [{ name: 'a', type: 'string', id: 'mine' }], 'invalid_fields', ['Property 1 has something properties don’t have: id.']],
      ['P', [{ name: 'contact', type: 'object' }], 'invalid_fields', ['Property 1 is an object, so it needs a list of its own properties.']],
      ['P', [{ name: 'contact', type: 'object', fields: [{ name: 'x', type: 'date' }] }], 'invalid_fields', ['In contact: property 1 needs a type: text, number, yes or no, an object, or another Definition.']],
      ['P', [{ name: 'home', type: 'reference', definition: { id: 'not-an-id', version: 1 } }], 'invalid_fields', ['Property 1 must refer to exactly one version of a Definition.']],
      ['P', [{ name: 'home', type: 'reference', definition: { id: '00000000-0000-4000-8000-000000000000', version: 1, name: 'Address' } }], 'invalid_fields', ['Property 1 must refer to exactly one version of a Definition.']],
      ['P', [{ name: 'a'.repeat(65), type: 'string' }], 'invalid_fields', ['Property 1’s name is longer than 64 characters.']],
      ['P', Array.from({ length: PROPERTIES_MAX + 1 }, (_, i) => ({ name: `p${i}`, type: 'string' })), 'invalid_fields', [`A Definition has at most ${PROPERTIES_MAX} properties, counting those inside objects.`]],
    ]
    for (const [name, fields, reason, problems] of cases) {
      expect(await createDefinition(sql(), owner.id, ws.id, name, fields), JSON.stringify(name).slice(0, 30)).toEqual({ ok: false, reason, problems })
    }
    expect(await rows('definitions')).toBe(before)
  })

  it('accepts names Orbit’s rule allows: internal spaces, dots, any script', async () => {
    expect(parseVersionFields([{ name: 'first name', type: 'string' }, { name: 'a.b', type: 'number' }, { name: 'Straße', type: 'boolean' }])).toEqual({
      fields: [{ name: 'first name', type: 'string' }, { name: 'a.b', type: 'number' }, { name: 'Straße', type: 'boolean' }],
    })
    expect(parseDefinitionName('Kontaktperson · Ägare')).toEqual({ name: 'Kontaktperson · Ägare' })
  })
})

describe('Who may', () => {
  it('lets the owner and stewards make Definitions, not members, and outsiders learn nothing', async () => {
    const { ws, owner, steward, member, outsider } = await world()
    expect((await createDefinition(sql(), owner.id, ws.id, 'A', PERSON)).ok).toBe(true)
    expect((await createDefinition(sql(), steward.id, ws.id, 'B', PERSON)).ok).toBe(true)
    expect(await createDefinition(sql(), member.id, ws.id, 'C', PERSON)).toEqual({ ok: false, reason: 'forbidden' })
    expect(await createDefinition(sql(), outsider.id, ws.id, 'D', PERSON)).toEqual({ ok: false, reason: 'not_found' })
    expect(await createDefinition(sql(), owner.id, '00000000-0000-4000-8000-000000000000', 'E', PERSON)).toEqual({ ok: false, reason: 'not_found' })
    expect(await createDefinition(sql(), owner.id, 'not-a-uuid', 'F', PERSON)).toEqual({ ok: false, reason: 'not_found' })
    expect((await listDefinitions(sql(), owner.id, ws.id))!.definitions.map((d) => d.name)).toEqual(['A', 'B'])
  })

  it('agrees with the operation for every standing: the rule and the statement that writes', async () => {
    const { ws, owner, steward, member } = await world()
    // An owner whose membership role is member still owns: ownership carries the authority.
    const memberOwner = await person('Owner as member')
    const ws2 = await createWorkspace(sql(), memberOwner.id, `Owned ${n}`)
    await sql()`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${memberOwner.id} AND workspace_id = ${ws2.id}`
    const cases: [string, string, Standing][] = [
      [owner.id, ws.id, { userId: owner.id, role: 'admin', owner: true }],
      [memberOwner.id, ws2.id, { userId: memberOwner.id, role: 'member', owner: true }],
      [steward.id, ws.id, { userId: steward.id, role: 'admin', owner: false }],
      [member.id, ws.id, { userId: member.id, role: 'member' as Role, owner: false }],
    ]
    for (const [userId, workspaceId, standing] of cases) {
      const done = await createDefinition(sql(), userId, workspaceId, 'Agree', PERSON)
      expect(done.ok, JSON.stringify(standing)).toBe(mayCreateDefinitions(standing))
      expect((await listDefinitions(sql(), userId, workspaceId))!.mayCreate).toBe(mayCreateDefinitions(standing))
    }
  })

  it('lets every member discover and view the workspace’s Definitions; outsiders get nothing', async () => {
    const { ws, owner, member, outsider } = await world()
    const made = await createDefinition(sql(), owner.id, ws.id, 'Invoice', PERSON)
    if (!made.ok) throw new Error('not made')
    const library = await listDefinitions(sql(), member.id, ws.id)
    expect(library).toEqual({ definitions: [{ id: made.definition.id, name: 'Invoice', description: '', icon: 'definition', color: 'slate', version: 1, properties: 3, createdAt: made.definition.createdAt }], mayCreate: false })
    expect(await getDefinition(sql(), member.id, ws.id, made.definition.id)).toEqual({ ...made.definition, mayCreateVersions: false }) // the same, though only the owner and stewards make versions
    expect(await listDefinitions(sql(), outsider.id, ws.id)).toBeNull()
    expect(await getDefinition(sql(), outsider.id, ws.id, made.definition.id)).toBeNull()
  })
})

describe('Isolation between workspaces', () => {
  it('never shows or reaches another workspace’s Definitions, not even by their id', async () => {
    const a = await world()
    const b = await world()
    const made = await createDefinition(sql(), a.owner.id, a.ws.id, 'Private', PERSON)
    if (!made.ok) throw new Error('not made')
    // b's owner, in b: nothing of a's
    expect((await listDefinitions(sql(), b.owner.id, b.ws.id))!.definitions).toEqual([])
    // asking for a's Definition through b, where they belong: not found
    expect(await getDefinition(sql(), b.owner.id, b.ws.id, made.definition.id)).toBeNull()
    // and through a, where they don't
    expect(await getDefinition(sql(), b.owner.id, a.ws.id, made.definition.id)).toBeNull()
    expect(await getDefinition(sql(), a.owner.id, a.ws.id, 'not-a-uuid')).toBeNull()
  })

  it('can’t file a version under another workspace’s Definition, whoever writes', async () => {
    const a = await world(root.sql)
    const b = await world(root.sql)
    const made = await createDefinition(root.sql, a.owner.id, a.ws.id, 'Mine', PERSON)
    if (!made.ok) throw new Error('not made')
    await expect(root.sql`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by)
      VALUES (${made.definition.id}, ${b.ws.id}, 2, 'Mine', '[{"name":"x","type":"string"}]', ${b.owner.id})`).rejects.toThrow(/definition_versions_definition|foreign key/)
  })
})

describe('What the database holds, whoever writes', () => {
  it('never changes or deletes a version, not even as the superuser', async () => {
    const { ws, owner } = await world(root.sql)
    const made = await createDefinition(root.sql, owner.id, ws.id, 'Fixed', PERSON)
    if (!made.ok) throw new Error('not made')
    const id = made.definition.id
    await expect(root.sql`UPDATE orbit.definition_versions SET name = 'Other' WHERE definition_id = ${id}`).rejects.toThrow(/is published: it can’t be changed or deleted|can't be changed/)
    await expect(root.sql`UPDATE orbit.definition_versions SET fields = '[{"name":"x","type":"string"}]' WHERE definition_id = ${id}`).rejects.toThrow(/published/)
    await expect(root.sql`DELETE FROM orbit.definition_versions WHERE definition_id = ${id}`).rejects.toThrow(/published/)
    expect(await getDefinition(root.sql, owner.id, ws.id, id)).toEqual(made.definition)
  })

  it('numbers versions 1, 2, 3 with no gap or repeat, and version 1 under the Definition’s name', async () => {
    const { ws, owner } = await world(root.sql)
    const made = await createDefinition(root.sql, owner.id, ws.id, 'Numbered', PERSON)
    if (!made.ok) throw new Error('not made')
    const id = made.definition.id
    const add = (version: number, name = 'Numbered') => root.sql`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by)
      VALUES (${id}, ${ws.id}, ${version}, ${name}, '[{"name":"x","type":"string"}]', ${owner.id})`
    await expect(add(1)).rejects.toThrow(/next version is 2|duplicate key/)
    await expect(add(3)).rejects.toThrow(/can.t have version 3 now: the next version is 2/)
    await add(2)
    await expect(add(2)).rejects.toThrow(/next version is 3|duplicate key/)
    // Version 1 of a new Definition must carry its name.
    await expect(root.sql.begin(async (tx) => {
      const [d] = await tx`INSERT INTO orbit.definitions (workspace_id, name, created_by) VALUES (${ws.id}, 'Named', ${owner.id}) RETURNING id`
      await tx`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by) VALUES (${d!.id}, ${ws.id}, 1, 'Other', '[{"name":"x","type":"string"}]', ${owner.id})`
    })).rejects.toThrow(/must be published under the name it was made with/)
  })

  it('never keeps a Definition without its version 1: both land together or not at all', async () => {
    const { ws, owner } = await world(root.sql)
    const before = await rows('definitions', root.sql)
    await expect(root.sql.begin(async (tx) => {
      await tx`INSERT INTO orbit.definitions (workspace_id, name, created_by) VALUES (${ws.id}, 'Orphan', ${owner.id})`
    })).rejects.toThrow(/was made without its first version/)
    expect(await rows('definitions', root.sql)).toBe(before)
    // And when version 1 can't be made, the Definition goes too.
    await expect(root.sql.begin(async (tx) => {
      const [d] = await tx`INSERT INTO orbit.definitions (workspace_id, name, created_by) VALUES (${ws.id}, 'Half', ${owner.id}) RETURNING id`
      await tx`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by) VALUES (${d!.id}, ${ws.id}, 1, 'Half', '{}', ${owner.id})`
    })).rejects.toThrow(/definition_versions_fields/)
    expect(await rows('definitions', root.sql)).toBe(before)
  })

  it('checks names and properties are stored sensibly: trimmed names of 1 to 64 characters, a non-empty list', async () => {
    const { ws, owner } = await world(root.sql)
    for (const name of ['', ' padded', 'x'.repeat(65)]) {
      await expect(root.sql`INSERT INTO orbit.definitions (workspace_id, name, created_by) VALUES (${ws.id}, ${name}, ${owner.id})`).rejects.toThrow(/definitions_name/)
    }
  })
})

describe('Least privilege: what orbit_app may do', () => {
  it('reads, creates and (since 011) changes metadata, but can’t choose an identity or a time, move or reassign one, change a version or delete', async () => {
    const { ws, owner } = await world()
    const made = await createDefinition(sql(), owner.id, ws.id, 'Granted', PERSON)
    if (!made.ok) throw new Error('not made')
    const id = made.definition.id
    const denied = /permission denied/
    await expect(sql()`INSERT INTO orbit.definitions (id, workspace_id, name, created_by) VALUES (gen_random_uuid(), ${ws.id}, 'Mine', ${owner.id})`).rejects.toThrow(denied)
    await expect(sql()`INSERT INTO orbit.definitions (workspace_id, name, created_by, created_at) VALUES (${ws.id}, 'Then', ${owner.id}, '2000-01-01')`).rejects.toThrow(denied)
    await expect(sql()`UPDATE orbit.definitions SET created_by = ${owner.id}, created_at = now() WHERE id = ${id}`).rejects.toThrow(denied)
    await expect(sql()`DELETE FROM orbit.definitions WHERE id = ${id}`).rejects.toThrow(denied)
    await expect(sql()`UPDATE orbit.definition_versions SET name = 'Renamed' WHERE definition_id = ${id}`).rejects.toThrow(denied)
    await expect(sql()`DELETE FROM orbit.definition_versions WHERE definition_id = ${id}`).rejects.toThrow(denied)
    await expect(sql()`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by, created_at) VALUES (${id}, ${ws.id}, 2, 'Granted', '[{"name":"x","type":"string"}]', ${owner.id}, now())`).rejects.toThrow(denied)
    expect(await getDefinition(sql(), owner.id, ws.id, id)).toEqual(made.definition)
  })
})

describe('Listing', () => {
  it('lists alphabetically by name, each with its latest version and how many properties it has, and persists', async () => {
    const { ws, owner, member } = await world()
    await createDefinition(sql(), owner.id, ws.id, 'invoice', [{ name: 'total', type: 'number' }])
    await createDefinition(sql(), owner.id, ws.id, 'Address', PERSON)
    const library = await listDefinitions(sql(), member.id, ws.id)
    expect(library!.definitions.map((d) => [d.name, d.version, d.properties])).toEqual([['Address', 1, 3], ['invoice', 1, 1]])
    // Another session, the same truth: it's in the database, not anyone's memory.
    expect(await listDefinitions(sql(), owner.id, ws.id)).toEqual({ ...library, mayCreate: true })
  })

  it('is empty, truthfully, for a workspace with none', async () => {
    const { ws, member } = await world()
    expect(await listDefinitions(sql(), member.id, ws.id)).toEqual({ definitions: [], mayCreate: false })
  })
})
