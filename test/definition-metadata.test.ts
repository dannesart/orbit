// A Definition's metadata (migration 011, server/utils/definitions.ts): its current name, optional
// description, icon and colour. Existing Definitions get a valid neutral default without anyone doing
// anything; what's accepted is Orbit's own identifiers and limits; who may change it, and isolation;
// and above all that changing it never makes, changes or reaches anything about a version: identity,
// versions, the name each was published with, references to it and from it all stay exactly as they were.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import {
  createDefinition, createDefinitionVersion, getDefinition, listCatalogue, listDefinitions, parseMetadata, updateDefinitionMetadata,
} from '../server/utils/definitions'
import { createWorkspace } from '../server/utils/workspaces'
import { DEFAULT_APPEARANCE, DEFINITION_COLORS, DEFINITION_ICONS, appearanceOf } from '../shared/features/definitionAppearance'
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
  const [owner, steward, member, outsider] = [await person('Owner', db), await person('Steward', db), await person('Member', db), await person('Outsider', db)]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${member.id}, ${ws}, 'member')`
  const make = async (name: string, fields: unknown, about = {}) => {
    const r = await createDefinition(db, owner.id, ws, name, fields, about)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.definition
  }
  const update = (who: { id: string }, id: string, change: Partial<Record<'name' | 'description' | 'icon' | 'color', unknown>>, workspace = ws) =>
    updateDefinitionMetadata(db, who.id, workspace, id, { name: 'Person', description: '', icon: 'definition', color: 'slate', ...change })
  return { ws, owner, steward, member, outsider, make, update }
}
const FIELDS = [{ name: 'email', type: 'string' }]
/** Every stored fact about versions and references in a workspace, exactly. */
const versionFacts = async (ws: string, db = sql()) => ({
  versions: await db`SELECT definition_id, version, name, fields, created_by, created_at FROM orbit.definition_versions WHERE workspace_id = ${ws} ORDER BY definition_id, version`,
  references: await db`SELECT definition_id, version, referenced_definition_id, referenced_version FROM orbit.definition_version_references WHERE workspace_id = ${ws} ORDER BY 1, 2, 3, 4`,
  identities: await db`SELECT id, workspace_id, created_by, created_at FROM orbit.definitions WHERE workspace_id = ${ws} ORDER BY id`,
})

describe('Existing Definitions', () => {
  it('get a valid, neutral appearance and no description from migration 011, with nothing else changed', async () => {
    const old = await startTestDatabase({ upTo: '010_definition_references.sql' })
    try {
      const db = old.sql
      const u = (await upsertAccount(db, 'auth-old', 'old@example.com')).id
      const ws = (await createWorkspace(db, u, 'Old')).id
      const id = await db.begin(async (tx) => {
        const [d] = await tx<{ id: string }[]>`INSERT INTO orbit.definitions (workspace_id, name, created_by) VALUES (${ws}, 'Person', ${u}) RETURNING id`
        await tx`INSERT INTO orbit.definition_versions (definition_id, workspace_id, version, name, fields, created_by) VALUES (${d!.id}, ${ws}, 1, 'Person', ${tx.json(FIELDS)}, ${u})`
        return d!.id
      })
      const before = await versionFacts(ws, db)
      expect(await migrate(db)).toEqual(['011_definition_metadata.sql', '012_workflows.sql', '013_assistant_connections.sql', '014_workspace_assistant_authority.sql', '015_workspace_participation.sql', '016_read_features_capability.sql', '017_knowledge.sql', '018_read_knowledge_capability.sql', '019_mappings.sql', '020_executions.sql', '021_knowledge_appearance.sql', '022_workflow_input.sql', '023_test_cases.sql', '024_test_runs.sql', '025_read_workflows_capability.sql', '026_test_case_suggestions.sql', '027_knowledge_suggestions.sql', '028_workflow_saves.sql'])
      const [row] = await db`SELECT name, description, icon, color FROM orbit.definitions WHERE id = ${id}`
      expect(row).toEqual({ name: 'Person', description: '', icon: 'definition', color: 'slate' })
      expect(await versionFacts(ws, db)).toEqual(before)
    } finally {
      await old.close()
    }
  }, 30_000) // its own database, built as it was before 011

  it('made without metadata are described by none and look like the default everywhere they’re read', async () => {
    const w = await world()
    const d = await w.make('Plain', FIELDS)
    expect({ description: d.description, icon: d.icon, color: d.color }).toEqual({ description: '', ...DEFAULT_APPEARANCE })
    expect((await listDefinitions(sql(), w.member.id, w.ws))!.definitions[0]).toMatchObject({ description: '', icon: 'definition', color: 'slate' })
    expect((await listCatalogue(sql(), w.member.id, w.ws))!.definitions[0]).toMatchObject({ description: '', icon: 'definition', color: 'slate' })
  })
})

describe('What metadata may be', () => {
  it('accepts Orbit’s own icons and colours, a trimmed description, and nothing else', () => {
    expect(parseMetadata({ name: ' Person ', description: '  Someone.\nTwo lines. ', icon: 'person', color: 'purple' }))
      .toEqual({ ok: true, value: { name: 'Person', description: 'Someone.\nTwo lines.', icon: 'person', color: 'purple' } })
    for (const icon of DEFINITION_ICONS) expect(parseMetadata({ name: 'P', icon }).ok).toBe(true)
    for (const color of DEFINITION_COLORS) expect(parseMetadata({ name: 'P', color }).ok).toBe(true)
    const refused: [Record<string, unknown>, string][] = [
      [{ icon: '<svg onload=alert(1)>' }, 'Choose one of Orbit’s 56 icons.'],
      [{ icon: 'rocket' }, 'Choose one of Orbit’s 56 icons.'],
      [{ color: '#ff00ff' }, 'Choose one of Orbit’s 8 colours.'],
      [{ color: 'teal' }, 'Choose one of Orbit’s 8 colours.'],
      [{ description: 'x'.repeat(281) }, 'Keep its description under 280 characters.'],
      [{ description: 'tab\there' }, 'That description has characters we can’t use.'],
      [{ description: 42 }, 'A description is text.'],
    ]
    for (const [change, words] of refused) expect(parseMetadata({ name: 'P', ...change }), JSON.stringify(change)).toEqual({ ok: false, reason: 'invalid_metadata', problems: [words] })
    expect(parseMetadata({ name: '  ' })).toMatchObject({ ok: false, reason: 'invalid_name' })
    expect(parseMetadata({ name: 'P', description: 'x'.repeat(280) }).ok).toBe(true)
  })

  it('makes a Definition with its metadata and version 1 together, or nothing at all', async () => {
    const w = await world()
    const d = await w.make('Invoice', FIELDS, { description: 'A bill.', icon: 'receipt', color: 'orange' })
    expect(d).toMatchObject({ name: 'Invoice', description: 'A bill.', icon: 'receipt', color: 'orange', versions: [{ version: 1, name: 'Invoice' }] })
    const before = await sql()`SELECT count(*)::int AS n FROM orbit.definitions WHERE workspace_id = ${w.ws}`
    expect(await createDefinition(sql(), w.owner.id, w.ws, 'Bad', FIELDS, { icon: 'nope' })).toMatchObject({ ok: false, reason: 'invalid_metadata' })
    expect(await sql()`SELECT count(*)::int AS n FROM orbit.definitions WHERE workspace_id = ${w.ws}`).toEqual(before)
  })

  it('holds the database to identifiers and limits, whoever writes', async () => {
    const db = root.sql
    const w = await world(db)
    const d = await w.make('Person', FIELDS)
    await expect(db`UPDATE orbit.definitions SET icon = '<svg/>' WHERE id = ${d.id}`).rejects.toThrow(/definitions_icon/)
    await expect(db`UPDATE orbit.definitions SET color = 'Red Bold' WHERE id = ${d.id}`).rejects.toThrow(/definitions_color/)
    await expect(db`UPDATE orbit.definitions SET description = ${'x'.repeat(281)} WHERE id = ${d.id}`).rejects.toThrow(/definitions_description/)
    await expect(db`UPDATE orbit.definitions SET description = ' padded ' WHERE id = ${d.id}`).rejects.toThrow(/definitions_description/)
    // An identifier the database allows but Orbit doesn't know (say, from a newer Orbit) shows as the default.
    await db`UPDATE orbit.definitions SET icon = 'future-icon', color = 'future' WHERE id = ${d.id}`
    expect(await getDefinition(db, w.owner.id, w.ws, d.id)).toMatchObject(DEFAULT_APPEARANCE)
    expect(appearanceOf({ icon: 'future-icon', color: 'pink' })).toEqual({ icon: 'definition', color: 'pink' })
  })
})

describe('Changing metadata', () => {
  it('changes the name, description and appearance, and nothing about any version, reference or identity', async () => {
    const w = await world()
    const address = await w.make('Address', [{ name: 'street', type: 'string' }])
    const person = await w.make('Person', [{ name: 'home', type: 'reference', definition: { id: address.id, version: 1 } }])
    const before = await versionFacts(w.ws)
    const r = await w.update(w.steward, address.id, { name: 'Postal address', description: 'Where post reaches someone.', icon: 'pin', color: 'green' })
    expect(r).toMatchObject({ ok: true, definition: { id: address.id, name: 'Postal address', description: 'Where post reaches someone.', icon: 'pin', color: 'green' } })
    if (!r.ok) return
    expect(r.definition.versions).toEqual(address.versions) // the very versions, the name each was published with included
    expect(r.definition.versions[0]!.name).toBe('Address')
    expect(await versionFacts(w.ws)).toEqual(before) // no version made, touched or re-pointed; identities as they were
    // The reference to it is exactly as pinned, and still resolves (a next version of Person builds on it).
    const next = await createDefinitionVersion(sql(), w.owner.id, w.ws, person.id, 1, [{ name: 'home', type: 'reference', definition: { id: address.id, version: 1 } }, { name: 'note', type: 'string' }])
    expect(next.ok).toBe(true)
    const catalogue = (await listCatalogue(sql(), w.member.id, w.ws))!
    expect(catalogue.definitions.find((d) => d.id === address.id)).toMatchObject({ name: 'Postal address', icon: 'pin', versions: [{ version: 1, name: 'Address' }] })
  })

  it('publishes later versions under the current name; earlier ones keep theirs', async () => {
    const w = await world()
    const d = await w.make('Contact', FIELDS)
    expect((await w.update(w.owner, d.id, { name: 'Person' })).ok).toBe(true)
    const next = await createDefinitionVersion(sql(), w.owner.id, w.ws, d.id, 1, [...FIELDS, { name: 'phone', type: 'string' }])
    if (!next.ok) throw new Error(JSON.stringify(next))
    expect(next.definition.versions.map((v) => v.name)).toEqual(['Contact', 'Person'])
  })

  it('is for the owner and stewards; members are refused; outsiders and other workspaces learn nothing', async () => {
    const w = await world()
    const other = await world()
    const d = await w.make('Person', FIELDS)
    expect(await w.update(w.member, d.id, { icon: 'star' })).toEqual({ ok: false, reason: 'forbidden' })
    expect(await w.update(w.outsider, d.id, { icon: 'star' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await other.update(other.owner, d.id, { icon: 'star' })).toEqual({ ok: false, reason: 'not_found' }) // through their own workspace
    expect(await other.update(other.owner, d.id, { icon: 'star' }, w.ws)).toEqual({ ok: false, reason: 'not_found' }) // through this one
    expect(await w.update(w.owner, '00000000-0000-4000-8000-000000000000', {})).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.update(w.owner, 'not-a-uuid', {})).toEqual({ ok: false, reason: 'not_found' })
    expect((await getDefinition(sql(), w.member.id, w.ws, d.id))!.icon).toBe('definition')
    expect((await w.update(w.steward, d.id, { icon: 'star' })).ok).toBe(true)
  })

  it('checks authority where it writes: a steward demoted before the change is refused', async () => {
    const w = await world()
    const d = await w.make('Person', FIELDS)
    await sql()`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    expect(await w.update(w.steward, d.id, { color: 'blue' })).toEqual({ ok: false, reason: 'forbidden' })
  })

  it('takes all four together: a missing description never quietly becomes none', async () => {
    const w = await world()
    const d = await w.make('Person', FIELDS, { description: 'Kept.' })
    expect(await updateDefinitionMetadata(sql(), w.owner.id, w.ws, d.id, { name: 'Person', description: undefined, icon: 'person', color: 'pink' }))
      .toEqual({ ok: false, reason: 'invalid_metadata', problems: ['Send its name, description, icon and colour together.'] })
    expect((await getDefinition(sql(), w.owner.id, w.ws, d.id))!.description).toBe('Kept.')
  })

  it('gives orbit_app no way to change a Definition’s identity, workspace, creator or creation time', async () => {
    const w = await world()
    const other = await world()
    const d = await w.make('Person', FIELDS)
    for (const change of [sql()`UPDATE orbit.definitions SET workspace_id = ${other.ws} WHERE id = ${d.id}`, sql()`UPDATE orbit.definitions SET created_by = ${w.member.id} WHERE id = ${d.id}`, sql()`UPDATE orbit.definitions SET created_at = now() WHERE id = ${d.id}`, sql()`UPDATE orbit.definitions SET id = gen_random_uuid() WHERE id = ${d.id}`]) {
      await expect(change).rejects.toThrow(/permission denied/)
    }
    await expect(sql()`DELETE FROM orbit.definitions WHERE id = ${d.id}`).rejects.toThrow(/permission denied/)
  })
})
