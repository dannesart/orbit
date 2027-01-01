// Knowledge suggestions (Mission 10.4.2a, migration 027), on Orbit's real migrations (PGlite), as the
// least-privileged orbit_app: a revision of an existing document that a person's assistant prepared, for that
// person alone. Who may make one, what it must say, that it's private and safe to retry, that a late request never
// replaces a newer one, that saving from one makes an ordinary revision of the person's own (with where it came
// from), once, and never from an outdated one; and that Attention counts what waits. Races: test/concurrency.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createConnection, disconnect } from '../server/assistant/connections'
import { allowSuggestions, allowWorkspace, assistantWorkspaceAuthority, assistantWorkspaceCapabilities, endSuggestions, endWorkspace, getPersonalWorkspaceAccess, setAssistantPolicy } from '../server/utils/assistant-authority'
import { readAttention } from '../server/utils/attention'
import { compareKnowledgeRevisions, createKnowledgeDocument, getKnowledgeDocument, listKnowledge, saveKnowledgeRevision } from '../server/utils/knowledge'
import { applyReplacements } from '../server/utils/knowledgeReplacements'
import {
  KNOWLEDGE_REASON_MAX, KNOWLEDGE_SUGGESTIONS_WAITING_MAX, type KnowledgeSuggestionInput, dismissKnowledgeSuggestion, getKnowledgeSuggestion, saveKnowledgeSuggestion, suggestKnowledgeRevision,
} from '../server/utils/knowledgeSuggestions'
import { WORKSPACE_ACCESS_TERMS } from '../shared/features/assistantAccess'
import { type Person, ISSUER, attentionWorld } from './attention-world'
import { startTestDatabase } from './db'

const ELSEWHERE = 'https://deploy-preview-70--orbi-t.netlify.app'
const SUGGEST = 'suggest_knowledge_changes' as const
const NOT_AVAILABLE = { ok: false, reason: 'not_available' }
const PRINCIPLES = { title: 'Principles', description: 'How we decide', content: '# Principles\n\nBe kind.\n\nBe clear.\n' }

let db: Awaited<ReturnType<typeof startTestDatabase>>
beforeAll(async () => { db = await startTestDatabase({ asApp: true }) }, 60_000)
afterAll(async () => { await db?.close() })

/** attentionWorld, with Read Knowledge and Suggest Knowledge changes permitted, and a document by its owner. */
async function world({ permitted = true } = {}) {
  const w = await attentionWorld(db.sql)
  if (permitted) for (const c of ['read_knowledge', SUGGEST] as const) await setAssistantPolicy(db.sql, w.owner.id, w.ws, c, true)
  const document = async (content = PRINCIPLES) => {
    const made = await createKnowledgeDocument(db.sql, w.owner.id, w.ws, content)
    if (!made.ok) throw new Error(JSON.stringify(made))
    return made.document.id
  }
  const doc = await document()
  const kinder = { find: 'Be kind.', replaceWith: 'Be kind, always.' }
  const suggest = (p: Pick<Person, 'who'>, over: KnowledgeSuggestionInput = {}) => suggestKnowledgeRevision(db.sql, p.who, w.ws, { documentId: doc, baseRevision: 1, reason: 'You asked for warmth.', ...(over.content === undefined ? { replacements: [kinder] } : {}), ...over })
  const made = async (p: Pick<Person, 'who'>, over: KnowledgeSuggestionInput = {}) => {
    const result = await suggest(p, over)
    if (!result.ok) throw new Error(JSON.stringify(result))
    return result.suggestion.id
  }
  /** Another connection of a person's (ChatGPT, or in another deployment), with access here. */
  const connect = async (p: Person, { host = 'chatgpt.com', issuer = ISSUER } = {}) => {
    const grantId = `grant-${randomUUID()}`
    const connectionId = await db.sql.begin((tx) => createConnection(tx, { userId: p.id, issuer, clientId: `https://${host}/oauth/client.json`, clientHost: host, grantId, scope: 'orbit:connect' }))
    expect(await allowWorkspace(db.sql, p.id, connectionId, w.ws, issuer, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true })
    return { id: p.id, connectionId, who: { issuer, grantId, userId: p.id } }
  }
  const look = async (p: Person, id: string, issuer = ISSUER) => getKnowledgeSuggestion(db.sql, p.id, w.ws, doc, id, issuer)
  const save = (p: Person, id: string, content = { ...PRINCIPLES, content: '# Principles\n\nBe kind, always.\n\nBe clear.\n' }, issuer = ISSUER) => saveKnowledgeSuggestion(db.sql, p.id, w.ws, doc, id, issuer, content)
  const dismiss = (p: Person, id: string, issuer = ISSUER) => dismissKnowledgeSuggestion(db.sql, p.id, w.ws, doc, id, issuer)
  const edit = async (content: string, basedOn = 1) => expect(await saveKnowledgeRevision(db.sql, w.owner.id, w.ws, doc, { ...PRINCIPLES, content, basedOn })).toMatchObject({ ok: true, changed: true })
  const revisions = async () => (await db.sql<{ revision: number; suggested_by: string | null }[]>`SELECT revision, suggested_by FROM orbit.knowledge_revisions WHERE document_id = ${doc} ORDER BY revision`).map((r) => [r.revision, r.suggested_by])
  const consents = async (p: Person) => (await db.sql<{ ended_reason: string | null }[]>`
    SELECT s.ended_reason FROM orbit.assistant_knowledge_suggestion_consents s JOIN orbit.assistant_workspace_participations a ON a.id = s.participation_id
     WHERE a.connection_id = ${p.connectionId} ORDER BY s.granted_at, s.id`).map((r) => r.ended_reason)
  return { ...w, doc, document, suggest, made, connect, look, save, dismiss, edit, revisions, consents }
}
const role = (userId: string, ws: string, to: 'admin' | 'member') => db.sql`UPDATE orbit.memberships SET role = ${to} WHERE user_id = ${userId} AND workspace_id = ${ws}`

