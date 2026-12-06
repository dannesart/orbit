// Making Definitions as truly concurrent PostgreSQL transactions (npm run test:concurrency; not part
// of npm test). The operation under test is Orbit's real domain function (createDefinition), each
// in its own session as orbit_app; a controlling session ("X") holds specific row locks to force
// each order, and pg_stat_activity proves who waits for whom, so every scenario is reproducible
// rather than timing-dependent.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createDefinition, createDefinitionVersion, updateDefinitionMetadata } from '../../server/utils/definitions'
import { type Session, startPostgres } from './postgres'

let pg: Awaited<ReturnType<typeof startPostgres>>
let C: Session // creating
let C2: Session // creating, a second time
let D: Session // demoting (the owner's role change, as orbit_app)
let X: Session // controlling: holds row locks to force an order (superuser)
beforeAll(async () => {
  pg = await startPostgres()
  ;[C, C2, D] = await Promise.all([pg.session('create'), pg.session('create again'), pg.session('demote')])
  X = await pg.session('control', { superuser: true })
})
afterAll(() => pg?.stop())

let k = 0
/** A fresh workspace (as superuser): owner O and steward S. */
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email) VALUES (${name + k}, ${`${name}${k}@example.com`}) RETURNING id`)[0]!
  const [O, S] = [await user('owner'), await user('steward')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O.id}, ${O.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O.id}, ${w!.id}, 'admin'), (${S.id}, ${w!.id}, 'admin')`
    return w!.id
  })
  const definitions = async () => (await db<{ name: string; created_by: string }[]>`SELECT name, created_by FROM orbit.definitions WHERE workspace_id = ${ws} ORDER BY created_at`)
  return { O, S, ws, definitions }
}
/** X takes a row lock on one row, in its own open transaction, until released. */
async function hold(table: 'users' | 'memberships', id: string, mode = 'FOR UPDATE') {
  await X.sql`BEGIN`
  await X.sql.unsafe(`SELECT 1 FROM orbit.${table} WHERE id = $1 ${mode}`, [id])
}
const release = () => X.sql`ROLLBACK`
const FIELDS = [{ name: 'name', type: 'string' }]

afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting: no stuck or deadlocked sessions

describe('a steward’s role changing while they make a Definition', () => {
  it('making it first: the demotion waits until the Definition and its version 1 are committed', async () => {
    const w = await world()
    await hold('users', w.S.id) // pauses the creation at its insert, after it has locked the steward's standing

    const creating = createDefinition(C.sql, w.S.id, w.ws, 'Invoice', FIELDS)
    await pg.waitsFor(C, X)
    // A query runs only once asked to (execute), so it's started here, and waits.
    const demoting = D.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.S.id} AND workspace_id = ${w.ws}`.execute()
    await pg.waitsFor(D, C) // the standing the creation relied on can't change under it
    await release()

    expect((await creating).ok).toBe(true)
    await demoting
    expect(await w.definitions()).toEqual([{ name: 'Invoice', created_by: w.S.id }])
  })

  it('demotion first: the creation waits for it, then finds a member, who may not', async () => {
    const w = await world()
    await D.sql`BEGIN`
    await D.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.S.id} AND workspace_id = ${w.ws}`

    const creating = createDefinition(C.sql, w.S.id, w.ws, 'Invoice', FIELDS)
    await pg.waitsFor(C, D)
    await D.sql`COMMIT`

    expect(await creating).toEqual({ ok: false, reason: 'forbidden' })
    expect(await w.definitions()).toEqual([])
  })
})

