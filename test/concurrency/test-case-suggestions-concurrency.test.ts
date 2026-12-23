// Test case suggestions (Mission 10.2) as truly concurrent PostgreSQL transactions (npm run test:concurrency;
// not part of npm test). Each call is Orbit's real domain function, in its own session as orbit_app; a
// controlling session ("X") holds the advisory lock the calls take turns on, so they wait at the same point,
// and pg_stat_activity proves who waits for whom: each scenario is reproducible rather than timing-dependent.
//   * A retry while the first is still being made: one suggestion, the retry answered with it.
//   * Makers racing for the last place: never more than 20 waiting.
//   * Adding one suggestion twice at once (two tabs, a double click): one Test case; the other makes nothing.
//   * Adding and dismissing at once: exactly one of them happens.
import { randomUUID } from 'node:crypto'
import { WORKSPACE_ACCESS_TERMS } from '../../shared/features/assistantAccess'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createConnection } from '../../server/assistant/connections'
import { allowWorkspace, setAssistantPolicy } from '../../server/utils/assistant-authority'
import { createDefinition } from '../../server/utils/definitions'
import { SUGGESTIONS_LOCK, SUGGESTIONS_WAITING_MAX, SUGGESTION_LOCK, dismissTestCaseSuggestion, suggestTestCase } from '../../server/utils/testCaseSuggestions'
import { createTestCase } from '../../server/utils/testCases'
import { createWorkflow } from '../../server/utils/workflows'
import { type Session, startPostgres } from './postgres'

const ISSUER = 'https://orbi-t.netlify.app'
let pg: Awaited<ReturnType<typeof startPostgres>>
let A: Session
let B: Session
let X: Session // controlling (superuser)
beforeAll(async () => {
  pg = await startPostgres()
  ;[A, B] = await Promise.all([pg.session('suggest'), pg.session('suggest too')])
  X = await pg.session('control', { superuser: true })
})
afterAll(() => pg?.stop())

let k = 0
/** A fresh workspace (as superuser): owner O and member M (the Workflow's maker), M's assistant permitted, taking part and allowed to suggest. */
async function world() {
  k++
  const db = pg.admin
  const user = async (name: string) =>
    (await db<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email) VALUES (${name + k}, ${`${name}${k}@example.com`}) RETURNING id`)[0]!
  const [O, M] = [await user('owner'), await user('maker')]
  const ws = await db.begin(async (tx) => {
    const [w] = await tx<{ id: string }[]>`INSERT INTO orbit.workspaces (name, created_by, owner_id) VALUES (${'Place ' + k}, ${O.id}, ${O.id}) RETURNING id`
    await tx`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${O.id}, ${w!.id}, 'admin'), (${M.id}, ${w!.id}, 'member')`
    return w!.id
  })
  const def = await createDefinition(db, O.id, ws, 'Person', [{ name: 'firstName', type: 'string' }])
  if (!def.ok) throw new Error('no Definition')
  const definition = { id: def.definition.id, version: 1 }
  const wf = await createWorkflow(db, M.id, ws, { name: 'Badges' })
  if (!wf.ok) throw new Error('no Workflow')
  const workflow = wf.workflow.id
  const grantId = `grant-${randomUUID()}`
  const connection = await db.begin((tx) => createConnection(tx, { userId: M.id, issuer: ISSUER, clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))
  await setAssistantPolicy(db, O.id, ws, 'suggest_test_cases', true)
  await allowWorkspace(db, M.id, connection, ws, ISSUER, WORKSPACE_ACCESS_TERMS) // access, including suggestions
  const who = { issuer: ISSUER, grantId, userId: M.id }
  const content = (name = 'No first name') => ({ name, input: { definition, value: {} }, expectation: { kind: 'refused', reason: 'invalid_value', issues: [{ problem: 'missing', path: ['firstName'] }] } })
  const suggest = (s: Session, name?: string) => suggestTestCase(s.sql, who, ws, workflow, content(name))
  const waiting = async () => (await db<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.test_case_suggestions WHERE workflow_id = ${workflow}`)[0]!.n
  const testCases = async () => (await db<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit.test_cases WHERE workflow_id = ${workflow}`)[0]!.n
  return { O, M, ws, workflow, definition, content, suggest, waiting, testCases }
}
/** X takes an advisory lock, in its own open transaction, until released. */
async function hold(key: string) {
  await X.sql`BEGIN`
  await X.sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`
}
const release = () => X.sql`ROLLBACK`