describe('Who may suggest: every condition, at every call', () => {
  it('nobody until the workspace permits it, Read Knowledge too; only assistants of the owner and stewards, with access', async () => {
    const w = await world({ permitted: false })
    expect(await w.suggest(w.steward)).toEqual(NOT_AVAILABLE) // off by default
    await setAssistantPolicy(db.sql, w.steward.id, w.ws, SUGGEST, true)
    expect(await w.suggest(w.steward)).toEqual(NOT_AVAILABLE) // it needs Read Knowledge
    const capabilities = async () => (await assistantWorkspaceCapabilities(db.sql, w.steward.who))[0]?.capabilities
    expect(await capabilities()).toEqual(['suggest_test_cases'])
    await setAssistantPolicy(db.sql, w.owner.id, w.ws, 'read_knowledge', true)
    expect(await capabilities()).toEqual(['read_knowledge', 'suggest_test_cases', SUGGEST])
    for (const p of [w.owner, w.steward]) expect(await w.suggest(p)).toMatchObject({ ok: true })
    for (const p of [w.maker, w.member, w.outsider]) expect(await w.suggest(p)).toEqual(NOT_AVAILABLE) // members read Knowledge; they don't write it
    expect((await assistantWorkspaceCapabilities(db.sql, w.member.who))[0]?.capabilities).toEqual(['read_knowledge', 'suggest_test_cases'])
    // Read Knowledge no longer permitted: nor this, at the very next call.
    await setAssistantPolicy(db.sql, w.owner.id, w.ws, 'read_knowledge', false)
    expect(await w.suggest(w.owner, { reason: 'Again' })).toEqual(NOT_AVAILABLE)
  })

  it('follows the person’s own authority: demoted, their assistant can’t; what waits stays theirs to read and dismiss, not to save', async () => {
    const w = await world()
    const id = await w.made(w.steward)
    await role(w.steward.id, w.ws, 'member')
    expect(await w.suggest(w.steward, { replaces: id, reason: 'Another' })).toEqual(NOT_AVAILABLE)
    expect((await w.look(w.steward, id))!.suggestion).toMatchObject({ id, mayEdit: false })
    expect(await w.save(w.steward, id)).toEqual({ ok: false, reason: 'forbidden' })
    expect((await readAttention(db.sql, w.steward.id, w.ws, ISSUER))!.items).toMatchObject([{ kind: 'knowledge_suggestions', canSave: false }])
    expect(await w.dismiss(w.steward, id)).toEqual({ ok: true })
    expect(await w.revisions()).toEqual([[1, null]])
  })

  it('ends with the access: revoked, disconnected or left; what waits stays, except when its person leaves', async () => {
    const w = await world()
    const id = await w.made(w.steward)
    await endWorkspace(db.sql, w.steward.id, w.steward.connectionId, w.ws, ISSUER)
    expect(await w.consents(w.steward)).toEqual(['participation_ended'])
    expect(await w.suggest(w.steward, { reason: 'After' })).toEqual(NOT_AVAILABLE)
    expect((await w.look(w.steward, id))!.suggestion?.id).toBe(id)
    const owners = await w.made(w.owner)
    await disconnect(db.sql, w.owner.id, ISSUER, w.owner.connectionId)
    expect(await w.suggest(w.owner, { reason: 'After' })).toEqual(NOT_AVAILABLE)
    // Still savable, with the assistant it came from: the connection's end changes nothing about what was made.
    expect(await w.save(w.owner, owners)).toMatchObject({ ok: true, document: { current: { suggestedBy: 'Claude' } } })
    await db.sql`DELETE FROM orbit.memberships WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    expect(await w.look(w.steward, id)).toBeNull()
    expect(await db.sql`SELECT 1 FROM orbit.knowledge_suggestions WHERE id = ${id}`).toHaveLength(0)
  })
})

describe('Consent: never expanded silently', () => {
  /** Access as it was given before this mission: with Test case suggestions, and no word of Knowledge. */
  async function olderAccess(w: Awaited<ReturnType<typeof world>>, p: Person, testCases = true) {
    await endWorkspace(db.sql, p.id, p.connectionId, w.ws, ISSUER)
    const [a] = await db.sql<{ id: string }[]>`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
      SELECT ${p.connectionId}, ${p.id}, ${w.ws}, m.id FROM orbit.memberships m WHERE m.user_id = ${p.id} AND m.workspace_id = ${w.ws} RETURNING id`
    if (testCases) await db.sql`INSERT INTO orbit.assistant_suggestion_consents (participation_id) VALUES (${a!.id})`
  }
  const may = (w: Awaited<ReturnType<typeof world>>, p: Person, capability: 'suggest_test_cases' | typeof SUGGEST | 'read_knowledge') => assistantWorkspaceAuthority(db.sql, { ...p.who, workspaceId: w.ws, capability })

  it('leaves access given earlier as it was, until its person updates it; the update adds only what’s missing', async () => {
    const w = await world()
    await olderAccess(w, w.steward)
    expect(await w.suggest(w.steward)).toEqual(NOT_AVAILABLE)
    expect(await may(w, w.steward, 'suggest_test_cases')).not.toBeNull() // as it was
    expect(await allowWorkspace(db.sql, w.steward.id, w.steward.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true }) // on while on: nothing changes
    expect(await w.suggest(w.steward)).toEqual(NOT_AVAILABLE)
    const seen = async () => (await getPersonalWorkspaceAccess(db.sql, w.steward.id, ISSUER)).participations[0]
    expect(await seen()).toMatchObject({ includesSuggestions: true, includesKnowledgeSuggestions: false })
    expect(await allowSuggestions(db.sql, w.steward.id, w.steward.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true })
    expect(await seen()).toMatchObject({ includesSuggestions: true, includesKnowledgeSuggestions: true })
    expect(await w.suggest(w.steward)).toMatchObject({ ok: true })
    const [n] = await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.assistant_suggestion_consents s JOIN orbit.assistant_workspace_participations a ON a.id = s.participation_id WHERE a.connection_id = ${w.steward.connectionId} AND s.ended_at IS NULL`
    expect(n).toEqual({ n: 1 }) // the consent there was, still the one
  })

  it('grants nothing for the terms of a page opened before, and honours that page’s revocation: both kinds end', async () => {
    const w = await world()
    await olderAccess(w, w.steward)
    for (const terms of [undefined, 'reads', 'reads-and-test-case-suggestions']) {
      expect(await allowSuggestions(db.sql, w.steward.id, w.steward.connectionId, w.ws, ISSUER, terms)).toEqual({ ok: false, reason: 'terms_outdated' })
      expect(await allowWorkspace(db.sql, w.steward.id, w.steward.connectionId, w.ws, ISSUER, terms)).toEqual({ ok: false, reason: 'terms_outdated' })
    }
    expect(await may(w, w.steward, SUGGEST)).toBeNull()
    await allowSuggestions(db.sql, w.steward.id, w.steward.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)
    expect(await endSuggestions(db.sql, w.steward.id, w.steward.connectionId, w.ws, ISSUER)).toEqual({ ok: true })
    for (const c of [SUGGEST, 'suggest_test_cases'] as const) expect(await may(w, w.steward, c), c).toBeNull()
    expect(await may(w, w.steward, 'read_knowledge')).not.toBeNull()
  })

  it('takes one update for access given for reading only', async () => {
    const w = await world()
    await olderAccess(w, w.steward, false)
    await allowSuggestions(db.sql, w.steward.id, w.steward.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)
    for (const c of [SUGGEST, 'suggest_test_cases'] as const) expect(await may(w, w.steward, c), c).not.toBeNull()
  })
})

