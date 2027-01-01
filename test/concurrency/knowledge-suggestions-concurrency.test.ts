// Knowledge suggestions (Mission 10.4.2a) as truly concurrent PostgreSQL transactions (npm run test:concurrency; not
// part of npm test). Each call is Orbit's real domain function, in its own session as orbit_app; a controlling
// session ("X") holds the advisory lock the calls take turns on, so they wait at the same point and go in the order
// they came, and pg_stat_activity proves who waits for whom: reproducible rather than timing-dependent.
//   * A retry while the first is still being made: one suggestion. Two replacing the same one: one does.
//   * Makers racing for the last place, for different documents: never more than 20 waiting.
//   * Saving from one twice at once: one revision. Saving while it's replaced, dismissed or outdated by another
//     save: exactly one of them happens, and what's saved always came from what was waiting.
//   * Demoted or removed while saving or suggesting: decided by who they are once it's their turn.
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createConnection } from '../../server/assistant/connections'
import { allowWorkspace, endWorkspace, setAssistantPolicy } from '../../server/utils/assistant-authority'
import { KNOWLEDGE_LOCK, createKnowledgeDocument, saveKnowledgeRevision } from '../../server/utils/knowledge'
import {
  KNOWLEDGE_SUGGESTIONS_LOCK, KNOWLEDGE_SUGGESTIONS_WAITING_MAX, type KnowledgeSuggestionInput, dismissKnowledgeSuggestion, saveKnowledgeSuggestion, suggestKnowledgeRevision,
} from '../../server/utils/knowledgeSuggestions'
import { WORKSPACE_ACCESS_TERMS } from '../../shared/features/assistantAccess'
import { type Session, startPostgres } from './postgres'

const ISSUER = 'https://orbi-t.netlify.app'
const BASE = { title: 'Principles', description: '', content: 'Be kind.\n' }
let pg: Awaited<ReturnType<typeof startPostgres>>
let A: Session
let B: Session
let X: Session // controlling (superuser)
beforeAll(async () => {
  pg = await startPostgres()
  ;[A, B] = await Promise.all([pg.session('one'), pg.session('other')])
  X = await pg.session('control', { superuser: true })
})
afterAll(() => pg?.stop())