afterEach(async () => expect(await pg.waiting()).toBe(0)) // nothing left waiting: no stuck or deadlocked sessions

describe('making suggestions at once', () => {
  it('a retry while the first is still being made: it waits its turn, then is answered with the first; one suggestion', async () => {
    const w = await world()
    await hold(`${SUGGESTIONS_LOCK}${w.M.id}:${w.workflow}`)
    const first = w.suggest(A)
    await pg.waitsFor(A, X)
    const retry = w.suggest(B)
    await pg.waitsFor(B, X)
    await release()
    const [a, b] = await Promise.all([first, retry])
    if (!a.ok || !b.ok) throw new Error(JSON.stringify([a, b]))
    expect(a.suggestion.id).toBe(b.suggestion.id)
    expect([a.alreadyWaiting, b.alreadyWaiting].sort()).toEqual([false, true])
    expect(await w.waiting()).toBe(1)
  })

  it(`makers racing for the last place: never more than ${SUGGESTIONS_WAITING_MAX} waiting`, async () => {
    const w = await world()
    for (let i = 1; i < SUGGESTIONS_WAITING_MAX; i++) expect(await w.suggest(A, `Case ${i}`)).toMatchObject({ ok: true })
    await hold(`${SUGGESTIONS_LOCK}${w.M.id}:${w.workflow}`)
    const one = w.suggest(A, 'Last place')
    await pg.waitsFor(A, X)
    const other = w.suggest(B, 'Also last place')
    await pg.waitsFor(B, X)
    await release()
    const results = await Promise.all([one, other])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'too_many', waiting: SUGGESTIONS_WAITING_MAX }])
    expect(await w.waiting()).toBe(SUGGESTIONS_WAITING_MAX)
  })
})

describe('deciding about one suggestion at once', () => {
  it('adding it twice (two tabs, a double click): one Test case; the other waits its turn, then makes nothing', async () => {
    const w = await world()
    const made = await w.suggest(A)
    if (!made.ok) throw new Error(JSON.stringify(made))
    await hold(SUGGESTION_LOCK + made.suggestion.id)
    const add = (s: Session) => createTestCase(s.sql, w.M.id, w.ws, w.workflow, { ...w.content(), suggestion: made.suggestion.id })
    const first = add(A)
    await pg.waitsFor(A, X)
    const second = add(B)
    await pg.waitsFor(B, X)
    await release()
    const results = await Promise.all([first, second])
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'suggestion_gone', problems: [expect.any(String)] }])
    expect(await w.testCases()).toBe(1)
    expect(await w.waiting()).toBe(0)
  })

  it('adding and dismissing it at once: exactly one of them happens', async () => {
    const w = await world()
    const made = await w.suggest(A)
    if (!made.ok) throw new Error(JSON.stringify(made))
    await hold(SUGGESTION_LOCK + made.suggestion.id)
    const adding = createTestCase(A.sql, w.M.id, w.ws, w.workflow, { ...w.content(), suggestion: made.suggestion.id })
    await pg.waitsFor(A, X)
    const dismissing = dismissTestCaseSuggestion(B.sql, w.M.id, w.ws, w.workflow, made.suggestion.id)
    await pg.waitsFor(B, X)
    await release()
    const [added, dismissed] = await Promise.all([adding, dismissing])
    expect([added.ok, dismissed.ok].filter(Boolean)).toHaveLength(1)
    expect(await w.testCases()).toBe(added.ok ? 1 : 0)
    expect(await w.waiting()).toBe(0)
  })
})
