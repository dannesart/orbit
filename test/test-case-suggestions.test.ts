// Test case suggestions (Mission 10.2, migration 026), on Orbit's real migrations (PGlite). Orbit's domain
// functions run as orbit_app, as the server runs them; the database's own guarantees are tried directly (as
// orbit_app, and as the superuser where only a trigger stands in the way).
//   * Nothing until everything holds: the workspace's policy, the person's workspace access including
//     suggestions (access and its consent record, made together: both or neither), and their own authority
//     over the Workflow's Test cases. Access given earlier for reading only gains nothing until its person
//     updates it.
//   * A suggestion is not a Test case: never in the suite, its status or a run. Private to its person.
//   * Safe to retry; bounded (64 KiB, 20 waiting per person and Workflow).
//   * The Workflow's Input as it was then is recorded; a change is explained, never applied.
//   * Adding it makes the Test case as the person's and removes it, together; once only. Dismissing removes it.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createConnection } from '../server/assistant/connections'
import { WORKSPACE_ACCESS_TERMS } from '../shared/features/assistantAccess'
import {
  allowSuggestions, allowWorkspace, assistantWorkspaceAuthority, assistantWorkspaceCapabilities, endSuggestions, endWorkspace, getPersonalWorkspaceAccess, setAssistantPolicy,
} from '../server/utils/assistant-authority'
import { createDefinition, createDefinitionVersion } from '../server/utils/definitions'
import {
  SUGGESTIONS_WAITING_MAX, SUGGESTION_MAX_BYTES, dismissTestCaseSuggestion, getTestCaseSuggestion, listTestCaseSuggestions, suggestTestCase,
} from '../server/utils/testCaseSuggestions'
import { createTestCase, listTestCases } from '../server/utils/testCases'
import { parseTestCaseContent } from '../shared/features/testCases'
import { testStatus } from '../server/utils/testRuns'
import { createWorkflow, saveWorkflowDraft } from '../server/utils/workflows'
import { createWorkspace } from '../server/utils/workspaces'
import { startTestDatabase } from './db'

const ISSUER = 'https://orbi-t.netlify.app'
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const SUGGEST = 'suggest_test_cases' as const

let app: Awaited<ReturnType<typeof startTestDatabase>> // as orbit_app, as the server runs
let root: Awaited<ReturnType<typeof startTestDatabase>> // as the superuser
beforeAll(async () => { [app, root] = await Promise.all([startTestDatabase({ asApp: true }), startTestDatabase()]) }, 60_000)
afterAll(async () => { await Promise.all([app?.close(), root?.close()]) })

const SUCCEEDS = { kind: 'succeeds' } as const
const MISSING_FIRST_NAME = { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] } as const

/**
 * A workspace (on `db`) with an owner, a steward, the Workflow's maker (a member), another member and an
 * outsider, each with a live Claude connection; Person v1 and v2; a Workflow made by the maker, starting
 * with Person v1. Nothing is permitted or allowed yet.
 */