describe('What a suggestion says: exact, or refused', () => {
  it('keeps the whole proposed revision, from replacements or complete content, with the base as it was', async () => {
    const w = await world()
    const id = await w.made(w.steward, { title: 'Our principles', reason: '  Warmer.\r\nAnd ours. ' })
    expect((await w.look(w.steward, id))!.suggestion).toEqual({
      id, documentId: w.doc, suggestedBy: 'Claude', suggestedAt: expect.any(String), baseRevision: 1, currentRevision: 1, mayEdit: true, others: [],
      reason: 'Warmer.\nAnd ours.', base: PRINCIPLES, proposed: { title: 'Our principles', description: 'How we decide', content: '# Principles\n\nBe kind, always.\n\nBe clear.\n' },
    })
    const whole = await w.made(w.owner, { content: '# New\r\n\r\nAll of it.', description: '' })
    expect((await w.look(w.owner, whole))!.suggestion!.proposed).toEqual({ title: 'Principles', description: '', content: '# New\n\nAll of it.' })
    const onlyTitle = await w.connect(w.owner)
    expect(await suggestKnowledgeRevision(db.sql, onlyTitle.who, w.ws, { documentId: w.doc, baseRevision: 1, reason: 'Shorter', title: 'Compass' })).toMatchObject({ ok: true, suggestion: { title: 'Compass' } })
  })

  it('refuses what isn’t exact, isn’t about the current revision, or changes nothing: and makes nothing', async () => {
    const w = await world()
    const problem = async (over: KnowledgeSuggestionInput) => {
      const r = await w.suggest(w.steward, over)
      return r.ok ? 'made' : r.reason === 'invalid' ? r.problems.join(' ') : r.reason
    }
    expect(await problem({ replacements: [{ find: 'Be', replaceWith: 'Stay' }] })).toBe('Replacement 1: its text is in revision 1 2 times. Include more of what’s around the one you mean.')
    expect(await problem({ replacements: [{ find: 'be kind.', replaceWith: 'x' }] })).toMatch(/isn’t in revision 1/)
    expect(await problem({ replacements: [] })).toMatch(/Send 1 to 100/)
    expect(await problem({ content: 'x', replacements: [{ find: 'Be kind.', replaceWith: 'x' }] })).toMatch(/not both/)
    expect(await problem({ reason: ' ' })).toMatch(/why you suggest/)
    expect(await problem({ reason: 'x'.repeat(KNOWLEDGE_REASON_MAX + 1) })).toMatch(/500 characters/)
    expect(await problem({ title: '' })).toMatch(/title/i)
    expect(await problem({ content: 'x'.repeat(100_001) })).toMatch(/100[,.\s]?000/)
    expect(await problem({ content: `a${String.fromCharCode(0)}b` })).not.toBe('made')
    expect(await problem({ content: PRINCIPLES.content })).toBe('unchanged')
    expect(await problem({ baseRevision: 2 })).toMatch(/no revision 2/)
    expect(await problem({ baseRevision: '1; DROP' })).toMatch(/baseRevision/)
    expect(await problem({ documentId: randomUUID() })).toBe('not_found')
    expect(await problem({ documentId: await (await world()).document() })).toBe('not_found') // another workspace's
    await w.edit('# Principles\n\nBe kind.\n\nBe brave.\n')
    expect(await w.suggest(w.steward)).toEqual({ ok: false, reason: 'outdated', current: 2 })
    expect(await db.sql`SELECT 1 FROM orbit.knowledge_suggestions WHERE workspace_id = ${w.ws}`).toHaveLength(0)
    expect(await problem({ baseRevision: 2, content: 'x'.repeat(100_000) })).toBe('made') // exactly the most there can be
  })

  it('applies replacements against the base as it is: overlapping copies count, order doesn’t, all or nothing', () => {
    expect(applyReplacements('aaa', [{ find: 'aa', replaceWith: 'b' }], 1)).toMatchObject({ ok: false, problems: [expect.stringMatching(/2 times/)] })
    expect(applyReplacements('one two three', [{ find: 'three', replaceWith: 'one' }, { find: 'one', replaceWith: 'three' }], 1)).toEqual({ ok: true, content: 'three two one' })
    expect(applyReplacements('one two three', [{ find: 'one two', replaceWith: 'x' }, { find: 'two three', replaceWith: 'y' }], 1)).toEqual({ ok: false, problems: ['Replacements 1 and 2 overlap. Make them one.'] })
    expect(applyReplacements('one two', [{ find: 'one', replaceWith: '1' }, { find: 'gone', replaceWith: '2' }], 3)).toMatchObject({ ok: false, problems: [expect.stringMatching(/^Replacement 2: .*revision 3/)] })
    expect(applyReplacements('a\nb', [{ find: 'a\r\nb', replaceWith: '$& $1' }], 1)).toEqual({ ok: true, content: '$& $1' }) // text, never a pattern
  })
})

