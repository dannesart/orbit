// Workspace assistant authority (migrations 014–016), on Orbit's real migrations (PGlite), as the
// least-privileged orbit_app. A connection is identity, not authority. Personal settings decides WHERE
// (the person gives their own connection access to a workspace), the workspace decides WHAT (its owner's
// and stewards' policy), and Orbit enforces both, with the person's own permissions, at every access.
// Participation covers ordinary reads (and, through the consent record made with it, exactly Suggest Test
// cases: test/test-case-suggestions.test.ts); the policy changes effective access without ending it;
// ending it, losing membership or disconnecting ends it, and nothing brings it back by itself.
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createConnection, disconnect } from '../server/assistant/connections'
import { WORKSPACE_ACCESS_TERMS } from '../shared/features/assistantAccess'
import { type AssistantCapability, mayChangeAssistantPolicy, mayUseAssistantCapability } from '../server/utils/authority'
import {
  ASSISTANT_CAPABILITIES, KNOWLEDGE_CONSENT_COVERS, PARTICIPATION_COVERS, SUGGESTION_CONSENT_COVERS, allowWorkspace, assistantAuthorizedWorkspaces, assistantWorkspaceAuthority, assistantWorkspaceCapabilities, endWorkspace,
  getPersonalWorkspaceAccess, getWorkspaceAssistants, knowledgeConsentCovers, participationCovers, setAssistantPolicy, suggestionConsentCovers,
} from '../server/utils/assistant-authority'
import { transferOwnership } from '../server/utils/ownership'
import { createWorkspace } from '../server/utils/workspaces'
import { startTestDatabase } from './db'

const ISSUER = 'https://orbi-t.netlify.app'
const OTHER_ISSUER = 'https://deploy-preview-70--orbi-t.netlify.app'
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const READ = 'read_definitions' as const
const FEATURES = 'read_features' as const
const KNOWLEDGE = 'read_knowledge' as const
const WORKFLOWS = 'read_workflows' as const
const SUGGEST = 'suggest_test_cases' as const
const SUGGEST_KNOWLEDGE = 'suggest_knowledge_changes' as const

let db: Awaited<ReturnType<typeof startTestDatabase>>
const sql = () => db.sql
beforeAll(async () => { db = await startTestDatabase({ asApp: true }) }, 60_000)
afterAll(async () => { await db?.close() })