async function world(db = app.sql) {
  const person = async (name: string) => {
    const tag = `${name}-${randomUUID().slice(0, 8)}`
    const [row] = await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email, display_name) VALUES (${tag}, ${`${tag}@x.test`}, ${name}) RETURNING id`
    const grantId = `grant-${randomUUID()}`
    const connectionId = await db.begin((tx) => createConnection(tx, { userId: row!.id, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))
    return { id: row!.id, grantId, connectionId, who: { issuer: ISSUER, grantId, userId: row!.id } }
  }
  const [owner, steward, maker, member, outsider] = [await person('Olive'), await person('Sam'), await person('Mia'), await person('Oscar'), await person('Stan')]
  const ws = (await createWorkspace(db, owner.id, 'Place')).id
  await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws}, 'admin'), (${maker.id}, ${ws}, 'member'), (${member.id}, ${ws}, 'member')`
  const made = await createDefinition(db, owner.id, ws, 'Person', [{ name: 'firstName', type: 'string' }, { name: 'age', type: 'number', optional: true }])
  if (!made.ok) throw new Error(JSON.stringify(made))
  const person1 = { id: made.definition.id, version: 1 }
  const v2 = await createDefinitionVersion(db, owner.id, ws, person1.id, 1, [{ name: 'firstName', type: 'string' }, { name: 'lastName', type: 'string' }])
  if (!v2.ok) throw new Error(JSON.stringify(v2))
  const person2 = { id: person1.id, version: 2 }
  const wf = await createWorkflow(db, maker.id, ws, { name: 'Badges' })
  if (!wf.ok) throw new Error(JSON.stringify(wf))
  const workflow = wf.workflow.id
  const start = randomUUID()
  let revision = 1
  const startWith = async (definition: { id: string; version: number }) => {
    const saved = await saveWorkflowDraft(db, maker.id, ws, workflow, { basedOn: revision, name: 'Badges', description: '', graph: { steps: [{ id: start, kind: 'input', position: { x: 0, y: 0 }, definition }], connections: [] } })
    if (!saved.ok) throw new Error(JSON.stringify(saved))
    revision = saved.workflow.draft.revision
  }
  await startWith(person1)
  /** Everything for `p`'s assistant to suggest here: the workspace's policy, and `p`'s workspace access (which includes suggestions). */
  const enable = async (p: { id: string; connectionId: string }) => {
    expect(await setAssistantPolicy(db, owner.id, ws, SUGGEST, true)).toMatchObject({ ok: true })
    expect(await allowWorkspace(db, p.id, p.connectionId, ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true })
  }
  /** Access as it was given before suggestions were part of it, for reading only: a participation without a consent record. */
  const olderAccess = async (p: { id: string; connectionId: string }) => (await db<{ id: string }[]>`
    INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
    SELECT ${p.connectionId}, ${p.id}, ${ws}, m.id FROM orbit.memberships m WHERE m.user_id = ${p.id} AND m.workspace_id = ${ws}
    RETURNING id`)[0]!.id
  const content = (over: Record<string, unknown> = {}) => ({ name: 'A newcomer without a first name', input: { definition: person1, value: { age: 31 } }, expectation: MISSING_FIRST_NAME, ...over })
  const suggest = (p: { who: { issuer: string; grantId: string; userId: string } }, over: Record<string, unknown> = {}, where = workflow) => suggestTestCase(db, p.who, ws, where, content(over))
  const rows = () => db<{ id: string; user_id: string; name: string }[]>`SELECT id, user_id, name FROM orbit.test_case_suggestions WHERE workspace_id = ${ws} ORDER BY created_at, id`
  const consents = (p: { connectionId: string }) => db<{ ended_reason: string | null }[]>`
    SELECT s.ended_reason FROM orbit.assistant_suggestion_consents s JOIN orbit.assistant_workspace_participations a ON a.id = s.participation_id
     WHERE a.connection_id = ${p.connectionId} ORDER BY s.granted_at, s.id`.then((r) => r.map((c) => c.ended_reason))
  return { db, ws, owner, steward, maker, member, outsider, person1, person2, workflow, startWith, enable, olderAccess, content, suggest, rows, consents }
}