describe('One place per assistant and document; safe to retry', () => {
  it('answers the same suggestion with the one waiting; another needs to name what it replaces, and a late one never replaces a newer', async () => {
    const w = await world()
    const first = await w.made(w.steward)
    expect(await w.suggest(w.steward)).toEqual({ ok: true, suggestion: { id: first, title: 'Principles', baseRevision: 1 }, alreadyWaiting: true, replaced: null, waiting: 1 })
    expect(await w.suggest(w.steward, { reason: 'Other' })).toEqual({ ok: false, reason: 'one_waiting', waiting: { id: first, baseRevision: 1 } })
    const second = await w.suggest(w.steward, { content: 'Second', replaces: first })
    if (!second.ok) throw new Error(JSON.stringify(second))
    expect(second).toMatchObject({ alreadyWaiting: false, replaced: first, waiting: 1 })
    expect(second.suggestion.id).not.toBe(first)
    // Sent again (its answer was lost): the same. Sent late, naming what's gone: refused, and the newer one stays.
    expect(await w.suggest(w.steward, { content: 'Second', replaces: first })).toMatchObject({ ok: true, alreadyWaiting: true, suggestion: { id: second.suggestion.id } })
    expect(await w.suggest(w.steward, { content: 'Late', replaces: first })).toEqual({ ok: false, reason: 'replaces_gone', waiting: { id: second.suggestion.id, baseRevision: 1 } })
    // Its person finds the first gone, and is told of the one that is there.
    expect(await w.look(w.steward, first)).toEqual({ suggestion: null, others: [expect.objectContaining({ id: second.suggestion.id, suggestedBy: 'Claude' })] })
    expect(await w.save(w.steward, first)).toMatchObject({ ok: false, reason: 'suggestion_gone', others: [{ id: second.suggestion.id }] })
    await w.dismiss(w.steward, second.suggestion.id)
    expect(await w.suggest(w.steward, { content: 'Late', replaces: first })).toEqual({ ok: false, reason: 'replaces_gone', waiting: null })
    expect(await w.revisions()).toEqual([[1, null]])
  })

  it('keeps assistants apart: each has its own place, and can’t replace the other’s; the same one, connected again, keeps its place', async () => {
    const w = await world()
    const chatgpt = await w.connect(w.steward)
    const claudes = await w.made(w.steward)
    expect(await w.suggest(chatgpt, { replaces: claudes, content: 'Mine' })).toEqual({ ok: false, reason: 'replaces_gone', waiting: null })
    const chatgpts = await w.made(chatgpt, { content: 'Mine' })
    expect((await w.look(w.steward, claudes))!.suggestion!.others).toEqual([expect.objectContaining({ id: chatgpts, suggestedBy: 'ChatGPT' })])
    expect((await readAttention(db.sql, w.steward.id, w.ws, ISSUER))!.items).toEqual([{ kind: 'knowledge_suggestions', document: { id: w.doc, title: 'Principles' }, count: 2, latestAt: expect.any(String), suggestionId: chatgpts, from: ['ChatGPT', 'Claude'], canSave: true }])
    const again = await w.connect(w.steward, { host: 'claude.ai' })
    expect(await w.suggest(again, { reason: 'Other' })).toEqual({ ok: false, reason: 'one_waiting', waiting: { id: claudes, baseRevision: 1 } })
  })

  it(`holds at most ${KNOWLEDGE_SUGGESTIONS_WAITING_MAX} for one person in one workspace; replacing one is still possible then`, async () => {
    const w = await world()
    let last = ''
    let lastDoc = ''
    for (let i = 0; i < KNOWLEDGE_SUGGESTIONS_WAITING_MAX; i++) last = await w.made(w.steward, { documentId: (lastDoc = await w.document()) })
    expect(await w.suggest(w.steward)).toEqual({ ok: false, reason: 'too_many', waiting: KNOWLEDGE_SUGGESTIONS_WAITING_MAX })
    expect(await w.suggest(w.steward, { documentId: lastDoc, content: 'Better', replaces: last })).toMatchObject({ ok: true, waiting: KNOWLEDGE_SUGGESTIONS_WAITING_MAX })
    expect(await w.suggest(w.owner)).toMatchObject({ ok: true, waiting: 1 }) // each person's own
    expect((await readAttention(db.sql, w.steward.id, w.ws, ISSUER))!.total).toBe(KNOWLEDGE_SUGGESTIONS_WAITING_MAX)
  })
})