describe('two Definitions at once', () => {
  it('with one name: two identities, each with its own version 1', async () => {
    const w = await world()
    const [a, b] = await Promise.all([createDefinition(C.sql, w.O.id, w.ws, 'Contact', FIELDS), createDefinition(C2.sql, w.S.id, w.ws, 'Contact', FIELDS)])
    expect(a.ok && b.ok && a.definition.id !== b.definition.id).toBe(true)
    const [count] = await pg.admin<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.definition_versions WHERE workspace_id = ${w.ws} AND version = 1`
    expect(count!.n).toBe(2)
  })
})

describe('the next version, twice at once', () => {
  it('can’t be made twice, and nothing skips ahead of an uncommitted one', async () => {
    const w = await world()
    const made = await createDefinition(C.sql, w.O.id, w.ws, 'Numbered', FIELDS)
    if (!made.ok) throw new Error('not made')
    const id = made.definition.id
    const next = (s: Session, version: number) => s.sql`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by)
      VALUES (${id}, ${w.ws}, ${version}, 'Numbered', '[{"name":"x","type":"string"}]', ${w.O.id})`

    await C.sql`BEGIN`
    await next(C, 2)
    // Another session can't skip to 3 over the uncommitted 2: for it, the next version is still 2.
    await expect(next(C2, 3)).rejects.toThrow(/next version is 2/)
    const second = next(C2, 2).execute()
    await pg.waitsFor(C2, C)
    await C.sql`COMMIT`
    await expect(second).rejects.toThrow(/duplicate key|definition_versions_pkey/)

    const versions = await pg.admin<{ version: number }[]>`SELECT version FROM orbit.definition_versions WHERE definition_id = ${id} ORDER BY version`
    expect(versions.map((v) => v.version)).toEqual([1, 2])
  })
})

describe('publishing a next version, as Orbit does, at once', () => {
  /** A Definition made by the owner, at version 1; `versions()` is what's stored. */
  async function definition(w: Awaited<ReturnType<typeof world>>) {
    const made = await createDefinition(pg.admin, w.O.id, w.ws, 'Contact', FIELDS)
    if (!made.ok) throw new Error('not made')
    const id = made.definition.id
    const versions = async () => (await pg.admin<{ version: number; fields: { name: string }[]; created_by: string }[]>`
      SELECT version, fields, created_by FROM orbit.definition_versions WHERE definition_id = ${id} ORDER BY version`)
    return { id, versions }
  }
  const ADD = (name: string) => [...FIELDS, { name, type: 'string' }]

  it('two drafts from the same version: the first publishes version 2, the second is refused as stale and publishes nothing', async () => {
    const w = await world()
    const d = await definition(w)
    await hold('users', w.S.id) // pauses the steward's publish at its insert: version 2 taken, not yet committed

    const first = createDefinitionVersion(C.sql, w.S.id, w.ws, d.id, 1, ADD('phone'))
    await pg.waitsFor(C, X)
    const second = createDefinitionVersion(C2.sql, w.O.id, w.ws, d.id, 1, ADD('fax'))
    await pg.waitsFor(C2, C) // it read version 1 as the latest too, and waits on the same version 2
    await release()

    expect((await first).ok).toBe(true)
    expect(await second).toEqual({ ok: false, reason: 'stale', latest: 2, problems: [expect.stringContaining('Version 2 was published while you were editing')] })
    const stored = await d.versions()
    expect(stored.map((v) => [v.version, v.fields.at(-1)!.name, v.created_by])).toEqual([[1, 'name', w.O.id], [2, 'phone', w.S.id]])
  })

  it('a draft whose publish starts while another commits: it reads the newer version and is refused as stale', async () => {
    const w = await world()
    const d = await definition(w)
    await hold('memberships', (await pg.admin<{ id: string }[]>`SELECT id FROM orbit.memberships WHERE user_id = ${w.O.id} AND workspace_id = ${w.ws}`)[0]!.id)

    const late = createDefinitionVersion(C2.sql, w.O.id, w.ws, d.id, 1, ADD('fax')) // waits at its standing
    await pg.waitsFor(C2, X)
    expect((await createDefinitionVersion(C.sql, w.S.id, w.ws, d.id, 1, ADD('phone'))).ok).toBe(true)
    await release()

    expect(await late).toMatchObject({ ok: false, reason: 'stale', latest: 2 })
    expect((await d.versions()).map((v) => v.version)).toEqual([1, 2])
  })

  it('many drafts from version 1 at once: exactly one version 2, every other refused as stale', async () => {
    const w = await world()
    const d = await definition(w)
    const sessions = [C, C2, D]
    const results = await Promise.all(sessions.map((s, i) => createDefinitionVersion(s.sql, i % 2 ? w.O.id : w.S.id, w.ws, d.id, 1, ADD(`p${i}`))))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok).map((r) => (r as { reason: string }).reason)).toEqual(['stale', 'stale'])
    expect((await d.versions()).map((v) => v.version)).toEqual([1, 2])
  })

  it('publishing first: a steward’s demotion waits until version 2 is committed', async () => {
    const w = await world()
    const d = await definition(w)
    await hold('users', w.S.id)

    const publishing = createDefinitionVersion(C.sql, w.S.id, w.ws, d.id, 1, ADD('phone'))
    await pg.waitsFor(C, X)
    const demoting = D.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.S.id} AND workspace_id = ${w.ws}`.execute()
    await pg.waitsFor(D, C)
    await release()

    expect((await publishing).ok).toBe(true)
    await demoting
    expect((await d.versions()).map((v) => v.version)).toEqual([1, 2])
  })

  it('demotion first: the publish waits for it, then finds a member, who may not', async () => {
    const w = await world()
    const d = await definition(w)
    await D.sql`BEGIN`
    await D.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.S.id} AND workspace_id = ${w.ws}`

    const publishing = createDefinitionVersion(C.sql, w.S.id, w.ws, d.id, 1, ADD('phone'))
    await pg.waitsFor(C, D)
    await D.sql`COMMIT`

    expect(await publishing).toEqual({ ok: false, reason: 'forbidden' })
    expect((await d.versions()).map((v) => v.version)).toEqual([1])
  })
})

describe('composed versions, at once', () => {
  const ADDRESS = [{ name: 'street', type: 'string' }, { name: 'city', type: 'string' }]
  const referencesOf = async (id: string) => (await pg.admin<{ version: number; to: string; toVersion: number }[]>`
    SELECT version, referenced_definition_id AS to, referenced_version AS "toVersion" FROM orbit.definition_version_references
    WHERE definition_id = ${id} ORDER BY version`).map((r) => [r.version, r.to, r.toVersion])

  it('a consumer published while its referenced Definition gets a newer version: both commit, the consumer keeps its exact version', async () => {
    const w = await world()
    const address = await createDefinition(pg.admin, w.O.id, w.ws, 'Address', ADDRESS)
    if (!address.ok) throw new Error('not made')
    await hold('users', w.S.id) // pauses the steward's Person at its insert, after its references resolved

    const person = createDefinition(C.sql, w.S.id, w.ws, 'Person', [{ name: 'home', type: 'reference', definition: { id: address.definition.id, version: 1 } }])
    await pg.waitsFor(C, X)
    // Meanwhile, Address v2 is published and committed.
    expect((await createDefinitionVersion(C2.sql, w.O.id, w.ws, address.definition.id, 1, [...ADDRESS, { name: 'postcode', type: 'string' }])).ok).toBe(true)
    await release()

    const made = await person
    if (!made.ok) throw new Error(JSON.stringify(made))
    expect(made.definition.versions[0]!.fields[0]).toEqual({ name: 'home', type: 'reference', definition: { id: address.definition.id, version: 1 } })
    expect(await referencesOf(made.definition.id)).toEqual([[1, address.definition.id, 1]])
  })

  it('two composed drafts from the same version: one publishes version 2 with its references, the other is stale and leaves none', async () => {
    const w = await world()
    const address = await createDefinition(pg.admin, w.O.id, w.ws, 'Address', ADDRESS)
    const phone = await createDefinition(pg.admin, w.O.id, w.ws, 'Phone', [{ name: 'number', type: 'string' }])
    const person = await createDefinition(pg.admin, w.O.id, w.ws, 'Person', [{ name: 'email', type: 'string' }])
    if (!address.ok || !phone.ok || !person.ok) throw new Error('not made')
    const id = person.definition.id
    await hold('users', w.S.id)

    const first = createDefinitionVersion(C.sql, w.S.id, w.ws, id, 1, [{ name: 'email', type: 'string' }, { name: 'home', type: 'reference', definition: { id: address.definition.id, version: 1 } }])
    await pg.waitsFor(C, X)
    const second = createDefinitionVersion(C2.sql, w.O.id, w.ws, id, 1, [{ name: 'email', type: 'string' }, { name: 'mobile', type: 'reference', definition: { id: phone.definition.id, version: 1 } }])
    await pg.waitsFor(C2, C)
    await release()

    expect((await first).ok).toBe(true)
    expect(await second).toMatchObject({ ok: false, reason: 'stale', latest: 2 })
    expect(await referencesOf(id)).toEqual([[2, address.definition.id, 1]])
  })
})

describe('metadata, at once with versions and roles', () => {
  const ABOUT = { name: 'Person', description: 'Someone.', icon: 'person', color: 'purple' }

  it('a rename while a version is published: both commit; earlier versions keep their names, and nothing is lost', async () => {
    const w = await world()
    const made = await createDefinition(pg.admin, w.O.id, w.ws, 'Contact', FIELDS)
    if (!made.ok) throw new Error('not made')
    const id = made.definition.id
    await hold('users', w.S.id) // pauses the steward's publish at its insert, after it read the current name

    const publishing = createDefinitionVersion(C.sql, w.S.id, w.ws, id, 1, [...FIELDS, { name: 'phone', type: 'string' }])
    await pg.waitsFor(C, X)
    const renamed = await updateDefinitionMetadata(C2.sql, w.O.id, w.ws, id, ABOUT)
    expect(renamed.ok).toBe(true)
    await release()

    const published = await publishing
    if (!published.ok) throw new Error(JSON.stringify(published))
    const [row] = await pg.admin<{ name: string; icon: string }[]>`SELECT name, icon FROM orbit.definitions WHERE id = ${id}`
    expect(row).toEqual({ name: 'Person', icon: 'person' })
    const versions = await pg.admin<{ version: number; name: string }[]>`SELECT version, name FROM orbit.definition_versions WHERE definition_id = ${id} ORDER BY version`
    expect(versions.map((v) => v.version)).toEqual([1, 2])
    expect(versions[0]!.name).toBe('Contact') // version 1 keeps the name it was published with
  })

  it('demotion first: the metadata change waits for it, then finds a member, who may not', async () => {
    const w = await world()
    const made = await createDefinition(pg.admin, w.O.id, w.ws, 'Contact', FIELDS)
    if (!made.ok) throw new Error('not made')
    await D.sql`BEGIN`
    await D.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.S.id} AND workspace_id = ${w.ws}`

    const changing = updateDefinitionMetadata(C.sql, w.S.id, w.ws, made.definition.id, ABOUT)
    await pg.waitsFor(C, D)
    await D.sql`COMMIT`

    expect(await changing).toEqual({ ok: false, reason: 'forbidden' })
    const [row] = await pg.admin<{ name: string }[]>`SELECT name FROM orbit.definitions WHERE id = ${made.definition.id}`
    expect(row!.name).toBe('Contact')
  })
})