describe('Who may suggest: every condition, through one workspace access', () => {
  it('gains nothing until the workspace permits it and the person gives their assistant access; either ends it again', async () => {
    const w = await world()
    const NOT = { ok: false, reason: 'not_available' }
    expect(await w.suggest(w.maker)).toEqual(NOT) // nothing at all
    await setAssistantPolicy(w.db, w.owner.id, w.ws, SUGGEST, true)
    expect(await w.suggest(w.maker)).toEqual(NOT) // permitted, but no access: the policy alone lets no assistant in
    expect(await allowWorkspace(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true })
    // One decision: the access includes suggestions where the workspace permits them, with no second step.
    expect(await assistantWorkspaceCapabilities(w.db, { issuer: ISSUER, grantId: w.maker.grantId, userId: w.maker.id })).toEqual([{ id: w.ws, name: 'Place', capabilities: [SUGGEST] }])
    expect(await w.suggest(w.maker)).toMatchObject({ ok: true, alreadyWaiting: false, waiting: 1 })
    // A steward stops permitting it: refused from the next call; the person's access stays as it was given.
    await setAssistantPolicy(w.db, w.steward.id, w.ws, SUGGEST, false)
    expect(await w.suggest(w.maker, { name: 'Another' })).toEqual(NOT)
    await setAssistantPolicy(w.db, w.steward.id, w.ws, SUGGEST, true)
    expect(await w.suggest(w.maker, { name: 'Another' })).toMatchObject({ ok: true })
    // The person turns the workspace off: refused, with its consent record ended with it.
    await endWorkspace(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER)
    expect(await w.suggest(w.maker, { name: 'A third' })).toEqual(NOT)
    expect(await w.consents(w.maker)).toEqual(['participation_ended'])
    // Turning it on again is new access, given now: it includes suggestions again.
    await allowWorkspace(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)
    expect(await w.suggest(w.maker, { name: 'A third' })).toMatchObject({ ok: true })
    expect(await w.consents(w.maker)).toEqual(['participation_ended', null])
  })

  it('makes the access and its consent record together: both or neither', async () => {
    const w = await world(root.sql)
    await setAssistantPolicy(root.sql, w.owner.id, w.ws, SUGGEST, true)
    // The consent record can't be made (a trigger refuses it here): no access is left behind either.
    await root.sql`CREATE FUNCTION orbit.test_refuse_consent() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'consent refused for this test'; END $$`
    await root.sql`CREATE TRIGGER test_refuse_consent BEFORE INSERT ON orbit.assistant_suggestion_consents FOR EACH ROW EXECUTE FUNCTION orbit.test_refuse_consent()`
    try {
      await expect(allowWorkspace(root.sql, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).rejects.toThrow(/consent refused for this test/)
      expect(await root.sql`SELECT 1 FROM orbit.assistant_workspace_participations WHERE connection_id = ${w.maker.connectionId}`).toHaveLength(0)
    } finally {
      await root.sql`DROP TRIGGER test_refuse_consent ON orbit.assistant_suggestion_consents`
      await root.sql`DROP FUNCTION orbit.test_refuse_consent()`
    }
    expect(await allowWorkspace(root.sql, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true })
    expect(await w.consents(w.maker)).toEqual([null]) // both, now
    expect(await w.suggest(w.maker)).toMatchObject({ ok: true })
  })

  it('leaves access given earlier for reading only as it was, until its person updates it explicitly', async () => {
    const w = await world()
    const NOT = { ok: false, reason: 'not_available' }
    for (const c of [SUGGEST, 'read_workflows'] as const) await setAssistantPolicy(w.db, w.owner.id, w.ws, c, true)
    await w.olderAccess(w.maker)
    const reads = () => assistantWorkspaceAuthority(w.db, { ...w.maker.who, workspaceId: w.ws, capability: 'read_workflows' })
    expect(await reads()).not.toBeNull() // it reads, as it was given to
    expect(await w.suggest(w.maker)).toEqual(NOT) // and nothing more, though the workspace permits suggestions
    // Turning the workspace on again while it's on changes nothing: no consent is made for anyone.
    expect(await allowWorkspace(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true })
    expect(await w.suggest(w.maker)).toEqual(NOT)
    expect(await w.consents(w.maker)).toEqual([])
    let access = await getPersonalWorkspaceAccess(w.db, w.maker.id, ISSUER)
    expect(access.workspaces).toEqual([{ id: w.ws, name: 'Place', allows: [{ capability: 'read_workflows', label: 'Read Workflows' }], allowsSuggestions: true, allowsKnowledgeSuggestions: false, writesKnowledge: false }])
    expect(access.participations).toEqual([expect.objectContaining({ connectionId: w.maker.connectionId, workspaceId: w.ws, includesSuggestions: false })])
    // Update access: only the person, for their own assistant, where it has access.
    expect(await allowSuggestions(w.db, w.owner.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: false, reason: 'connection_not_found' }) // not theirs
    expect(await allowSuggestions(w.db, w.outsider.id, w.outsider.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: false, reason: 'not_found' })
    expect(await allowSuggestions(w.db, w.member.id, w.member.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: false, reason: 'not_taking_part' })
    expect(await allowSuggestions(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true })
    expect(await allowSuggestions(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true }) // again: nothing changes
    expect(await w.consents(w.maker)).toEqual([null])
    expect(await w.suggest(w.maker)).toMatchObject({ ok: true })
    access = await getPersonalWorkspaceAccess(w.db, w.maker.id, ISSUER)
    expect(access.participations[0]!.includesSuggestions).toBe(true)
    expect(access.workspaces[0]!.allows).toEqual([{ capability: 'read_workflows', label: 'Read Workflows' }]) // suggestions are never listed as a read
  })

  it('grants nothing without the terms offered now: neither new access nor an update, whatever already exists, before anything is looked up', async () => {
    const w = await world()
    await setAssistantPolicy(w.db, w.owner.id, w.ws, SUGGEST, true)
    const OUTDATED = { ok: false, reason: 'terms_outdated' }
    for (const terms of [undefined, null, '', 'reads', `${WORKSPACE_ACCESS_TERMS} `, { terms: WORKSPACE_ACCESS_TERMS }]) {
      expect(await allowWorkspace(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, terms), JSON.stringify(terms)).toEqual(OUTDATED)
    }
    expect(await w.db`SELECT 1 FROM orbit.assistant_workspace_participations WHERE connection_id = ${w.maker.connectionId}`).toHaveLength(0)
    await w.olderAccess(w.maker) // access given earlier, for reading only
    for (const terms of [undefined, 'reads']) {
      expect(await allowWorkspace(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, terms)).toEqual(OUTDATED)
      expect(await allowSuggestions(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, terms)).toEqual(OUTDATED)
    }
    expect(await w.consents(w.maker)).toEqual([])
    expect(await w.suggest(w.maker)).toEqual({ ok: false, reason: 'not_available' })
    // The terms come first: whoever asks without them learns nothing else.
    expect(await allowWorkspace(w.db, w.outsider.id, w.outsider.connectionId, w.ws, ISSUER, undefined)).toEqual(OUTDATED)
  })

  it('honours a revocation from a page opened before: suggestions end, the access stays for reading only, waiting suggestions stay', async () => {
    const w = await world()
    for (const c of [SUGGEST, 'read_workflows'] as const) await setAssistantPolicy(w.db, w.owner.id, w.ws, c, true)
    await allowWorkspace(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)
    expect(await w.suggest(w.maker)).toMatchObject({ ok: true })
    expect(await endSuggestions(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER)).toEqual({ ok: true })
    expect(await endSuggestions(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER)).toEqual({ ok: true }) // again: nothing changes
    expect(await w.consents(w.maker)).toEqual(['revoked'])
    expect(await w.suggest(w.maker, { name: 'After' })).toEqual({ ok: false, reason: 'not_available' })
    expect(await assistantWorkspaceAuthority(w.db, { ...w.maker.who, workspaceId: w.ws, capability: 'read_workflows' })).not.toBeNull()
    expect((await listTestCaseSuggestions(w.db, w.maker.id, w.ws, w.workflow))!.suggestions).toHaveLength(1)
    expect((await getPersonalWorkspaceAccess(w.db, w.maker.id, ISSUER)).participations).toEqual([expect.objectContaining({ includesSuggestions: false, suggests: false })])
    // Only their own connection, where they belong.
    expect(await endSuggestions(w.db, w.owner.id, w.maker.connectionId, w.ws, ISSUER)).toEqual({ ok: false, reason: 'connection_not_found' })
    expect(await endSuggestions(w.db, w.outsider.id, w.outsider.connectionId, w.ws, ISSUER)).toEqual({ ok: false, reason: 'not_found' })
    // Update access includes them again, as for any access for reading only.
    expect(await allowSuggestions(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER, WORKSPACE_ACCESS_TERMS)).toEqual({ ok: true })
    expect(await w.suggest(w.maker, { name: 'After' })).toMatchObject({ ok: true })
    expect(await w.consents(w.maker)).toEqual(['revoked', null])
  })

  it('keeps a consent given earlier as it was: access with one keeps suggesting, with nothing to update', async () => {
    const w = await world()
    await setAssistantPolicy(w.db, w.owner.id, w.ws, SUGGEST, true)
    const id = await w.olderAccess(w.maker)
    await w.db`INSERT INTO orbit.assistant_suggestion_consents (participation_id) VALUES (${id})` // its person turned suggestions on, then
    expect((await getPersonalWorkspaceAccess(w.db, w.maker.id, ISSUER)).participations[0]!.includesSuggestions).toBe(true)
    expect(await w.suggest(w.maker)).toMatchObject({ ok: true })
  })

  it('never exceeds its person: only where they may write the Workflow’s Test cases themselves', async () => {
    const w = await world()
    for (const p of [w.owner, w.steward, w.maker, w.member]) await w.enable(p)
    expect(await w.suggest(w.member)).toEqual({ ok: false, reason: 'not_found' }) // a member who didn't make it
    for (const p of [w.owner, w.steward, w.maker]) expect(await w.suggest(p)).toMatchObject({ ok: true })
    expect(await w.suggest(w.maker, {}, randomUUID())).toEqual({ ok: false, reason: 'not_found' })
    expect(await suggestTestCase(w.db, w.outsider.who, w.ws, w.workflow, w.content())).toEqual({ ok: false, reason: 'not_available' })
  })
})

describe('A suggestion is not a Test case', () => {
  it('is never in the suite, its status or its count; only its person sees it, as it was suggested', async () => {
    const w = await world()
    await w.enable(w.maker)
    await w.enable(w.owner)
    const made = await w.suggest(w.maker)
    if (!made.ok) throw new Error(JSON.stringify(made))
    expect((await listTestCases(w.db, w.maker.id, w.ws, w.workflow))!.testCases).toEqual([])
    expect((await testStatus(w.db, w.maker.id, w.ws, w.workflow))!.testCases).toEqual([])
    expect((await w.db`SELECT 1 FROM orbit.test_cases WHERE workspace_id = ${w.ws}`).length).toBe(0)
    const mine = (await listTestCaseSuggestions(w.db, w.maker.id, w.ws, w.workflow))!
    expect(mine.suggestions).toEqual([{
      id: made.suggestion.id, name: 'A newcomer without a first name', definition: w.person1, expectation: MISSING_FIRST_NAME,
      suggestedAt: expect.any(String), suggestedBy: 'Claude', inputChanged: null,
    }])
    expect(mine.suggestions[0]).not.toHaveProperty('value') // a listing never holds a Value
    expect(JSON.stringify(mine)).not.toMatch(/"age"/)
    const one = (await getTestCaseSuggestion(w.db, w.maker.id, w.ws, w.workflow, made.suggestion.id))!
    expect(one).toMatchObject({ value: { age: 31 }, mayAdd: true, workflowId: w.workflow })
    // Private: the owner, who may see and write every Test case here, sees none of it.
    expect((await listTestCaseSuggestions(w.db, w.owner.id, w.ws, w.workflow))!.suggestions).toEqual([])
    expect(await getTestCaseSuggestion(w.db, w.owner.id, w.ws, w.workflow, made.suggestion.id)).toBeNull()
    expect(await dismissTestCaseSuggestion(w.db, w.owner.id, w.ws, w.workflow, made.suggestion.id)).toEqual({ ok: false, reason: 'not_found' })
    expect(await createTestCase(w.db, w.owner.id, w.ws, w.workflow, { ...w.content(), suggestion: made.suggestion.id })).toMatchObject({ ok: false, reason: 'suggestion_gone' })
    expect(await listTestCaseSuggestions(w.db, w.outsider.id, w.ws, w.workflow)).toBeNull()
    expect((await w.rows()).length).toBe(1)
  })

  it('records what the Workflow’s Input started with then: a change since is explained, never applied', async () => {
    const w = await world()
    await w.enable(w.maker)
    const made = await w.suggest(w.maker)
    if (!made.ok) throw new Error(JSON.stringify(made))
    await w.startWith(w.person2)
    const [listed] = (await listTestCaseSuggestions(w.db, w.maker.id, w.ws, w.workflow))!.suggestions
    expect(listed!.inputChanged).toEqual({ then: w.person1, now: w.person2 })
    expect(listed!.definition).toEqual(w.person1) // still exactly as suggested
    expect((await getTestCaseSuggestion(w.db, w.maker.id, w.ws, w.workflow, made.suggestion.id))!.definition).toEqual(w.person1)
    await w.startWith(w.person1) // back as it was: nothing to explain
    expect((await listTestCaseSuggestions(w.db, w.maker.id, w.ws, w.workflow))!.suggestions[0]!.inputChanged).toBeNull()
  })
})

describe('Safe to retry, and bounded', () => {
  it('answers the same suggestion again with the one already waiting: never two', async () => {
    const w = await world()
    await w.enable(w.maker)
    const first = await w.suggest(w.maker)
    const again = await w.suggest(w.maker)
    if (!first.ok || !again.ok) throw new Error('refused')
    expect(again).toEqual({ ok: true, suggestion: first.suggestion, alreadyWaiting: true, waiting: 1 })
    // Key order and whitespace aren't information (jsonb), so a retry that writes them differently is the same.
    const reordered = await suggestTestCase(w.db, w.maker.who, w.ws, w.workflow, { name: 'A newcomer without a first name', input: { value: { age: 31 }, definition: w.person1 }, expectation: { issues: [{ path: ['firstName'], problem: 'missing' }], reason: 'invalid_value', kind: 'refused' } })
    expect(reordered).toMatchObject({ ok: true, alreadyWaiting: true, suggestion: first.suggestion })
    expect(await w.suggest(w.maker, { expectation: SUCCEEDS })).toMatchObject({ ok: true, alreadyWaiting: false, waiting: 2 }) // anything different is another
    expect((await w.rows()).length).toBe(2)
  })

  it(`keeps at most ${SUGGESTIONS_WAITING_MAX} waiting per person and Workflow, each at most ${SUGGESTION_MAX_BYTES / 1024} KiB, checked as a Test case is`, async () => {
    const w = await world()
    await w.enable(w.maker)
    await w.enable(w.owner)
    for (let i = 1; i <= SUGGESTIONS_WAITING_MAX; i++) expect(await w.suggest(w.maker, { name: `Case ${i}` })).toMatchObject({ ok: true, waiting: i })
    expect(await w.suggest(w.maker, { name: 'One too many' })).toEqual({ ok: false, reason: 'too_many', waiting: SUGGESTIONS_WAITING_MAX })
    expect(await w.suggest(w.maker, { name: 'Case 3' })).toMatchObject({ ok: true, alreadyWaiting: true }) // a retry is still answered
    expect(await w.suggest(w.owner, { name: 'Someone else’s' })).toMatchObject({ ok: true, waiting: 1 }) // per person
    const big = { firstName: 'x'.repeat(SUGGESTION_MAX_BYTES) }
    expect(await w.suggest(w.owner, { input: { definition: w.person1, value: big } })).toEqual({ ok: false, reason: 'too_large' })
    expect(await w.suggest(w.owner, { name: '' })).toMatchObject({ ok: false, reason: 'invalid_test_case' })
    expect(await w.suggest(w.owner, { expectation: { kind: 'maybe' } })).toMatchObject({ ok: false, reason: 'invalid_test_case' })
    const elsewhere = (await createWorkspace(w.db, w.outsider.id, 'Elsewhere')).id
    const theirs = await createDefinition(w.db, w.outsider.id, elsewhere, 'Theirs', [{ name: 'name', type: 'string' }])
    if (!theirs.ok) throw new Error('no Definition')
    expect(await w.suggest(w.owner, { input: { definition: { id: theirs.definition.id, version: 1 }, value: {} } }))
      .toEqual({ ok: false, reason: 'invalid_test_case', problems: ['That Definition version isn’t one of this workspace’s.'] })
  })
})

describe('The 64 KiB limit, exactly', () => {
  it('takes a suggestion of exactly 64 KiB as compact JSON, and refuses one byte more', async () => {
    const w = await world()
    await w.enable(w.maker)
    const sized = (n: number) => w.content({ name: 'At the limit', input: { definition: w.person1, value: { firstName: 'x'.repeat(n) } } })
    const parsed = parseTestCaseContent(sized(0))
    if (!parsed.ok) throw new Error('unparsable')
    const room = SUGGESTION_MAX_BYTES - new TextEncoder().encode(JSON.stringify(parsed.value)).length
    const exact = parseTestCaseContent(sized(room))
    expect(exact.ok && new TextEncoder().encode(JSON.stringify(exact.value)).length).toBe(SUGGESTION_MAX_BYTES)
    expect(await suggestTestCase(w.db, w.maker.who, w.ws, w.workflow, sized(room))).toMatchObject({ ok: true })
    expect(await suggestTestCase(w.db, w.maker.who, w.ws, w.workflow, sized(room + 1))).toEqual({ ok: false, reason: 'too_large' })
    expect(SUGGESTION_MAX_BYTES).toBe(64 * 1024)
  })
})

describe('Adding it to the suite, or dismissing it', () => {
  it('makes the Test case from what the person sends, as theirs, and removes the suggestion with it: once only', async () => {
    const w = await world()
    await w.enable(w.maker)
    const made = await w.suggest(w.maker)
    if (!made.ok) throw new Error(JSON.stringify(made))
    // Refused for something else: nothing made, the suggestion still waits.
    expect(await createTestCase(w.db, w.maker.id, w.ws, w.workflow, { ...w.content({ name: '' }), suggestion: made.suggestion.id })).toMatchObject({ ok: false, reason: 'invalid_test_case' })
    expect((await w.rows()).length).toBe(1)
    // Reviewed and changed, then added.
    const added = await createTestCase(w.db, w.maker.id, w.ws, w.workflow, { ...w.content({ name: 'No first name, aged 31' }), suggestion: made.suggestion.id })
    if (!added.ok) throw new Error(JSON.stringify(added))
    expect(added.testCase).toMatchObject({ createdBy: { you: true }, current: { revision: 1, name: 'No first name, aged 31', author: { you: true } } })
    expect(await w.rows()).toEqual([])
    // A second add (another tab, a second click) makes nothing.
    expect(await createTestCase(w.db, w.maker.id, w.ws, w.workflow, { ...w.content(), suggestion: made.suggestion.id }))
      .toEqual({ ok: false, reason: 'suggestion_gone', problems: [expect.stringContaining('isn’t waiting any more')] })
    expect((await listTestCases(w.db, w.maker.id, w.ws, w.workflow))!.testCases.map((t) => t.name)).toEqual(['No first name, aged 31'])
    expect(await createTestCase(w.db, w.maker.id, w.ws, w.workflow, { ...w.content(), suggestion: 'not-an-id' })).toMatchObject({ ok: false, reason: 'suggestion_gone' })
    // No visible assistant attribution afterwards: the Test case is simply the person's.
    expect(JSON.stringify(added.testCase)).not.toMatch(/Claude|suggest/i)
  })

  it('keeps it waiting when its person may no longer add it, and lets them dismiss it for good', async () => {
    const w = await world()
    await w.enable(w.steward)
    const made = await w.suggest(w.steward)
    if (!made.ok) throw new Error(JSON.stringify(made))
    // The steward becomes a member: the Workflow is the maker's, so they may no longer write its Test cases.
    await w.db`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${w.steward.id} AND workspace_id = ${w.ws}`
    expect((await getTestCaseSuggestion(w.db, w.steward.id, w.ws, w.workflow, made.suggestion.id))!.mayAdd).toBe(false)
    expect(await createTestCase(w.db, w.steward.id, w.ws, w.workflow, { ...w.content(), suggestion: made.suggestion.id })).toEqual({ ok: false, reason: 'forbidden' })
    expect((await w.rows()).length).toBe(1) // still waiting
    expect(await dismissTestCaseSuggestion(w.db, w.steward.id, w.ws, w.workflow, made.suggestion.id)).toEqual({ ok: true })
    expect(await dismissTestCaseSuggestion(w.db, w.steward.id, w.ws, w.workflow, made.suggestion.id)).toEqual({ ok: false, reason: 'not_found' })
    expect(await w.rows()).toEqual([])
    expect((await listTestCases(w.db, w.steward.id, w.ws, w.workflow))!.testCases).toEqual([])
  })

  it('goes with its person’s membership; turning the workspace off keeps what already waits', async () => {
    const w = await world()
    await w.enable(w.maker)
    await w.suggest(w.maker)
    await endWorkspace(w.db, w.maker.id, w.maker.connectionId, w.ws, ISSUER)
    expect((await listTestCaseSuggestions(w.db, w.maker.id, w.ws, w.workflow))!.suggestions).toHaveLength(1)
    await w.db`DELETE FROM orbit.memberships WHERE user_id = ${w.maker.id} AND workspace_id = ${w.ws}`
    expect(await w.rows()).toEqual([])
  })
})

describe('What the database holds, whatever code writes', () => {
  it('never changes a suggestion, gives orbit_app no way to, and makes one only under consent, within the bound, never twice', async () => {
    const w = await world(root.sql)
    await w.enable(w.maker)
    const made = await w.suggest(w.maker)
    if (!made.ok) throw new Error(JSON.stringify(made))
    await expect(root.sql`UPDATE orbit.test_case_suggestions SET name = 'Changed' WHERE id = ${made.suggestion.id}`).rejects.toThrow(/kept as it was made/)
    const copy = (participation: string | null, name: string) => root.sql`
      INSERT INTO orbit.test_case_suggestions (workspace_id, workflow_id, user_id, membership_id, participation_id, name, input_definition_id, input_definition_version, input_value, expectation)
      SELECT t.workspace_id, t.workflow_id, t.user_id, t.membership_id, coalesce(${participation}::uuid, t.participation_id), ${name}, t.input_definition_id, t.input_definition_version, t.input_value, t.expectation
        FROM orbit.test_case_suggestions t WHERE t.id = ${made.suggestion.id}`
    await expect(copy(null, 'A newcomer without a first name')).rejects.toThrow(/already waiting/)
    for (let i = 2; i <= SUGGESTIONS_WAITING_MAX; i++) await copy(null, `Copy ${i}`)
    await expect(copy(null, 'One too many')).rejects.toThrow(/At most 20/)
    await root.sql`DELETE FROM orbit.test_case_suggestions WHERE name = 'Copy 20'`
    // Access in force without its consent record in force (as access given for reading only): the database refuses it too.
    await root.sql`UPDATE orbit.assistant_suggestion_consents s SET ended_at = now(), ended_reason = 'revoked'
      FROM orbit.assistant_workspace_participations a WHERE s.participation_id = a.id AND a.connection_id = ${w.maker.connectionId} AND s.ended_at IS NULL`
    await expect(copy(null, 'After consent ended')).rejects.toThrow(/consent to suggestions/)
    const [consent] = await root.sql<{ id: string }[]>`SELECT s.id FROM orbit.assistant_suggestion_consents s JOIN orbit.assistant_workspace_participations a ON a.id = s.participation_id WHERE a.connection_id = ${w.maker.connectionId}`
    await expect(root.sql`UPDATE orbit.assistant_suggestion_consents SET ended_reason = 'participation_ended' WHERE id = ${consent!.id}`).rejects.toThrow(/history can.t change/)
    // As orbit_app: no update at all.
    await expect(app.sql`UPDATE orbit.test_case_suggestions SET name = 'x' WHERE false`).rejects.toThrow(/permission denied/)
  })
})