describe('Private to its person, and to the deployment it was made in', () => {
  it('is found by nobody else, the owner included, and in nothing that reads Knowledge', async () => {
    const w = await world()
    const id = await w.made(w.steward, { content: 'SECRET-proposal', reason: 'SECRET-reason' })
    for (const p of [w.owner, w.member]) {
      expect(await w.look(p, id)).toEqual({ suggestion: null, others: [] })
      expect(await w.dismiss(p, id)).toEqual({ ok: false, reason: 'not_found' })
      expect((await readAttention(db.sql, p.id, w.ws, ISSUER))!.total).toBe(0)
    }
    expect(await w.save(w.owner, id)).toEqual({ ok: false, reason: 'suggestion_gone', others: [] })
    expect(await w.look(w.outsider, id)).toBeNull()
    expect(await w.save(w.outsider, id)).toEqual({ ok: false, reason: 'not_found' })
    const read = JSON.stringify([await getKnowledgeDocument(db.sql, w.steward.id, w.ws, w.doc), await listKnowledge(db.sql, w.steward.id, w.ws, 'SECRET')])
    expect(read).not.toContain('SECRET-')
    expect((await w.look(w.steward, id))!.suggestion?.id).toBe(id) // all of that left it as it was
    // By another document's address: not there.
    const other = await w.document()
    expect(await getKnowledgeSuggestion(db.sql, w.steward.id, w.ws, other, id, ISSUER)).toEqual({ suggestion: null, others: [] })
    expect(await saveKnowledgeSuggestion(db.sql, w.steward.id, w.ws, other, id, ISSUER, PRINCIPLES)).toMatchObject({ ok: false, reason: 'suggestion_gone' })
  })

  it('stays in the deployment where it was made: another one neither shows, counts, saves nor replaces it', async () => {
    const w = await world()
    const id = await w.made(w.steward)
    const there = await w.connect(w.steward, { host: 'claude.ai', issuer: ELSEWHERE })
    expect(await w.suggest(there, { replaces: id, reason: 'x' })).toEqual({ ok: false, reason: 'replaces_gone', waiting: null })
    const theirs = await w.made(there, { content: 'Elsewhere' })
    expect(await w.look(w.steward, id, ELSEWHERE)).toMatchObject({ suggestion: null, others: [{ id: theirs }] })
    expect(await w.save(w.steward, id, undefined, ELSEWHERE)).toMatchObject({ ok: false, reason: 'suggestion_gone' })
    expect(await w.dismiss(w.steward, id, ELSEWHERE)).toEqual({ ok: false, reason: 'not_found' })
    const waiting = async (issuer: string | null) => (await readAttention(db.sql, w.steward.id, w.ws, issuer))!.items.map((i) => i.kind === 'knowledge_suggestions' && i.suggestionId)
    expect([await waiting(ISSUER), await waiting(ELSEWHERE), await waiting(null)]).toEqual([[id], [theirs], []])
  })
})

