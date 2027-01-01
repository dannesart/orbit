// A Knowledge document's appearance (#465, migration 021): an icon and a colour from the same curated
// set as Definitions, or none (the neutral book). Presentation metadata on the document: set when it's
// made or later, never a revision, never touching content or history; the owner and stewards may.
// Run as orbit_app, as the server runs; and the editor that keeps appearance apart from content.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import { setName, upsertAccount } from '../server/utils/accounts'
import { createKnowledgeDocument, getKnowledgeDocument, listKnowledge, saveKnowledgeRevision, setKnowledgeAppearance } from '../server/utils/knowledge'
import { createWorkspace } from '../server/utils/workspaces'
import { knowledgeAppearanceOf, parseKnowledgeAppearance } from '../shared/features/knowledge'
import { createKnowledgeEditor } from '../app/knowledge/editor'
import { startTestDatabase } from './db'

let app: Awaited<ReturnType<typeof startTestDatabase>>
beforeAll(async () => { app = await startTestDatabase({ asApp: true }) }, 60_000)
afterAll(async () => { await app.close() })

let n = 0
async function person(name: string, db = app.sql) {
  const email = `${name.toLowerCase()}${++n}@example.com`
  const account = await upsertAccount(db, `auth-${email}`, email)
  await setName(db, account.id, name)
  return { id: account.id }
}
async function world(db = app.sql) {
  const [owner, steward, member, outsider] = [await person('Olive', db), await person('Sam', db), await person('Alex', db), await person('Stan', db)]
  const ws = (await createWorkspace(db, owner.id, `Place ${n}`)).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${member.id}, ${ws}, 'member')`
  const write = async (appearance?: unknown) => {
    const r = await createKnowledgeDocument(db, owner.id, ws, { title: 'Principles', content: '# Be kind', ...(appearance === undefined ? {} : { appearance }) })
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.document
  }
  return { ws, owner, steward, member, outsider, write, db }
}
const BLUE_STAR = { icon: 'star', color: 'blue' } as const

describe('What an appearance may be', () => {
  it('is one of Orbit’s icons and one of its colours, both, or none: never anything else', () => {
    expect(parseKnowledgeAppearance(BLUE_STAR)).toEqual({ ok: true, value: BLUE_STAR })
    expect(parseKnowledgeAppearance(null)).toEqual({ ok: true, value: null })
    expect(parseKnowledgeAppearance(undefined)).toEqual({ ok: true, value: null })
    for (const bad of [{ icon: 'star' }, { icon: '<svg>', color: 'blue' }, { icon: 'star', color: 'teal' }, { icon: 'star', color: 'blue', size: 9 }, 'star', []]) {
      expect(parseKnowledgeAppearance(bad), JSON.stringify(bad)).toMatchObject({ ok: false })
    }
    // As stored: anything unknown (say, from a newer Orbit) shows the neutral book.
    expect(knowledgeAppearanceOf({ icon: 'rocket', color: 'blue' })).toBeNull()
  })
})

describe('A document’s appearance', () => {
  it('starts as the neutral book unless one is chosen when it’s made, and is shown in the Library and on the document', async () => {
    const w = await world()
    expect((await w.write()).appearance).toBeNull()
    const starred = await w.write(BLUE_STAR)
    expect(starred.appearance).toEqual(BLUE_STAR)
    expect((await listKnowledge(w.db, w.member.id, w.ws))!.documents.map((d) => d.appearance)).toEqual(expect.arrayContaining([null, BLUE_STAR]))
    expect((await getKnowledgeDocument(w.db, w.member.id, w.ws, starred.id))!.appearance).toEqual(BLUE_STAR)
    expect(await createKnowledgeDocument(w.db, w.owner.id, w.ws, { title: 'X', appearance: { icon: 'star', color: 'teal' } })).toMatchObject({ ok: false, reason: 'invalid_document' })
  })

  it('changes without a new revision: content and history stay exactly as they were', async () => {
    const w = await world()
    const doc = await w.write()
    const set = await setKnowledgeAppearance(w.db, w.steward.id, w.ws, doc.id, { appearance: BLUE_STAR })
    expect(set).toMatchObject({ ok: true, changed: true, document: { appearance: BLUE_STAR, current: { revision: 1, title: 'Principles', content: '# Be kind' } } })
    if (!set.ok) throw new Error('not set')
    expect(set.document.revisions).toHaveLength(1)
    expect(await setKnowledgeAppearance(w.db, w.steward.id, w.ws, doc.id, { appearance: BLUE_STAR })).toMatchObject({ ok: true, changed: false })
    // A revision keeps it; going back to the book is a choice too.
    expect(await saveKnowledgeRevision(w.db, w.owner.id, w.ws, doc.id, { basedOn: 1, title: 'Principles', description: '', content: '# Be kind, and clear' })).toMatchObject({ ok: true, document: { appearance: BLUE_STAR, current: { revision: 2 } } })
    expect(await setKnowledgeAppearance(w.db, w.owner.id, w.ws, doc.id, { appearance: null })).toMatchObject({ ok: true, changed: true, document: { appearance: null, revisions: [{ revision: 2 }, { revision: 1 }] } })
  })

  it('is the owner’s and stewards’ to change, as revisions are; members see it, outsiders learn nothing', async () => {
    const w = await world()
    const elsewhere = await world()
    const doc = await w.write()
    expect(await setKnowledgeAppearance(w.db, w.member.id, w.ws, doc.id, { appearance: BLUE_STAR })).toEqual({ ok: false, reason: 'forbidden' })
    expect(await setKnowledgeAppearance(w.db, w.outsider.id, w.ws, doc.id, { appearance: BLUE_STAR })).toEqual({ ok: false, reason: 'not_found' })
    expect(await setKnowledgeAppearance(w.db, elsewhere.owner.id, elsewhere.ws, doc.id, { appearance: BLUE_STAR })).toEqual({ ok: false, reason: 'not_found' })
    expect(await setKnowledgeAppearance(w.db, w.owner.id, w.ws, doc.id, {})).toMatchObject({ ok: false, reason: 'invalid_document' })
    expect((await getKnowledgeDocument(w.db, w.member.id, w.ws, doc.id))!.appearance).toBeNull()
  })

  it('is held by the database: both or neither, identifiers only, and orbit_app may change nothing else on a document', async () => {
    const w = await world()
    const doc = await w.write()
    await expect(w.db`UPDATE orbit.knowledge_documents SET icon = 'star' WHERE id = ${doc.id}`).rejects.toThrow()
    await expect(w.db`UPDATE orbit.knowledge_documents SET icon = '<b>', color = 'blue' WHERE id = ${doc.id}`).rejects.toThrow()
    await expect(w.db`UPDATE orbit.knowledge_documents SET created_by = ${w.member.id} WHERE id = ${doc.id}`).rejects.toThrow()
  })

  it('migration 021 is additive: on a database at 020 with documents, it gives every one the neutral book and changes nothing else', async () => {
    const old = await startTestDatabase({ upTo: '020_executions.sql' })
    try {
      const db = old.sql
      const owner = await person('Olive', db)
      const ws = (await createWorkspace(db, owner.id, 'Old place')).id
      // A document is made with its first revision, together (017).
      const made = await db.begin(async (tx) => {
        const [doc] = await tx<{ id: string }[]>`INSERT INTO orbit.knowledge_documents (workspace_id, created_by) VALUES (${ws}, ${owner.id}) RETURNING id`
        await tx`INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, description, content, created_by) VALUES (${doc!.id}, ${ws}, 1, 'Old', '', 'x', ${owner.id})`
        return doc
      })
      const rows = async () => db.unsafe(`SELECT to_jsonb(r)::text AS r FROM orbit.knowledge_revisions r ORDER BY 1`)
      const before = await rows()
      expect(await migrate(db, { upTo: '021_knowledge_appearance.sql' })).toEqual(['021_knowledge_appearance.sql'])
      expect(await rows()).toEqual(before)
      expect(await db`SELECT icon, color FROM orbit.knowledge_documents WHERE id = ${made!.id}`).toEqual([{ icon: null, color: null }])
    } finally {
      await old.close()
    }
  }, 60_000)
})

describe('Editing keeps appearance apart from content', () => {
  const base = { revision: 3, title: 'Principles', description: '', content: '# Be kind', author: { you: true, name: 'Olive' }, suggestedBy: null, createdAt: '2026-12-14T00:00:00.000Z' }
  const answer = { changed: true, document: {} as never }
  it('sets only the appearance when only it changed: no revision', async () => {
    const calls: string[] = []
    const editor = createKnowledgeEditor({ base, appearance: null, save: async () => { calls.push('revision'); return answer }, setAppearance: async (a) => { calls.push(`appearance:${a?.icon}`); return answer } })
    expect(editor.dirty.value).toBe(false)
    editor.setLook(BLUE_STAR)
    expect([editor.dirty.value, editor.appearanceChanged.value, editor.contentChanged.value]).toEqual([true, true, false])
    await editor.submit()
    expect(calls).toEqual(['appearance:star'])
  })
  it('sets the appearance, then saves a revision, when both changed; and a new document is made with it', async () => {
    const calls: string[] = []
    const editor = createKnowledgeEditor({ base, appearance: BLUE_STAR, save: async (r) => { calls.push(`revision:${'appearance' in r}`); return answer }, setAppearance: async (a) => { calls.push(`appearance:${a}`); return answer } })
    editor.setLook(null)
    editor.edit({ content: '# Be kind, and clear' })
    await editor.submit()
    expect(calls).toEqual(['appearance:null', 'revision:false'])
    const made: unknown[] = []
    const fresh = createKnowledgeEditor({ base: null, save: async (r) => { made.push(r); return answer } })
    fresh.edit({ title: 'New' })
    fresh.setLook(BLUE_STAR)
    await fresh.submit()
    expect(made).toEqual([{ title: 'New', description: '', content: '', appearance: BLUE_STAR }])
  })
})
