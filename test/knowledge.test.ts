// Knowledge (migration 017, server/utils/knowledge.ts, shared/features/knowledge.ts): a permanent
// identity and immutable revisions, the first made with it. What a revision may hold, who may read and
// write, workspace isolation, attribution, meaningful and unchanged saves, stale saves, search, and
// what the database itself holds whatever code writes: identities and times its own, revisions in
// sequence, never for nothing, never changed or deleted. Run as orbit_app, as the server runs.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import { mayEditKnowledge } from '../server/utils/authority'
import {
  createKnowledgeDocument, excerptOf, getKnowledgeDocument, listKnowledge, parseSearch, saveKnowledgeRevision,
} from '../server/utils/knowledge'
import { createWorkspace } from '../server/utils/workspaces'
import { KNOWLEDGE_CONTENT_MAX, parseKnowledgeContent, sameKnowledge } from '../shared/features/knowledge'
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
  const [owner, steward, member, outsider] = [await person('Olive', db), await person('Sam', db), await person('Alex', db), await person('Stan', db)]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${member.id}, ${ws}, 'member')`
  const write = async (who: { id: string }, title = 'How we onboard', content = '# Onboarding\n\nWe start with a welcome.', description = 'From offer to first day') => {
    const r = await createKnowledgeDocument(db, who.id, ws, { title, description, content })
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.document
  }
  const save = (who: { id: string }, id: string, change: Partial<Record<'basedOn' | 'title' | 'description' | 'content', unknown>> = {}, workspace = ws) =>
    saveKnowledgeRevision(db, who.id, workspace, id, { basedOn: 1, title: 'How we onboard', description: 'From offer to first day', content: '# Onboarding\n\nWe start with a welcome.', ...change })
  return { ws, owner, steward, member, outsider, write, save }
}
const revisions = async (documentId: string, db = sql()) =>
  db<{ revision: number; title: string; description: string; content: string; created_by: string; created_at: Date }[]>`
    SELECT revision, title, description, content, created_by, created_at FROM orbit.knowledge_revisions WHERE document_id = ${documentId} ORDER BY revision`

describe('What a revision may hold', () => {
  it('a title of 1 to 120 characters on one line, an optional one-line description of at most 280, and Markdown up to 100,000 characters', () => {
    expect(parseKnowledgeContent({ title: '  Principles  ', description: ' Why ', content: 'a\r\nb\rc' }))
      .toEqual({ ok: true, value: { title: 'Principles', description: 'Why', content: 'a\nb\nc' } })
    expect(parseKnowledgeContent({ title: 'Only a title' })).toEqual({ ok: true, value: { title: 'Only a title', description: '', content: '' } })
    expect(parseKnowledgeContent({ title: '   ' })).toEqual({ ok: false, problems: ['Give the document a title.'] })
    expect(parseKnowledgeContent({ title: 'x'.repeat(121) })).toEqual({ ok: false, problems: ['Keep the title to 120 characters.'] })
    expect(parseKnowledgeContent({ title: '😀'.repeat(120) })).toMatchObject({ ok: true }) // characters, not UTF-16 units
    expect(parseKnowledgeContent({ title: 'Two\nlines' })).toEqual({ ok: false, problems: ['Keep the title to one line.'] })
    expect(parseKnowledgeContent({ title: 'T', description: 'd'.repeat(281) })).toEqual({ ok: false, problems: ['Keep the description to 280 characters.'] })
    expect(parseKnowledgeContent({ title: 'T', content: 'c'.repeat(KNOWLEDGE_CONTENT_MAX + 1) })).toMatchObject({ ok: false })
    for (const bad of [{ title: 1 }, {}, { title: 'T', description: 5 }, { title: 'T', content: ['#'] }]) expect(parseKnowledgeContent(bad)).toMatchObject({ ok: false })
  })

  it('is the same revision whatever the line endings or the spaces around its title and description', () => {
    expect(sameKnowledge({ title: 'A', description: 'B', content: 'x\r\ny' }, { title: ' A ', description: 'B ', content: 'x\ny' })).toBe(true)
    expect(sameKnowledge({ title: 'A', description: 'B', content: 'x' }, { title: 'A', description: 'B', content: 'x ' })).toBe(false) // content is kept exactly
  })
})

describe('Writing a document', () => {
  it('makes its identity and revision 1 together, recorded as the writer’s, at the database’s time', async () => {
    const w = await world()
    const before = new Date()
    const doc = await w.write(w.steward)
    expect(doc).toMatchObject({
      createdBy: { you: true, name: 'Sam' },
      current: { revision: 1, title: 'How we onboard', description: 'From offer to first day', content: '# Onboarding\n\nWe start with a welcome.', author: { you: true, name: 'Sam' } },
      mayEdit: true,
    })
    expect(doc.shown).toEqual(doc.current)
    expect(doc.revisions).toEqual([{ revision: 1, title: 'How we onboard', author: { you: true, name: 'Sam' }, suggestedBy: null, createdAt: doc.current.createdAt }])
    const [row] = await revisions(doc.id)
    expect(row).toMatchObject({ revision: 1, created_by: w.steward.id })
    expect(row!.created_at.getTime()).toBeGreaterThanOrEqual(before.getTime() - 5000)
  })

  it('is for the owner and stewards; members may read but not write; outsiders and unknown workspaces learn nothing', async () => {
    const w = await world()
    expect(await createKnowledgeDocument(sql(), w.owner.id, w.ws, { title: 'Owner’s' })).toMatchObject({ ok: true })
    expect(await createKnowledgeDocument(sql(), w.member.id, w.ws, { title: 'Member’s' })).toEqual({ ok: false, reason: 'forbidden' })
    expect(await createKnowledgeDocument(sql(), w.outsider.id, w.ws, { title: 'Outsider’s' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await createKnowledgeDocument(sql(), w.owner.id, '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', { title: 'Nowhere' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await createKnowledgeDocument(sql(), w.owner.id, w.ws, { title: '' })).toEqual({ ok: false, reason: 'invalid_document', problems: ['Give the document a title.'] })
    expect((await listKnowledge(sql(), w.owner.id, w.ws))!.total).toBe(1)
    expect(mayEditKnowledge({ userId: 'o', role: 'admin', owner: true })).toBe(true)
    expect(mayEditKnowledge({ userId: 's', role: 'admin', owner: false })).toBe(true)
    expect(mayEditKnowledge({ userId: 'm', role: 'member', owner: false })).toBe(false)
  })
})

describe('Saving a revision', () => {
  it('makes the next revision from the current one, recorded as theirs; every earlier revision stays exactly as it was', async () => {
    const w = await world()
    const doc = await w.write(w.steward)
    const first = await revisions(doc.id)
    const r2 = await w.save(w.owner, doc.id, { basedOn: 1, content: '# Onboarding\n\nWe start with a welcome and a buddy.' })
    expect(r2).toMatchObject({ ok: true, changed: true, document: { current: { revision: 2, author: { you: true, name: 'Olive' } } } })
    const r3 = await w.save(w.steward, doc.id, { basedOn: 2, title: 'Onboarding', content: '# Onboarding\n\nWe start with a welcome and a buddy.' })
    expect(r3).toMatchObject({ ok: true, changed: true, document: { current: { revision: 3, title: 'Onboarding' } } })
    const all = await revisions(doc.id)
    expect(all.map((r) => [r.revision, r.created_by])).toEqual([[1, w.steward.id], [2, w.owner.id], [3, w.steward.id]])
    expect(all[0]).toEqual(first[0]) // revision 1, untouched
    // Read as a member: the current revision, any earlier one exactly, and the whole history with who saved each.
    const read = (await getKnowledgeDocument(sql(), w.member.id, w.ws, doc.id))!
    expect(read.current).toMatchObject({ revision: 3, title: 'Onboarding' })
    expect(read.revisions.map((r) => [r.revision, r.author.name, r.author.you])).toEqual([[3, 'Sam', false], [2, 'Olive', false], [1, 'Sam', false]])
    expect(read.mayEdit).toBe(false)
    const old = (await getKnowledgeDocument(sql(), w.member.id, w.ws, doc.id, 1))!
    expect(old.shown).toMatchObject({ revision: 1, title: 'How we onboard', content: '# Onboarding\n\nWe start with a welcome.', author: { name: 'Sam' } })
    expect(old.current.revision).toBe(3)
    expect((await getKnowledgeDocument(sql(), w.member.id, w.ws, doc.id, 9))!.shown).toBeNull()
  })

  it('makes no revision for an unchanged save, and says so, even with different line endings or spaces', async () => {
    const w = await world()
    const doc = await w.write(w.steward)
    for (const change of [{}, { title: '  How we onboard ' }, { content: '# Onboarding\r\n\r\nWe start with a welcome.' }]) {
      expect(await w.save(w.owner, doc.id, change)).toMatchObject({ ok: true, changed: false, document: { current: { revision: 1 } } })
    }
    expect(await revisions(doc.id)).toHaveLength(1)
  })

  it('refuses a save edited from an earlier revision, saving nothing and naming the current one', async () => {
    const w = await world()
    const doc = await w.write(w.steward)
    expect(await w.save(w.owner, doc.id, { content: 'Olive’s version' })).toMatchObject({ ok: true, changed: true })
    const stale = await w.save(w.steward, doc.id, { basedOn: 1, content: 'Sam’s version' })
    expect(stale).toEqual({ ok: false, reason: 'stale', latest: 2, problems: [expect.stringMatching(/revision 2 .* while you were editing revision 1\. Nothing of yours was saved/)] })
    expect((await revisions(doc.id)).map((r) => r.content)).toEqual(['# Onboarding\n\nWe start with a welcome.', 'Olive’s version'])
    // Even a stale save of exactly what's current is refused: it was still edited from something older.
    expect(await w.save(w.steward, doc.id, { basedOn: 1, content: 'Olive’s version' })).toMatchObject({ ok: false, reason: 'stale' })
  })

  it('refuses a revision that doesn’t exist yet, or that isn’t a revision', async () => {
    const w = await world()
    const doc = await w.write(w.steward)
    expect(await w.save(w.owner, doc.id, { basedOn: 2, content: 'x' })).toEqual({ ok: false, reason: 'invalid_base', problems: ['This document has no revision 2 to edit from.'] })
    for (const basedOn of [0, -1, 1.5, '1', null, undefined]) {
      expect(await w.save(w.owner, doc.id, { basedOn, content: 'x' }), String(basedOn)).toEqual({ ok: false, reason: 'invalid_base', problems: ['Say which revision this was edited from.'] })
    }
    expect(await revisions(doc.id)).toHaveLength(1)
  })

  it('gives authorship no authority: a steward who wrote it can’t save once made a member; members never can', async () => {
    const w = await world()
    const doc = await w.write(w.steward)
    expect(await w.save(w.member, doc.id, { content: 'A member’s edit' })).toEqual({ ok: false, reason: 'forbidden' })
    await sql()`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    expect(await w.save(w.steward, doc.id, { content: 'Their own document, edited' })).toEqual({ ok: false, reason: 'forbidden' })
    expect(await revisions(doc.id)).toHaveLength(1)
    expect(await w.save(w.owner, doc.id, { content: 'The owner’s edit' })).toMatchObject({ ok: true, changed: true })
  })

  it('is isolated: another workspace’s document, an outsider, or an unknown id is not found', async () => {
    const w = await world()
    const other = await world()
    const doc = await w.write(w.steward)
    expect(await w.save(w.outsider, doc.id, { content: 'x' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await other.save(other.owner, doc.id, { content: 'x' })).toEqual({ ok: false, reason: 'not_found' }) // owner elsewhere, through their own workspace
    expect(await w.save(w.owner, '0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a01', { content: 'x' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.save(w.owner, 'not-an-id', { content: 'x' })).toEqual({ ok: false, reason: 'not_found' })
    expect(await getKnowledgeDocument(sql(), w.outsider.id, w.ws, doc.id)).toBeNull()
    expect(await getKnowledgeDocument(sql(), other.owner.id, other.ws, doc.id)).toBeNull()
    expect(await listKnowledge(sql(), w.outsider.id, w.ws)).toBeNull()
    expect(await revisions(doc.id)).toHaveLength(1)
  })
})

describe('Attribution', () => {
  it('names who saved each revision while they belong here; afterwards, no name, though the record keeps who it was', async () => {
    const w = await world()
    const doc = await w.write(w.steward)
    await w.save(w.owner, doc.id, { content: 'Olive’s words' })
    await sql()`DELETE FROM orbit.memberships WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    const read = (await getKnowledgeDocument(sql(), w.member.id, w.ws, doc.id))!
    expect(read.revisions.map((r) => r.author)).toEqual([{ you: false, name: 'Olive' }, { you: false, name: null }])
    expect(read.createdBy).toEqual({ you: false, name: null })
    expect((await revisions(doc.id))[0]!.created_by).toBe(w.steward.id)
  })
})

describe('The Library and its search', () => {
  it('lists every document for every member, alphabetically by current title, with the total', async () => {
    const w = await world()
    const zeta = await w.write(w.steward, 'zeta principles', 'Be kind.', '')
    await w.write(w.owner, 'Alpha decisions', 'We chose Postgres.', 'Why')
    await w.save(w.steward, zeta.id, { basedOn: 1, title: 'Beta principles', content: 'Be kind.', description: '' })
    const library = (await listKnowledge(sql(), w.member.id, w.ws))!
    expect(library.documents.map((d) => [d.title, d.revision, d.updatedBy.name])).toEqual([['Alpha decisions', 1, 'Olive'], ['Beta principles', 2, 'Sam']])
    expect(library).toMatchObject({ total: 2, mayEdit: false })
    expect(JSON.stringify(library)).not.toMatch(/Be kind|We chose/) // no content in the Library itself
    expect((await listKnowledge(sql(), w.steward.id, w.ws))!.mayEdit).toBe(true)
    expect(await listKnowledge(sql(), (await world()).owner.id, w.ws)).toBeNull()
  })

  it('searches current titles, descriptions and content, ignoring case; never earlier revisions or other workspaces', async () => {
    const w = await world()
    const other = await world()
    const a = await w.write(w.owner, 'Hiring principles', 'We interview in pairs.\n\nNo trick questions.', 'Fair and fast')
    const b = await w.write(w.owner, 'Release process', 'Ship behind a FLAG first.', 'Every Tuesday')
    await w.save(w.owner, b.id, { basedOn: 1, title: 'Release process', description: 'Every Tuesday', content: 'Ship small.' }) // "flag" now only in history
    await other.write(other.owner, 'Hiring at Other', 'pairs too', '')
    const titles = async (q: string) => (await listKnowledge(sql(), w.member.id, w.ws, q))!.documents.map((d) => d.title)
    expect(await titles('HIRING')).toEqual(['Hiring principles'])
    expect(await titles('tuesday')).toEqual(['Release process'])
    expect(await titles('trick')).toEqual(['Hiring principles'])
    expect(await titles('flag')).toEqual([]) // only in an earlier revision
    expect(await titles('pairs')).toEqual(['Hiring principles']) // not the other workspace's
    expect(await titles('%')).toEqual([]) // literal text, not a pattern
    expect(await titles('  ')).toEqual(['Hiring principles', 'Release process']) // no search
    const found = (await listKnowledge(sql(), w.member.id, w.ws, 'trick'))!
    expect(found.total).toBe(2)
    expect(found.documents[0]!.excerpt).toBe('We interview in pairs. No trick questions.')
    expect((await listKnowledge(sql(), w.member.id, w.ws, 'hiring'))!.documents[0]!.excerpt).toBeUndefined() // matched the title only
    expect(a.id).toBeTruthy()
  })

  it('keeps searches short, and excerpts to a line around the match', () => {
    expect(parseSearch('x'.repeat(500))).toHaveLength(200)
    expect(parseSearch('  ')).toBeNull()
    expect(parseSearch(['a'])).toBeNull()
    const long = `${'a '.repeat(100)}needle${' b'.repeat(100)}`
    const excerpt = excerptOf(long, 'NEEDLE')!
    expect(excerpt.startsWith('…') && excerpt.endsWith('…') && excerpt.includes('needle')).toBe(true)
    expect(excerptOf('nothing here', 'needle')).toBeNull()
  })
})

describe('What the database holds, whatever code writes', () => {
  it('a document exists only with its first revision: both land together, or neither', async () => {
    const w = await world()
    await expect(sql().begin((tx) => tx`INSERT INTO orbit.knowledge_documents (workspace_id, created_by) VALUES (${w.ws}, ${w.owner.id})`)).rejects.toThrow(/without its first revision/)
  })

  it('revisions follow each other, each changes something, and none is ever changed or deleted, even by the schema’s owner', async () => {
    const w = await world(root.sql)
    const doc = await w.write(w.owner)
    const insert = (revision: number, content: string) => root.sql`
      INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, description, content, created_by)
      VALUES (${doc.id}, ${w.ws}, ${revision}, 'How we onboard', 'From offer to first day', ${content}, ${w.owner.id})`
    await expect(insert(3, 'skips one')).rejects.toThrow(/the next revision is 2/)
    await expect(insert(1, 'repeats one')).rejects.toThrow(/the next revision is 2|duplicate key/)
    await expect(insert(2, '# Onboarding\n\nWe start with a welcome.')).rejects.toThrow(/would change nothing/)
    await expect(insert(2, 'with\r\nCRLF')).rejects.toThrow(/knowledge_revisions_content/)
    await insert(2, 'A real change')
    await expect(root.sql`UPDATE orbit.knowledge_revisions SET content = 'rewritten' WHERE document_id = ${doc.id} AND revision = 1`).rejects.toThrow(/can't be changed or deleted/)
    await expect(root.sql`DELETE FROM orbit.knowledge_revisions WHERE document_id = ${doc.id}`).rejects.toThrow(/can't be changed or deleted/)
    // A revision filed under another workspace's document is refused by the composite key.
    const elsewhere = (await createWorkspace(root.sql, w.owner.id, 'Elsewhere')).id
    await expect(root.sql`
      INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, created_by)
      VALUES (${doc.id}, ${elsewhere}, 3, 'Moved', ${w.owner.id})`).rejects.toThrow(/knowledge_revisions_document/)
  })

  it('gives orbit_app only reading and making, never its own ids, times, updates or deletes', async () => {
    const w = await world()
    const doc = await w.write(w.owner)
    await expect(sql()`UPDATE orbit.knowledge_documents SET created_by = ${w.member.id} WHERE id = ${doc.id}`).rejects.toThrow(/permission denied/)
    await expect(sql()`DELETE FROM orbit.knowledge_documents WHERE id = ${doc.id}`).rejects.toThrow(/permission denied/)
    await expect(sql()`UPDATE orbit.knowledge_revisions SET title = 'x' WHERE document_id = ${doc.id}`).rejects.toThrow(/permission denied/)
    await expect(sql().begin(async (tx) => {
      await tx`INSERT INTO orbit.knowledge_documents (id, workspace_id, created_by) VALUES ('0b6f7f5e-3c9a-4c1e-9b1a-2d6c1f8e9a09', ${w.ws}, ${w.owner.id})`
    })).rejects.toThrow(/permission denied/)
    await expect(sql()`
      INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, created_by, created_at)
      VALUES (${doc.id}, ${w.ws}, 2, 'Backdated', ${w.owner.id}, '2000-01-01')`).rejects.toThrow(/permission denied/)
    for (const role of ['anon', 'authenticated', 'public']) {
      for (const table of ['orbit.knowledge_documents', 'orbit.knowledge_revisions']) {
        const [p] = await root.sql<{ any: boolean }[]>`SELECT has_table_privilege(${role}, ${table}, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any`
        expect(p!.any, `${role} ${table}`).toBe(false)
      }
    }
  })

  it('migration 017 is additive: on a database at 016 with data, it adds Knowledge and changes nothing else', async () => {
    const old = await startTestDatabase({ upTo: '016_read_features_capability.sql' })
    try {
      const db = old.sql
      const w = await world(db)
      await db`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${w.ws}, 'read_features', ${w.owner.id})`
      const facts = async () => {
        const tables = (await db<{ t: string }[]>`SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relkind = 'r' AND c.relname NOT LIKE 'knowledge_%' AND c.relname <> 'schema_migrations' ORDER BY 1`).map((r) => r.t)
        const rows: Record<string, unknown> = {}
        for (const t of tables) rows[t] = (await db.unsafe(`SELECT to_jsonb(x)::text AS r FROM orbit.${t} x ORDER BY 1`)).map((r) => r.r)
        return {
          rows,
          constraints: await db`SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relname NOT LIKE 'knowledge_%' ORDER BY 1, 2`,
          acl: await db`SELECT c.relname, c.relacl::text AS acl FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND c.relname NOT LIKE 'knowledge_%' ORDER BY 1`,
          triggers: await db`SELECT c.relname, t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'orbit' AND NOT t.tgisinternal AND c.relname NOT LIKE 'knowledge_%' ORDER BY 1, 2`,
        }
      }
      const before = await facts()
      expect(await migrate(db, { upTo: '017_knowledge.sql' })).toEqual(['017_knowledge.sql'])
      expect(await migrate(db, { upTo: '017_knowledge.sql' })).toEqual([])
      expect(await facts()).toEqual(before)
      expect(await db`SELECT 1 FROM orbit.knowledge_documents`).toHaveLength(0) // nothing seeded: Knowledge starts empty
    } finally {
      await old.close()
    }
  }, 30_000)
})