describe('Saving from one: an ordinary revision, the person’s own', () => {
  it('saves exactly what they chose, says which assistant it came from to everyone, and takes the suggestion with it', async () => {
    const w = await world()
    const id = await w.made(w.steward, { content: '# Principles\n\nBe REJECTED.\n\nBe clear.\n', reason: 'PRIVATE-reason' })
    const chosen = { ...PRINCIPLES, content: '# Principles\r\n\r\nBe kind, together.\r\n' }
    const saved = await w.save(w.steward, id, chosen)
    expect(saved).toMatchObject({ ok: true, document: { current: { revision: 2, content: '# Principles\n\nBe kind, together.\n', author: { you: true }, suggestedBy: 'Claude' } } })
    const seen = await getKnowledgeDocument(db.sql, w.member.id, w.ws, w.doc)
    expect(seen).toMatchObject({ current: { author: { you: false, name: 'Sam' }, suggestedBy: 'Claude' }, revisions: [{ revision: 2, suggestedBy: 'Claude' }, { revision: 1, suggestedBy: null }] })
    expect(JSON.stringify([seen, await compareKnowledgeRevisions(db.sql, w.member.id, w.ws, w.doc, 1, 2)])).not.toMatch(/REJECTED|PRIVATE-reason/)
    expect(await w.save(w.steward, id, chosen)).toEqual({ ok: false, reason: 'suggestion_gone', others: [] }) // once only
    expect((await readAttention(db.sql, w.steward.id, w.ws, ISSUER))!.total).toBe(0)
    // The next one, written without an assistant, says nothing of one.
    await w.edit('# Principles\n\nBe brief.\n', 2)
    expect(await w.revisions()).toEqual([[1, null], [2, 'claude.ai'], [3, null]])
  })

  it('makes no empty revision and takes nothing it couldn’t keep: the suggestion stays', async () => {
    const w = await world()
    const id = await w.made(w.steward)
    expect(await w.save(w.steward, id, PRINCIPLES)).toEqual({ ok: false, reason: 'unchanged' })
    expect(await w.save(w.steward, id, { ...PRINCIPLES, title: '' })).toMatchObject({ ok: false, reason: 'invalid_document' })
    expect(await w.revisions()).toEqual([[1, null]])
    expect((await w.look(w.steward, id))!.suggestion?.id).toBe(id)
  })

  it('never from a document that has moved on: read, dismissed, or replaced by its assistant from the current revision', async () => {
    const w = await world()
    const id = await w.made(w.steward)
    const chatgpt = await w.connect(w.steward)
    const others = await w.made(chatgpt, { content: 'Other' })
    expect(await w.save(w.steward, others, { ...PRINCIPLES, content: 'Other' })).toMatchObject({ ok: true }) // saving one outdates the other
    expect((await w.look(w.steward, id))!.suggestion).toMatchObject({ baseRevision: 1, currentRevision: 2, base: PRINCIPLES })
    expect(await w.save(w.steward, id)).toEqual({ ok: false, reason: 'stale', latest: 2 })
    expect(await w.revisions()).toHaveLength(2)
    expect((await readAttention(db.sql, w.steward.id, w.ws, ISSUER))!.total).toBe(1) // still waiting, until dismissed or replaced
    expect(await w.suggest(w.steward, { baseRevision: 2, content: 'Fresh' })).toEqual({ ok: false, reason: 'one_waiting', waiting: { id, baseRevision: 1 } })
    expect(await w.suggest(w.steward, { baseRevision: 2, content: 'Fresh', replaces: id })).toMatchObject({ ok: true, replaced: id })
  })

  it('is one transaction: when the revision can’t be written, the suggestion is still there, and the other way round', async () => {
    const w = await world()
    const id = await w.made(w.steward)
    // As if something failed after the revision was written: the removal refused.
    await db.sql`RESET ROLE`
    await db.sql`CREATE FUNCTION pg_temp.refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'refused'; END $$`
    await db.sql`CREATE TRIGGER refuse_for_test BEFORE DELETE ON orbit.knowledge_suggestions FOR EACH ROW EXECUTE FUNCTION pg_temp.refuse()`
    await db.sql`SET ROLE orbit_app`
    try {
      await expect(w.save(w.steward, id)).rejects.toThrow(/refused/)
    } finally {
      await db.sql`RESET ROLE`
      await db.sql`DROP TRIGGER refuse_for_test ON orbit.knowledge_suggestions`
      await db.sql`SET ROLE orbit_app`
    }
    expect(await w.revisions()).toEqual([[1, null]])
    expect(await w.save(w.steward, id)).toMatchObject({ ok: true })
  })
})
