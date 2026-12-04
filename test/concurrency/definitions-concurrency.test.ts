// Making Definitions as truly concurrent PostgreSQL transactions (npm run test:concurrency; not part
// of npm test). The operation under test is Orbit's real domain function (createDefinition), each
// in its own session as orbit_app; a controlling session ("X") holds specific row locks to force
// each order, and pg_stat_activity proves who waits for whom, so every scenario is reproducible
// rather than timing-dependent.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createDefinition } from '../../server/utils/definitions'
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