async function person(name: string) {
  const tag = `${name}-${randomUUID().slice(0, 8)}`
  const [row] = await sql()<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email, display_name) VALUES (${tag}, ${`${tag}@x.test`}, ${name}) RETURNING id`
  return row!.id
}
async function join(userId: string, workspaceId: string, role: 'admin' | 'member' = 'member') {
  const [m] = await sql()<{ id: string }[]>`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${userId}, ${workspaceId}, ${role}) RETURNING id`
  return m!.id
}
const leave = (userId: string, workspaceId: string) => sql()`DELETE FROM orbit.memberships WHERE user_id = ${userId} AND workspace_id = ${workspaceId}`
async function connect(userId: string, issuer = ISSUER) {
  const grantId = `grant-${randomUUID()}`
  const id = await sql().begin((tx) => createConnection(tx, { userId, issuer, clientId: CLAUDE, clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))
  return { id, grantId }
}
/** An owner, a steward and a member in a fresh workspace, each with a live connection. */
async function world() {
  const owner = await person('Owner')
  const steward = await person('Steward')
  const member = await person('Member')
  const ws = (await createWorkspace(sql(), owner, 'W')).id
  await join(steward, ws, 'admin')
  await join(member, ws, 'member')
  return { ws, owner, steward, member, conn: { owner: await connect(owner), steward: await connect(steward), member: await connect(member) } }
}
const access = (userId: string, grantId: string, workspaceId: string, issuer = ISSUER, capability: AssistantCapability = READ) =>
  assistantWorkspaceAuthority(sql(), { issuer, grantId, userId, workspaceId, capability })
const allow = (userId: string, connectionId: string, workspaceId: string, issuer = ISSUER) => allowWorkspace(sql(), userId, connectionId, workspaceId, issuer, WORKSPACE_ACCESS_TERMS)
/** Every participation of a connection in a workspace, oldest first: null while in force, else why it ended. */
const participations = async (connectionId: string, workspaceId: string) =>
  (await sql()<{ ended_reason: string | null }[]>`
    SELECT ended_reason FROM orbit.assistant_workspace_participations WHERE connection_id = ${connectionId} AND workspace_id = ${workspaceId} ORDER BY granted_at, id`).map((r) => r.ended_reason)

describe('authority rules', () => {
  it('lets the owner and stewards change the policy, members not; every member may use Read Definitions and Read Features themselves', () => {
    expect(mayChangeAssistantPolicy({ userId: 'o', role: 'admin', owner: true })).toBe(true)
    expect(mayChangeAssistantPolicy({ userId: 's', role: 'admin', owner: false })).toBe(true)
    expect(mayChangeAssistantPolicy({ userId: 'm', role: 'member', owner: false })).toBe(false)
    for (const role of ['admin', 'member'] as const) {
      for (const capability of [READ, FEATURES, KNOWLEDGE, WORKFLOWS]) expect(mayUseAssistantCapability({ userId: 'x', role, owner: false }, capability)).toBe(true)
      // Suggesting Knowledge changes: whoever may write Knowledge themselves, the owner and stewards.
      expect(mayUseAssistantCapability({ userId: 'x', role, owner: false }, SUGGEST_KNOWLEDGE)).toBe(role === 'admin')
    }
  })

  it('lets participation cover ordinary reads only: never sensitive reads, writes or execution, nor anything unknown', () => {
    expect(PARTICIPATION_COVERS).toEqual(['read'])
    // The ordinary reads, and the two kinds of suggestion: a class of its own, which participation alone never covers.
    expect(ASSISTANT_CAPABILITIES.map((c) => [c.capability, c.class])).toEqual([[READ, 'read'], [FEATURES, 'read'], [KNOWLEDGE, 'read'], [WORKFLOWS, 'read'], [SUGGEST, 'suggest'], [SUGGEST_KNOWLEDGE, 'suggest']])
    for (const c of [SUGGEST, SUGGEST_KNOWLEDGE]) expect(participationCovers(c)).toBe(false)
    // Each kind has its own consent record, covering exactly itself: neither covers the other.
    expect(KNOWLEDGE_CONSENT_COVERS).toEqual([SUGGEST_KNOWLEDGE])
    expect([knowledgeConsentCovers(SUGGEST_KNOWLEDGE), knowledgeConsentCovers(SUGGEST), suggestionConsentCovers(SUGGEST_KNOWLEDGE)]).toEqual([true, false, false])
    for (const c of [READ, FEATURES, KNOWLEDGE, WORKFLOWS, 'suggest', '', null, undefined, 'toString']) expect(knowledgeConsentCovers(c)).toBe(false)
    // The suggestion consent record covers exactly Suggest Test cases: named, never the class. A suggestion
    // type introduced later, as it would be described, isn't covered by any consent given before it.
    expect(SUGGESTION_CONSENT_COVERS).toEqual([SUGGEST])
    expect(suggestionConsentCovers(SUGGEST)).toBe(true)
    for (const c of [READ, FEATURES, KNOWLEDGE, WORKFLOWS]) expect(suggestionConsentCovers(c)).toBe(false)
    const later = { capability: 'suggest_workflow_changes', class: 'suggest' as const }
    expect(suggestionConsentCovers(later.capability, [...ASSISTANT_CAPABILITIES, later])).toBe(false)
    expect(participationCovers(later.capability, [...ASSISTANT_CAPABILITIES, later])).toBe(false)
    for (const unknown of ['suggest', 'all', '', null, undefined, 'toString']) expect(suggestionConsentCovers(unknown)).toBe(false)
    expect(participationCovers(KNOWLEDGE)).toBe(true)
    expect(participationCovers(WORKFLOWS)).toBe(true)
    expect(participationCovers(READ)).toBe(true)
    expect(participationCovers(FEATURES)).toBe(true)
    // Capabilities of other classes, as they'd be described, are never covered.
    const others = [
      { capability: 'read_secrets', class: 'sensitive_read' as const },
      { capability: 'write_definitions', class: 'write' as const },
      { capability: 'run_workflows', class: 'execute' as const },
    ]
    for (const o of others) expect(participationCovers(o.capability, [...ASSISTANT_CAPABILITIES, ...others]), o.class).toBe(false)
    for (const unknown of ['write_definitions', 'all', '', null, undefined, 'toString']) expect(participationCovers(unknown)).toBe(false)
  })
})

describe('workspace policy', () => {
  it('is disabled by default, changed by the owner and stewards (members not), and enabling it lets no assistant in by itself', async () => {
    const w = await world()
    expect(await getWorkspaceAssistants(sql(), w.member, w.ws)).toEqual({ canChangePolicy: false, policy: [
      expect.objectContaining({ capability: READ, label: 'Read Definitions', enabled: false }),
      expect.objectContaining({ capability: FEATURES, label: 'Read Features', description: 'Discover and read Feature specifications.', enabled: false }),
      expect.objectContaining({ capability: KNOWLEDGE, label: 'Read Knowledge', description: 'Discover, search and read Knowledge documents.', enabled: false }),
      expect.objectContaining({ capability: WORKFLOWS, label: 'Read Workflows', enabled: false }), // a new capability: disabled until the owner permits it
      expect.objectContaining({ capability: SUGGEST, label: 'Suggest Test cases', enabled: false }),
      expect.objectContaining({ capability: SUGGEST_KNOWLEDGE, label: 'Suggest Knowledge changes', enabled: false }),
    ] })
    for (const capability of [READ, FEATURES, KNOWLEDGE, WORKFLOWS, SUGGEST, SUGGEST_KNOWLEDGE]) {
      expect(await setAssistantPolicy(sql(), w.member, w.ws, capability, true), capability).toEqual({ ok: false, reason: 'forbidden' })
    }
    expect(await setAssistantPolicy(sql(), w.member, w.ws, READ, false)).toEqual({ ok: false, reason: 'forbidden' })
    expect((await sql()`SELECT 1 FROM orbit.workspace_assistant_policies WHERE workspace_id = ${w.ws}`).length).toBe(0)
    // A steward may permit and stop permitting every capability, each recorded as theirs.
    for (const capability of [FEATURES, KNOWLEDGE, WORKFLOWS, SUGGEST, SUGGEST_KNOWLEDGE]) {
      expect(await setAssistantPolicy(sql(), w.steward, w.ws, capability, true), capability).toEqual({ ok: true, capability, enabled: true })
      expect(await setAssistantPolicy(sql(), w.steward, w.ws, capability, false), capability).toEqual({ ok: true, capability, enabled: false })
    }
    expect(await sql()<{ n: number }[]>`
      SELECT count(*)::int AS n FROM orbit.workspace_assistant_policies WHERE workspace_id = ${w.ws} AND enabled_by = ${w.steward} AND disabled_by = ${w.steward}`).toEqual([{ n: 5 }])
    expect((await getWorkspaceAssistants(sql(), w.steward, w.ws))!.canChangePolicy).toBe(true)
    expect((await getWorkspaceAssistants(sql(), w.member, w.ws))!.canChangePolicy).toBe(false)
    expect(await setAssistantPolicy(sql(), await person('Outsider'), w.ws, READ, true)).toEqual({ ok: false, reason: 'not_found' })
    expect(await setAssistantPolicy(sql(), w.owner, w.ws, 'all', true)).toEqual({ ok: false, reason: 'invalid_capability' })
    expect(await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)).toEqual({ ok: true, capability: READ, enabled: true })
    expect(await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)).toMatchObject({ ok: true }) // already: nothing changes
    expect((await sql()`SELECT 1 FROM orbit.workspace_assistant_policies WHERE workspace_id = ${w.ws} AND disabled_at IS NULL`).length).toBe(1) // one in force (the steward's earlier ones ended)
    for (const who of ['owner', 'steward', 'member'] as const) expect(await access(w[who], w.conn[who].grantId, w.ws), who).toBeNull()
    expect((await getWorkspaceAssistants(sql(), w.owner, w.ws))!.canChangePolicy).toBe(true)
    expect(await getWorkspaceAssistants(sql(), await person('Outsider'), w.ws)).toBeNull()
  })
})

describe('participation', () => {
  it('is the person’s own live connection, in a workspace they belong to, in this deployment; owners too; even while nothing is allowed', async () => {
    const w = await world()
    // Nothing is allowed yet: taking part is still the person's to choose, and gives no access yet.
    expect(await allow(w.member, w.conn.member.id, w.ws)).toEqual({ ok: true })
    expect(await participations(w.conn.member.id, w.ws)).toEqual([null])
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toBeNull()

    // Someone else's connection, an unknown one, another deployment's, an outsider: no.
    expect(await allow(w.member, w.conn.steward.id, w.ws)).toEqual({ ok: false, reason: 'connection_not_found' })
    expect(await allow(w.member, randomUUID(), w.ws)).toEqual({ ok: false, reason: 'connection_not_found' })
    const elsewhere = await connect(w.member, OTHER_ISSUER)
    expect(await allow(w.member, elsewhere.id, w.ws)).toEqual({ ok: false, reason: 'connection_not_found' })
    const outsider = await person('Outsider')
    expect(await allow(outsider, (await connect(outsider)).id, w.ws)).toEqual({ ok: false, reason: 'not_found' })
    expect(await allow(w.member, w.conn.member.id, 'not-a-workspace')).toEqual({ ok: false, reason: 'not_found' })

    // Once the workspace allows it, the participation gives access: that connection's, in that deployment, only.
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toEqual({ participationId: expect.any(String) })
    expect(await allow(w.member, w.conn.member.id, w.ws)).toEqual({ ok: true }) // already: nothing changes
    expect(await participations(w.conn.member.id, w.ws)).toEqual([null])
    expect(await access(w.member, elsewhere.grantId, w.ws)).toBeNull()
    expect(await access(w.member, w.conn.member.grantId, w.ws, OTHER_ISSUER)).toBeNull()
    // The owner's assistant isn't let in by owning the workspace.
    expect(await access(w.owner, w.conn.owner.grantId, w.ws)).toBeNull()
    expect(await allow(w.owner, w.conn.owner.id, w.ws)).toEqual({ ok: true })
    expect(await access(w.owner, w.conn.owner.grantId, w.ws)).not.toBeNull()
  })

  it('never authorizes a capability participation doesn’t cover, whatever else holds', async () => {
    const w = await world()
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    await allow(w.member, w.conn.member.id, w.ws)
    expect(await access(w.member, w.conn.member.grantId, w.ws)).not.toBeNull()
    for (const other of ['write_definitions', 'read_secrets', 'run_workflows', 'all']) {
      expect(await access(w.member, w.conn.member.grantId, w.ws, ISSUER, other as AssistantCapability), other).toBeNull()
      expect(await assistantAuthorizedWorkspaces(sql(), { issuer: ISSUER, grantId: w.conn.member.grantId, userId: w.member, capability: other as AssistantCapability }), other).toEqual([])
    }
  })

  it('is only ever recorded for what it names, whatever code writes it', async () => {
    const w = await world()
    const [m] = await sql()<{ id: string }[]>`SELECT id FROM orbit.memberships WHERE workspace_id = ${w.ws} AND user_id = ${w.member}`
    const insert = (over: Record<string, string>) => sql()`INSERT INTO orbit.assistant_workspace_participations ${sql()({
      connection_id: w.conn.member.id, user_id: w.member, workspace_id: w.ws, membership_id: m!.id, ...over,
    })}`
    await expect(insert({ connection_id: w.conn.steward.id })).rejects.toThrow(/live connection/) // someone else's
    await expect(insert({ membership_id: randomUUID() })).rejects.toThrow(/membership/)
    const other = (await createWorkspace(sql(), w.owner, 'Other')).id
    await expect(insert({ workspace_id: other })).rejects.toThrow(/membership/)
    await expect(sql()`INSERT INTO orbit.assistant_workspace_participations ${sql()({
      connection_id: w.conn.member.id, user_id: w.member, workspace_id: w.ws, membership_id: m!.id, ended_reason: 'revoked',
    })}`).rejects.toThrow(/permission denied/) // the app gives a participation; it never writes one already ended
  })
})

describe('the workspace’s policy decides what, without ending anyone’s participation', () => {
  it('disabling refuses at once; enabling again permits again, for every participation still in force', async () => {
    const w = await world()
    const ws2 = (await createWorkspace(sql(), w.owner, 'W2')).id
    await join(w.member, ws2)
    for (const ws of [w.ws, ws2]) await setAssistantPolicy(sql(), w.owner, ws, READ, true)
    for (const ws of [w.ws, ws2]) await allow(w.member, w.conn.member.id, ws)
    await allow(w.owner, w.conn.owner.id, w.ws)

    expect(await setAssistantPolicy(sql(), w.owner, w.ws, READ, false)).toMatchObject({ ok: true, enabled: false })
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toBeNull()
    expect(await access(w.owner, w.conn.owner.grantId, w.ws)).toBeNull()
    expect(await access(w.member, w.conn.member.grantId, ws2)).not.toBeNull() // another workspace's policy
    expect(await participations(w.conn.member.id, w.ws)).toEqual([null]) // still in force: the person's choice stands
    expect(await participations(w.conn.owner.id, w.ws)).toEqual([null])

    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    expect(await access(w.member, w.conn.member.grantId, w.ws)).not.toBeNull()
    expect(await access(w.owner, w.conn.owner.grantId, w.ws)).not.toBeNull()
    expect(await participations(w.conn.member.id, w.ws)).toEqual([null]) // the same one, never a new one
  })

  it('restores nothing someone ended meanwhile: re-enabling permits only participations still in force', async () => {
    const w = await world()
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    await allow(w.member, w.conn.member.id, w.ws)
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, false)
    await endWorkspace(sql(), w.member, w.conn.member.id, w.ws, ISSUER)
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toBeNull()
    expect(await participations(w.conn.member.id, w.ws)).toEqual(['revoked'])
  })
})

describe('ending: access never silently returns', () => {
  async function participatingWorld() {
    const w = await world()
    const ws2 = (await createWorkspace(sql(), w.owner, 'W2')).id
    await join(w.member, ws2)
    for (const ws of [w.ws, ws2]) {
      await setAssistantPolicy(sql(), w.owner, ws, READ, true)
      await allow(w.member, w.conn.member.id, ws)
      expect(await access(w.member, w.conn.member.grantId, ws)).not.toBeNull()
    }
    return { ...w, ws2 }
  }

  it('the person ending it ends all of that assistant’s access there: the connection and other workspaces are untouched', async () => {
    const w = await participatingWorld()
    expect(await endWorkspace(sql(), w.member, w.conn.member.id, w.ws, ISSUER)).toEqual({ ok: true })
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toBeNull()
    expect(await access(w.member, w.conn.member.grantId, w.ws2)).not.toBeNull()
    expect((await sql()`SELECT ended_at FROM orbit.assistant_connections WHERE id = ${w.conn.member.id}`)[0]!.ended_at).toBeNull()
    expect(await participations(w.conn.member.id, w.ws)).toEqual(['revoked'])
    expect(await endWorkspace(sql(), w.member, w.conn.member.id, w.ws, ISSUER)).toEqual({ ok: true }) // already: nothing changes
    // Only their own connection, where they belong.
    expect(await endWorkspace(sql(), w.member, w.conn.owner.id, w.ws, ISSUER)).toEqual({ ok: false, reason: 'connection_not_found' })
    expect(await endWorkspace(sql(), await person('Outsider'), w.conn.member.id, w.ws, ISSUER)).toEqual({ ok: false, reason: 'not_found' })
    // Letting it in again is a new consent, and a new participation.
    await allow(w.member, w.conn.member.id, w.ws)
    expect(await participations(w.conn.member.id, w.ws)).toEqual(['revoked', null])
    expect(await access(w.member, w.conn.member.grantId, w.ws)).not.toBeNull()
  })

  it('losing membership ends it; rejoining doesn’t restore it; other workspaces are untouched', async () => {
    const w = await participatingWorld()
    await leave(w.member, w.ws)
    expect(await participations(w.conn.member.id, w.ws)).toEqual(['membership_ended'])
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toBeNull()
    expect(await access(w.member, w.conn.member.grantId, w.ws2)).not.toBeNull()
    expect(await allow(w.member, w.conn.member.id, w.ws)).toEqual({ ok: false, reason: 'not_found' })
    await join(w.member, w.ws)
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toBeNull()
    expect((await getPersonalWorkspaceAccess(sql(), w.member, ISSUER)).participations.map((p) => p.workspaceId)).toEqual([w.ws2])
  })

  it('disconnecting ends it everywhere; connecting again (or replacing the connection) doesn’t restore it', async () => {
    const w = await participatingWorld()
    await disconnect(sql(), w.member, ISSUER, w.conn.member.id)
    expect(await participations(w.conn.member.id, w.ws)).toEqual(['connection_ended'])
    expect(await participations(w.conn.member.id, w.ws2)).toEqual(['connection_ended'])
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toBeNull()
    const again = await connect(w.member)
    expect(await access(w.member, again.grantId, w.ws)).toBeNull()
    expect(await access(w.member, again.grantId, w.ws2)).toBeNull()
    await allow(w.member, again.id, w.ws)
    const third = await connect(w.member) // connecting the same assistant again replaces the connection
    expect(await participations(again.id, w.ws)).toEqual(['connection_ended'])
    expect(await access(w.member, third.grantId, w.ws)).toBeNull()
  })

  it('ends at the moment consent runs out, with nothing to record', async () => {
    const w = await participatingWorld()
    await db.sql`RESET ROLE`
    try {
      await db.sql`UPDATE orbit.assistant_connections SET created_at = now() - interval '91 days', consent_expires_at = now() - interval '1 second' WHERE id = ${w.conn.member.id}`
    } finally {
      await db.sql`SET ROLE orbit_app`
    }
    expect(await access(w.member, w.conn.member.grantId, w.ws)).toBeNull()
    expect((await getPersonalWorkspaceAccess(sql(), w.member, ISSUER)).participations).toEqual([]) // no live connection to show it under
    expect(await allow(w.member, w.conn.member.id, w.ws)).toEqual({ ok: false, reason: 'connection_not_found' })
  })

  it('keeps history fixed: what ended stays ended, and nothing is deleted or rewritten', async () => {
    const w = await participatingWorld()
    await endWorkspace(sql(), w.member, w.conn.member.id, w.ws, ISSUER)
    await expect(sql()`UPDATE orbit.assistant_workspace_participations SET ended_at = NULL, ended_reason = NULL WHERE connection_id = ${w.conn.member.id} AND workspace_id = ${w.ws}`).rejects.toThrow(/has ended/)
    await expect(sql()`DELETE FROM orbit.assistant_workspace_participations WHERE workspace_id = ${w.ws}`).rejects.toThrow(/permission denied/)
    await expect(sql()`UPDATE orbit.assistant_workspace_participations SET workspace_id = ${w.ws2} WHERE workspace_id = ${w.ws}`).rejects.toThrow(/permission denied/)
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, false)
    await expect(sql()`UPDATE orbit.workspace_assistant_policies SET disabled_at = NULL, disabled_by = NULL WHERE workspace_id = ${w.ws}`).rejects.toThrow(/has ended/)
    await expect(sql()`DELETE FROM orbit.workspace_assistant_policies WHERE workspace_id = ${w.ws}`).rejects.toThrow(/permission denied/)
  })
})

describe('what the person sees in Personal settings', () => {
  it('lists their workspaces by name, what each allows within their own access, and their live connections’ participations here', async () => {
    const w = await world()
    const zed = (await createWorkspace(sql(), w.member, 'zed')).id // their own
    const beta = (await createWorkspace(sql(), w.owner, 'beta')).id
    await join(w.member, beta)
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    await allow(w.member, w.conn.member.id, w.ws)
    await allow(w.member, w.conn.member.id, zed) // zed allows nothing yet
    const elsewhere = await connect(w.member, OTHER_ISSUER)
    await allowWorkspace(sql(), w.member, elsewhere.id, w.ws, OTHER_ISSUER, WORKSPACE_ACCESS_TERMS) // another deployment's: not shown here

    const seen = await getPersonalWorkspaceAccess(sql(), w.member, ISSUER)
    expect(seen.workspaces).toEqual([
      { id: beta, name: 'beta', allows: [], allowsSuggestions: false, allowsKnowledgeSuggestions: false, writesKnowledge: false },
      { id: w.ws, name: 'W', allows: [{ capability: READ, label: 'Read Definitions' }], allowsSuggestions: false, allowsKnowledgeSuggestions: false, writesKnowledge: false },
      { id: zed, name: 'zed', allows: [], allowsSuggestions: false, allowsKnowledgeSuggestions: false, writesKnowledge: true }, // their own
    ])
    expect(seen.participations).toEqual(expect.arrayContaining([ // access given now includes suggestions, wherever the workspace permits them
      { connectionId: w.conn.member.id, workspaceId: w.ws, since: expect.any(String), includesSuggestions: true, includesKnowledgeSuggestions: true, suggests: true }, // its earlier name, still answered
      { connectionId: w.conn.member.id, workspaceId: zed, since: expect.any(String), includesSuggestions: true, includesKnowledgeSuggestions: true, suggests: true },
    ]))
    expect(seen.participations).toHaveLength(2)
    expect(JSON.stringify(seen)).not.toMatch(/description|owner|member|email/) // nothing about the workspaces beyond this
    expect(await getPersonalWorkspaceAccess(sql(), await person('Loner'), ISSUER)).toEqual({ workspaces: [], participations: [] })
  })
})

describe('ownership and deletion', () => {
  it('a transfer of ownership keeps the policy and every participation: the policy belongs to the workspace, its owner and stewards govern it', async () => {
    const w = await world()
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    await allow(w.member, w.conn.member.id, w.ws)
    await allow(w.owner, w.conn.owner.id, w.ws)
    const [s] = await sql()<{ id: string }[]>`SELECT id FROM orbit.memberships WHERE workspace_id = ${w.ws} AND user_id = ${w.steward}`
    expect(await transferOwnership(sql(), w.owner, w.ws, s!.id)).toMatchObject({ ok: true })

    expect(await access(w.member, w.conn.member.grantId, w.ws)).not.toBeNull()
    expect(await access(w.owner, w.conn.owner.grantId, w.ws)).not.toBeNull() // the former owner is still a member
    expect((await getWorkspaceAssistants(sql(), w.steward, w.ws))!).toMatchObject({ canChangePolicy: true, policy: [{ capability: READ, enabled: true }, { capability: FEATURES, enabled: false }, { capability: KNOWLEDGE, enabled: false }, { capability: WORKFLOWS, enabled: false }, { capability: SUGGEST, enabled: false }, { capability: SUGGEST_KNOWLEDGE, enabled: false }] })
    expect(await setAssistantPolicy(sql(), w.steward, w.ws, READ, false)).toMatchObject({ ok: true }) // the new owner
    expect(await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)).toMatchObject({ ok: true }) // the former owner, a steward now
    const [m] = await sql()<{ id: string }[]>`SELECT id FROM orbit.memberships WHERE workspace_id = ${w.ws} AND user_id = ${w.owner}`
    await sql()`UPDATE orbit.memberships SET role = 'member' WHERE id = ${m!.id}` // and once a member: no more
    expect(await setAssistantPolicy(sql(), w.owner, w.ws, READ, false)).toEqual({ ok: false, reason: 'forbidden' })
    expect(await participations(w.conn.member.id, w.ws)).toEqual([null])
  })

  it('deleting an account (possible once it belongs nowhere) takes its connections and participation history with it, and touches nobody else’s', async () => {
    const w = await world()
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    await allow(w.member, w.conn.member.id, w.ws)
    await allow(w.owner, w.conn.owner.id, w.ws)
    await expect(sql()`DELETE FROM orbit.users WHERE id = ${w.member}`).rejects.toThrow(/memberships_user_id_fkey/)
    await leave(w.member, w.ws) // ends their participation here (recorded)
    expect(await participations(w.conn.member.id, w.ws)).toEqual(['membership_ended'])
    await sql()`DELETE FROM orbit.users WHERE id = ${w.member}` // as orbit_app: connections and participations cascade
    expect(await sql()`SELECT 1 FROM orbit.assistant_workspace_participations WHERE user_id = ${w.member}`).toHaveLength(0)
    expect(await sql()`SELECT 1 FROM orbit.assistant_connections WHERE user_id = ${w.member}`).toHaveLength(0)
    expect(await access(w.owner, w.conn.owner.grantId, w.ws)).not.toBeNull()
  })

  it('keeps the account of whoever changed a policy, as for other records of who did what', async () => {
    const w = await world()
    const [s] = await sql()<{ id: string }[]>`SELECT id FROM orbit.memberships WHERE workspace_id = ${w.ws} AND user_id = ${w.steward}`
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    await transferOwnership(sql(), w.owner, w.ws, s!.id)
    await expect(sql()`DELETE FROM orbit.users WHERE id = ${w.owner}`).rejects.toThrow(/foreign key/i)
  })

  it('deleting a workspace takes its policy and participations with it (memberships end on the way), and touches no other workspace', async () => {
    const w = await world()
    const other = (await createWorkspace(sql(), w.owner, 'Other')).id
    await join(w.member, other)
    for (const ws of [w.ws, other]) {
      await setAssistantPolicy(sql(), w.owner, ws, READ, true)
      await allow(w.member, w.conn.member.id, ws)
    }
    await sql()`DELETE FROM orbit.workspaces WHERE id = ${w.ws}` // as orbit_app
    expect(await sql()`SELECT 1 FROM orbit.workspace_assistant_policies WHERE workspace_id = ${w.ws}`).toHaveLength(0)
    expect(await sql()`SELECT 1 FROM orbit.assistant_workspace_participations WHERE workspace_id = ${w.ws}`).toHaveLength(0)
    expect(await access(w.member, w.conn.member.grantId, other)).not.toBeNull()
  })
})

describe('the workspaces an assistant may read', () => {
  it('are exactly those where the authority check holds, by name then identity, with nothing but identity and name', async () => {
    const w = await world()
    const named = async (name: string, allowed = true) => {
      const id = (await createWorkspace(sql(), w.owner, name)).id
      await join(w.member, id)
      if (allowed) await setAssistantPolicy(sql(), w.owner, id, READ, true)
      return id
    }
    const [zed, alpha, beta, notTakingPart, notAllowed] = [await named('zed'), await named('Alpha'), await named('beta'), await named('Not taking part'), await named('Not allowed', false)]
    for (const ws of [zed, alpha, beta, notAllowed]) await allow(w.member, w.conn.member.id, ws)
    const listed = await assistantAuthorizedWorkspaces(sql(), { issuer: ISSUER, grantId: w.conn.member.grantId, userId: w.member, capability: READ })
    expect(listed).toEqual([{ id: alpha, name: 'Alpha' }, { id: beta, name: 'beta' }, { id: zed, name: 'zed' }])
    for (const ws of [zed, alpha, beta, notTakingPart, notAllowed, w.ws]) {
      expect(!!(await access(w.member, w.conn.member.grantId, ws)), ws).toBe(listed.some((l) => l.id === ws))
    }
    // Another connection of the same person, another deployment, another person: nothing.
    const other = await connect(w.member)
    expect(await assistantAuthorizedWorkspaces(sql(), { issuer: ISSUER, grantId: other.grantId, userId: w.member, capability: READ })).toEqual([])
    expect(await assistantAuthorizedWorkspaces(sql(), { issuer: OTHER_ISSUER, grantId: w.conn.member.grantId, userId: w.member, capability: READ })).toEqual([])
    expect(await assistantAuthorizedWorkspaces(sql(), { issuer: ISSUER, grantId: w.conn.member.grantId, userId: w.owner, capability: READ })).toEqual([])
  })
})

describe('Read Features', () => {
  const features = (w: Awaited<ReturnType<typeof world>>, who: 'owner' | 'steward' | 'member', ws = w.ws) => access(w[who], w.conn[who].grantId, ws, ISSUER, FEATURES)
  const definitions = (w: Awaited<ReturnType<typeof world>>, who: 'owner' | 'steward' | 'member', ws = w.ws) => access(w[who], w.conn[who].grantId, ws, ISSUER, READ)

  it('is independent of Read Definitions: each is permitted, refused and restored on its own', async () => {
    const w = await world()
    for (const who of ['owner', 'steward', 'member'] as const) await allow(w[who], w.conn[who].id, w.ws)
    expect(await features(w, 'member')).toBeNull() // disabled by default
    expect(await setAssistantPolicy(sql(), w.owner, w.ws, FEATURES, true)).toEqual({ ok: true, capability: FEATURES, enabled: true })
    for (const who of ['owner', 'steward', 'member'] as const) {
      expect(await features(w, who), who).not.toBeNull() // every member's own permissions cover it
      expect(await definitions(w, who), who).toBeNull() // Read Definitions stays disabled
    }
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    await setAssistantPolicy(sql(), w.owner, w.ws, FEATURES, false)
    expect(await features(w, 'member')).toBeNull()
    expect(await definitions(w, 'member')).not.toBeNull()
    await setAssistantPolicy(sql(), w.owner, w.ws, FEATURES, true) // re-enabled: the participation still stands
    expect(await features(w, 'member')).not.toBeNull()
    expect(await participations(w.conn.member.id, w.ws)).toEqual([null]) // no policy change ended it
  })

  it('is covered by a participation given before the owner enabled it, with no further consent', async () => {
    const w = await world()
    await allow(w.member, w.conn.member.id, w.ws) // while the workspace allows nothing
    expect(await features(w, 'member')).toBeNull()
    await setAssistantPolicy(sql(), w.owner, w.ws, FEATURES, true)
    expect(await features(w, 'member')).not.toBeNull()
    expect(await features(w, 'steward')).toBeNull() // not taking part: the policy alone lets no assistant in
  })

  it('is refused once the person ends participation, leaves, or disconnects; and only in workspaces the assistant takes part in', async () => {
    const w = await world()
    const other = (await createWorkspace(sql(), w.owner, 'Other')).id
    await join(w.member, other)
    for (const ws of [w.ws, other]) await setAssistantPolicy(sql(), w.owner, ws, FEATURES, true)
    await allow(w.member, w.conn.member.id, w.ws)
    expect(await features(w, 'member', other)).toBeNull() // permitted there, but not taking part there
    await endWorkspace(sql(), w.member, w.conn.member.id, w.ws, ISSUER)
    expect(await features(w, 'member')).toBeNull()
    await allow(w.member, w.conn.member.id, w.ws)
    await allow(w.member, w.conn.member.id, other)
    await leave(w.member, other)
    expect(await features(w, 'member', other)).toBeNull()
    expect(await features(w, 'member')).not.toBeNull() // the other workspace is untouched
    await disconnect(sql(), w.member, ISSUER, w.conn.member.id)
    expect(await features(w, 'member')).toBeNull()
  })

  it('appears in Personal settings as what the workspace allows, after Read Definitions', async () => {
    const w = await world()
    await setAssistantPolicy(sql(), w.owner, w.ws, FEATURES, true)
    expect((await getPersonalWorkspaceAccess(sql(), w.member, ISSUER)).workspaces).toEqual([{ id: w.ws, name: 'W', allows: [{ capability: FEATURES, label: 'Read Features' }], allowsSuggestions: false, allowsKnowledgeSuggestions: false, writesKnowledge: false }])
    await setAssistantPolicy(sql(), w.owner, w.ws, READ, true)
    expect((await getPersonalWorkspaceAccess(sql(), w.member, ISSUER)).workspaces[0]!.allows.map((a) => a.label)).toEqual(['Read Definitions', 'Read Features'])
  })
})

describe('the capabilities an assistant has, per workspace', () => {
  it('are exactly those the authority check allows there, each workspace once, by name then identity; a workspace with only Read Features is found', async () => {
    const w = await world()
    const named = async (name: string, capabilities: AssistantCapability[]) => {
      const id = (await createWorkspace(sql(), w.owner, name)).id
      await join(w.member, id)
      for (const c of capabilities) await setAssistantPolicy(sql(), w.owner, id, c, true)
      await allow(w.member, w.conn.member.id, id)
      return id
    }
    const both = await named('Both', [FEATURES, READ])
    const onlyFeatures = await named('alpha features', [FEATURES])
    const onlyDefinitions = await named('Zeta definitions', [READ])
    const onlyKnowledge = await named('Knowledge only', [KNOWLEDGE])
    const all = await named('All three', [KNOWLEDGE, FEATURES, READ])
    const nothing = await named('Nothing', [])
    const listed = await assistantWorkspaceCapabilities(sql(), { issuer: ISSUER, grantId: w.conn.member.grantId, userId: w.member })
    expect(listed).toEqual([
      { id: all, name: 'All three', capabilities: [READ, FEATURES, KNOWLEDGE] }, // in the order capabilities are shown
      { id: onlyFeatures, name: 'alpha features', capabilities: [FEATURES] },
      { id: both, name: 'Both', capabilities: [READ, FEATURES] },
      { id: onlyKnowledge, name: 'Knowledge only', capabilities: [KNOWLEDGE] }, // found with only Read Knowledge
      { id: onlyDefinitions, name: 'Zeta definitions', capabilities: [READ] },
    ])
    for (const ws of [both, onlyFeatures, onlyDefinitions, onlyKnowledge, all, nothing, w.ws]) {
      for (const c of [READ, FEATURES, KNOWLEDGE]) {
        expect(!!(await access(w.member, w.conn.member.grantId, ws, ISSUER, c)), `${ws} ${c}`).toBe(listed.some((l) => l.id === ws && l.capabilities.includes(c)))
      }
    }
    expect(await assistantAuthorizedWorkspaces(sql(), { issuer: ISSUER, grantId: w.conn.member.grantId, userId: w.member, capability: FEATURES }))
      .toEqual([{ id: all, name: 'All three' }, { id: onlyFeatures, name: 'alpha features' }, { id: both, name: 'Both' }])
    // Another connection, deployment or person: nothing.
    expect(await assistantWorkspaceCapabilities(sql(), { issuer: ISSUER, grantId: (await connect(w.member)).grantId, userId: w.member })).toEqual([])
    expect(await assistantWorkspaceCapabilities(sql(), { issuer: OTHER_ISSUER, grantId: w.conn.member.grantId, userId: w.member })).toEqual([])
    expect(await assistantWorkspaceCapabilities(sql(), { issuer: ISSUER, grantId: w.conn.member.grantId, userId: w.owner })).toEqual([])
  })
})

describe('Read Knowledge', () => {
  type W = Awaited<ReturnType<typeof world>>
  const can = (w: W, who: 'owner' | 'steward' | 'member', capability: AssistantCapability, ws = w.ws) => access(w[who], w.conn[who].grantId, ws, ISSUER, capability)

  it('is independent of Read Definitions and Read Features: each is permitted, refused and restored on its own', async () => {
    const w = await world()
    for (const who of ['owner', 'steward', 'member'] as const) await allow(w[who], w.conn[who].id, w.ws)
    expect(await can(w, 'member', KNOWLEDGE)).toBeNull() // disabled by default
    expect(await setAssistantPolicy(sql(), w.owner, w.ws, KNOWLEDGE, true)).toEqual({ ok: true, capability: KNOWLEDGE, enabled: true })
    for (const who of ['owner', 'steward', 'member'] as const) {
      expect(await can(w, who, KNOWLEDGE), who).not.toBeNull() // every member's own permissions cover it
      for (const other of [READ, FEATURES]) expect(await can(w, who, other), `${who} ${other}`).toBeNull()
    }
    for (const other of [READ, FEATURES]) await setAssistantPolicy(sql(), w.owner, w.ws, other, true)
    await setAssistantPolicy(sql(), w.owner, w.ws, KNOWLEDGE, false)
    expect(await can(w, 'member', KNOWLEDGE)).toBeNull()
    for (const other of [READ, FEATURES]) expect(await can(w, 'member', other), other).not.toBeNull()
    await setAssistantPolicy(sql(), w.owner, w.ws, KNOWLEDGE, true) // re-enabled: the participation still stands
    expect(await can(w, 'member', KNOWLEDGE)).not.toBeNull()
    expect(await participations(w.conn.member.id, w.ws)).toEqual([null])
  })

  it('is the owner’s and stewards’ to permit (a member’s not), and is covered by a participation given before it was', async () => {
    const w = await world()
    await allow(w.member, w.conn.member.id, w.ws)
    expect(await setAssistantPolicy(sql(), w.member, w.ws, KNOWLEDGE, true)).toEqual({ ok: false, reason: 'forbidden' })
    expect(await can(w, 'member', KNOWLEDGE)).toBeNull()
    await setAssistantPolicy(sql(), w.steward, w.ws, KNOWLEDGE, true)
    expect(await can(w, 'member', KNOWLEDGE)).not.toBeNull()
    expect(await can(w, 'steward', KNOWLEDGE)).toBeNull() // not taking part: the policy alone lets no assistant in
  })

  it('is refused once the person ends participation, leaves or disconnects, and only where the assistant takes part', async () => {
    const w = await world()
    const other = (await createWorkspace(sql(), w.owner, 'Other')).id
    await join(w.member, other)
    for (const ws of [w.ws, other]) await setAssistantPolicy(sql(), w.owner, ws, KNOWLEDGE, true)
    await allow(w.member, w.conn.member.id, w.ws)
    expect(await can(w, 'member', KNOWLEDGE, other)).toBeNull()
    await endWorkspace(sql(), w.member, w.conn.member.id, w.ws, ISSUER)
    expect(await can(w, 'member', KNOWLEDGE)).toBeNull()
    await allow(w.member, w.conn.member.id, w.ws)
    await allow(w.member, w.conn.member.id, other)
    await leave(w.member, other)
    expect(await can(w, 'member', KNOWLEDGE, other)).toBeNull()
    expect(await can(w, 'member', KNOWLEDGE)).not.toBeNull()
    await disconnect(sql(), w.member, ISSUER, w.conn.member.id)
    expect(await can(w, 'member', KNOWLEDGE)).toBeNull()
  })

  it('appears in Personal settings as what the workspace allows, after the other two', async () => {
    const w = await world()
    await setAssistantPolicy(sql(), w.owner, w.ws, KNOWLEDGE, true)
    expect((await getPersonalWorkspaceAccess(sql(), w.member, ISSUER)).workspaces[0]!.allows).toEqual([{ capability: KNOWLEDGE, label: 'Read Knowledge' }])
    for (const c of [FEATURES, READ]) await setAssistantPolicy(sql(), w.owner, w.ws, c, true)
    expect((await getPersonalWorkspaceAccess(sql(), w.member, ISSUER)).workspaces[0]!.allows.map((a) => a.label)).toEqual(['Read Definitions', 'Read Features', 'Read Knowledge'])
  })
})