let k = 0
/** A fresh workspace (as superuser): owner O and steward S, S's assistant permitted and taking part; a document. */
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email) VALUES (${`${name}-k${k}`}, ${`${name}-k${k}@example.com`}) RETURNING id`)[0]!.id
  const [O, S] = [await user('owner'), await user('steward')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O}, ${O}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O}, ${w!.id}, 'admin'), (${S}, ${w!.id}, 'admin')`
    return w!.id
  })
  const document = async () => {
    const made = await createKnowledgeDocument(db, O, ws, BASE)
    if (!made.ok) throw new Error(JSON.stringify(made))
    return made.document.id
  }
  const doc = await document()
  const grantId = `grant-${randomUUID()}`
  const connection = await db.begin((tx) => createConnection(tx, { userId: S, issuer: ISSUER, clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))
  for (const c of ['read_knowledge', 'suggest_knowledge_changes'] as const) await setAssistantPolicy(db, O, ws, c, true)
  await allowWorkspace(db, S, connection, ws, ISSUER, WORKSPACE_ACCESS_TERMS)
  const suggest = (s: Session, content: string, over: KnowledgeSuggestionInput = {}) =>
    suggestKnowledgeRevision(s.sql, { issuer: ISSUER, grantId, userId: S }, ws, { documentId: doc, baseRevision: 1, reason: 'Asked for.', content, ...over })
  const made = async (content: string, over: KnowledgeSuggestionInput = {}) => {
    const r = await suggest(A, content, over)
    if (!r.ok) throw new Error(JSON.stringify(r))
    return r.suggestion.id
  }
  const save = (s: Session, id: string, content = 'Saved.\n') => saveKnowledgeSuggestion(s.sql, S, ws, doc, id, ISSUER, { ...BASE, content })
  const waiting = async () => (await db<{ id: string }[]>`SELECT id FROM orbit.knowledge_suggestions WHERE workspace_id = ${ws}`).map((r) => r.id)
  const revisions = async () => (await db<{ content: string; suggested_by: string | null }[]>`SELECT content, suggested_by FROM orbit.knowledge_revisions WHERE document_id = ${doc} ORDER BY revision`).map((r) => [r.content, r.suggested_by])
  return { O, S, ws, doc, document, connection, suggest, made, save, waiting, revisions, documentLock: KNOWLEDGE_LOCK + doc, personLock: `${KNOWLEDGE_SUGGESTIONS_LOCK}${S}:${ws}` }
}
/** `first`, then `second`, both waiting on `key`: released together, they take their turns in that order. */
async function inTurn<T, U>(key: string, first: () => Promise<T>, second: () => Promise<U>): Promise<[T, U]> {
  await X.sql`BEGIN`
  await X.sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`
  const one = first()
  await pg.waitsFor(A, X)
  const other = second()
  await pg.waitsFor(B, X)
  await X.sql`ROLLBACK`
  return Promise.all([one, other])
}

afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting: no stuck or deadlocked sessions

describe('making suggestions at once', () => {
  it('a retry while the first is still being made is answered with it: one suggestion', async () => {
    const w = await world()
    const [a, b] = await inTurn(w.documentLock, () => w.suggest(A, 'Same'), () => w.suggest(B, 'Same'))
    if (!a.ok || !b.ok) throw new Error(JSON.stringify([a, b]))
    expect(a.suggestion.id).toBe(b.suggestion.id)
    expect([a.alreadyWaiting, b.alreadyWaiting]).toEqual([false, true])
    expect(await w.waiting()).toHaveLength(1)
  })

  it('two different ones for one document: one waits; two replacing the same one: one does, and the late one replaces nothing', async () => {
    const w = await world()
    const [a, b] = await inTurn(w.documentLock, () => w.suggest(A, 'One'), () => w.suggest(B, 'Two'))
    if (!a.ok) throw new Error(JSON.stringify(a))
    expect(b).toEqual({ ok: false, reason: 'one_waiting', waiting: { id: a.suggestion.id, baseRevision: 1 } })
    const replaces = a.suggestion.id
    const [c, d] = await inTurn(w.documentLock, () => w.suggest(A, 'Three', { replaces }), () => w.suggest(B, 'Four', { replaces }))
    if (!c.ok) throw new Error(JSON.stringify(c))
    expect(d).toEqual({ ok: false, reason: 'replaces_gone', waiting: { id: c.suggestion.id, baseRevision: 1 } })
    expect(await w.waiting()).toEqual([c.suggestion.id])
  })

  it(`racing for the last place, for different documents: never more than ${KNOWLEDGE_SUGGESTIONS_WAITING_MAX}`, async () => {
    const w = await world()
    for (let i = 1; i < KNOWLEDGE_SUGGESTIONS_WAITING_MAX; i++) await w.made('Another', { documentId: await w.document() })
    const [x, y] = [await w.document(), await w.document()]
    const [a, b] = await inTurn(w.personLock, () => w.suggest(A, 'Last', { documentId: x }), () => w.suggest(B, 'Last too', { documentId: y }))
    expect(a.ok).toBe(true)
    expect(b).toEqual({ ok: false, reason: 'too_many', waiting: KNOWLEDGE_SUGGESTIONS_WAITING_MAX })
    expect(await w.waiting()).toHaveLength(KNOWLEDGE_SUGGESTIONS_WAITING_MAX)
  })
})

describe('deciding about one at once', () => {
  it('saving it twice (two tabs, a double click): one revision', async () => {
    const w = await world()
    const id = await w.made('Suggested')
    const [a, b] = await inTurn(w.documentLock, () => w.save(A, id, 'First.\n'), () => w.save(B, id, 'Second.\n'))
    expect(a).toMatchObject({ ok: true, document: { current: { revision: 2 } } })
    expect(b).toEqual({ ok: false, reason: 'suggestion_gone', others: [] })
    expect(await w.revisions()).toEqual([[BASE.content, null], ['First.\n', 'claude.ai']])
    expect(await w.waiting()).toEqual([])
  })

  it('saving while its assistant replaces it: whichever comes first decides; a replaced one is never saved, a saved document never gets an outdated suggestion', async () => {
    const saveFirst = await world()
    const one = await saveFirst.made('Suggested')
    const [saved, late] = await inTurn(saveFirst.documentLock, () => saveFirst.save(A, one), () => saveFirst.suggest(B, 'Newer', { replaces: one }))
    expect(saved.ok).toBe(true)
    expect(late).toEqual({ ok: false, reason: 'outdated', current: 2 })
    expect(await saveFirst.waiting()).toEqual([])

    const replaceFirst = await world()
    const two = await replaceFirst.made('Suggested')
    const [newer, refused] = await inTurn(replaceFirst.documentLock, () => replaceFirst.suggest(A, 'Newer', { replaces: two }), () => replaceFirst.save(B, two))
    if (!newer.ok) throw new Error(JSON.stringify(newer))
    expect(refused).toMatchObject({ ok: false, reason: 'suggestion_gone', others: [{ id: newer.suggestion.id }] })
    expect(await replaceFirst.revisions()).toHaveLength(1)
    expect(await replaceFirst.waiting()).toEqual([newer.suggestion.id])
  })

  it('saving and dismissing it: exactly one happens', async () => {
    const w = await world()
    const id = await w.made('Suggested')
    const [saved, dismissed] = await inTurn(w.personLock, () => w.save(A, id), () => dismissKnowledgeSuggestion(B.sql, w.S, w.ws, w.doc, id, ISSUER))
    expect([saved.ok, dismissed.ok]).toEqual([true, false])
    const again = await world()
    const other = await again.made('Suggested')
    const [gone, late] = await inTurn(again.personLock, () => dismissKnowledgeSuggestion(A.sql, again.S, again.ws, again.doc, other, ISSUER), () => again.save(B, other))
    expect([gone.ok, late]).toEqual([true, { ok: false, reason: 'suggestion_gone', others: [] }])
    expect(await again.revisions()).toHaveLength(1)
  })

  it('saving while someone else saves the document in the editor: one next revision; the later one is told the document moved on', async () => {
    const w = await world()
    const id = await w.made('Suggested')
    const [edited, late] = await inTurn(w.documentLock, () => saveKnowledgeRevision(A.sql, w.O, w.ws, w.doc, { ...BASE, content: 'Edited.\n', basedOn: 1 }), () => w.save(B, id))
    expect(edited.ok).toBe(true)
    expect(late).toEqual({ ok: false, reason: 'stale', latest: 2 })
    expect(await w.revisions()).toEqual([[BASE.content, null], ['Edited.\n', null]])
    expect(await w.waiting()).toEqual([id]) // still theirs, to read and dismiss
    const other = await world()
    const theirs = await other.made('Suggested')
    const [saved, stale] = await inTurn(other.documentLock, () => other.save(A, theirs), () => saveKnowledgeRevision(B.sql, other.O, other.ws, other.doc, { ...BASE, content: 'Edited.\n', basedOn: 1 }))
    expect([saved.ok, stale]).toMatchObject([true, { ok: false, reason: 'stale', latest: 2 }])
  })
})

describe('authority lost at the same moment', () => {
  /** X changes the person's membership, uncommitted; the call waits for it, then meets who they are now. */
  async function during<T>(change: (w: Awaited<ReturnType<typeof world>>) => Promise<unknown>, w: Awaited<ReturnType<typeof world>>, call: () => Promise<T>) {
    await X.sql`BEGIN`
    await change(w)
    const result = call()
    await pg.waitsFor(A, X)
    await X.sql`COMMIT`
    return result
  }
  const demote = (w: Awaited<ReturnType<typeof world>>) => X.sql`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.S} AND workspace_id = ${w.ws}`
  const remove = (w: Awaited<ReturnType<typeof world>>) => X.sql`DELETE FROM orbit.memberships WHERE user_id = ${w.S} AND workspace_id = ${w.ws}`

  it('demoted while saving or suggesting: neither happens; removed: neither, and nothing waits', async () => {
    const w = await world()
    const id = await w.made('Suggested')
    expect(await during(demote, w, () => w.save(A, id))).toEqual({ ok: false, reason: 'forbidden' })
    expect(await w.waiting()).toEqual([id])
    const x = await world()
    expect(await during(demote, x, () => x.suggest(A, 'Late'))).toEqual({ ok: false, reason: 'not_available' })
    const y = await world()
    const theirs = await y.made('Suggested')
    expect(await during(remove, y, () => y.save(A, theirs))).toEqual({ ok: false, reason: 'not_found' })
    expect([await y.waiting(), (await y.revisions()).length]).toEqual([[], 1])
  })

  it('access ended while suggesting: whichever commits first; never a suggestion made after the end', async () => {
    const w = await world()
    const [made, ended] = await Promise.all([w.suggest(A, 'Racing'), endWorkspace(B.sql, w.S, w.connection, w.ws, ISSUER)])
    expect(ended).toEqual({ ok: true })
    expect(await w.waiting()).toHaveLength(made.ok ? 1 : 0)
    if (!made.ok) expect(made.reason).toBe('not_available')
    expect(await w.suggest(A, 'After')).toEqual({ ok: false, reason: 'not_available' })
  })
})
