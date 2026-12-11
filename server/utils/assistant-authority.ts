import { identityForHost } from '../assistant/config'
import {
  type AssistantCapability, SQL_MAY, SQL_MAY_USE_ASSISTANT_CAPABILITY,
  mayChangeAssistantPolicy, mayUseAssistantCapability,
} from './authority'
import type { Db, Queryable } from './db'
import { isOrbitId, lockStanding } from './workspaces'

/**
 * Workspace assistant authority (A1.3a; migration 014). The domain, and why: docs/domain/assistant-authority.md.
 * A personal assistant connection (013)
 * establishes who the assistant acts for, not what it may do in any workspace. It may use a
 * capability in a workspace only while ALL of these hold, at the moment of access
 * (assistantWorkspaceAuthority, one statement):
 *
 *   1. its personal connection is live (not ended; consent not run out);
 *   2. its person is a member of the workspace, under the same membership it was authorized under;
 *   3. the person's own permissions there cover the capability (mayUseAssistantCapability);
 *   4. the workspace's policy permits the capability, under the same enablement it was authorized under;
 *   5. the person has explicitly authorized that connection for that capability there, and not revoked it.
 *
 * Policy: disabled by default; only the owner changes it (mayChangeAssistantPolicy); enabling grants
 * nobody anything. Authorization: a person authorizes their own connected assistant, for one
 * capability in one workspace; the owner too. An assistant never exceeds its person.
 *
 * Authority never silently returns. Revoking ends one authorization and leaves the connection alone.
 * Disabling a capability, leaving the workspace, or disconnecting ends every authorization that
 * depended on it; enabling again, rejoining or connecting again starts something new that no earlier
 * authorization refers to, so each person must authorize again. Other workspaces are untouched.
 * Migration 014 records every ending on the authorization (why, when), whatever caused it.
 *
 * Every change runs in one transaction that locks what it depends on (FOR SHARE), so a concurrent
 * change of policy, membership or connection either waits for it or is seen by it. The access check
 * itself depends on nothing written earlier being right: it re-checks all five conditions.
 */

/** The capabilities, in the order they're shown, with how they're described to people. */
export const ASSISTANT_CAPABILITIES: readonly { capability: AssistantCapability; label: string; action: string; description: string }[] = [
  {
    capability: 'read_definitions',
    label: 'Read Definitions',
    action: 'read Definitions', // as in "Claude may now read Definitions here"
    description: 'Find and read this workspace’s Definitions. Nothing can be changed.',
  },
]

export const parseAssistantCapability = (input: unknown): AssistantCapability | null =>
  ASSISTANT_CAPABILITIES.some((c) => c.capability === input) ? (input as AssistantCapability) : null

/** Why an assistant isn't authorized for a capability here, or that it is. */
export type CapabilityState =
  | 'authorized'
  | 'not_authorized' // everything permits it; the person hasn't authorized it (or revoked it)
  | 'policy_disabled' // the workspace doesn't permit it
  | 'not_permitted' // the person's own permissions here don't cover it

export interface WorkspaceAssistantsView {
  /** May change the policy: the owner only. */
  canChangePolicy: boolean
  policy: { capability: AssistantCapability; label: string; action: string; description: string; enabled: boolean }[]
  /** The person's own live connections in this deployment, and what each may do here. */
  assistants: {
    connectionId: string
    name: string
    website: string
    connectedAt: string
    capabilities: { capability: AssistantCapability; label: string; action: string; state: CapabilityState; authorizedAt: string | null }[]
  }[]
}

export type AssistantAuthorityFailure =
  | { ok: false; reason: 'not_found' } // not a member here (or no such workspace): nothing is confirmed
  | { ok: false; reason: 'invalid_capability' }
  | { ok: false; reason: 'forbidden' } // policy: not the owner
  | { ok: false; reason: 'not_permitted' } // authorization: the person's own permissions don't cover it
  | { ok: false; reason: 'connection_not_found' } // not their live connection in this deployment
  | { ok: false; reason: 'policy_disabled' } // the workspace doesn't permit the capability

const UNIQUE_VIOLATION = '23505'
const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === UNIQUE_VIOLATION

/** The person's own live connections in this deployment (issuer). */
const LIVE_CONNECTION = `c.ended_at IS NULL AND c.consent_expires_at > now()`

/** What the person sees in workspace Settings → Assistants. Null if they aren't a member here. */
export async function getWorkspaceAssistants(db: Db, userId: string, workspaceId: string, issuer: string): Promise<WorkspaceAssistantsView | null> {
  if (!isOrbitId(workspaceId)) return null
  return db.begin(async (tx) => {
    const actor = await lockStanding(tx, userId, workspaceId) // one consistent view of standing, policy and authorizations
    if (!actor) return null
    const enabled = new Set((await tx<{ capability: AssistantCapability }[]>`
      SELECT capability FROM orbit.workspace_assistant_policies WHERE workspace_id = ${workspaceId} AND disabled_at IS NULL`).map((r) => r.capability))
    const connections = await tx<{ id: string; client_host: string; created_at: Date }[]>`
      SELECT c.id, c.client_host, c.created_at FROM orbit.assistant_connections c
       WHERE c.user_id = ${userId} AND c.issuer = ${issuer} AND ${tx.unsafe(LIVE_CONNECTION)}
       ORDER BY c.created_at DESC`
    // Authorizations in force: under the person's current membership and the enablement in force.
    const authorized = await tx<{ connection_id: string; capability: AssistantCapability; authorized_at: Date }[]>`
      SELECT a.connection_id, a.capability, a.authorized_at
        FROM orbit.assistant_workspace_authorizations a
        JOIN orbit.memberships m ON m.id = a.membership_id AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
        JOIN orbit.workspace_assistant_policies p ON p.id = a.policy_id AND p.disabled_at IS NULL
       WHERE a.user_id = ${userId} AND a.workspace_id = ${workspaceId} AND a.ended_at IS NULL`
    return {
      canChangePolicy: mayChangeAssistantPolicy(actor),
      policy: ASSISTANT_CAPABILITIES.map((c) => ({ ...c, enabled: enabled.has(c.capability) })),
      assistants: connections.map((c) => {
        const identity = identityForHost(c.client_host)
        return {
          connectionId: c.id,
          name: identity.name,
          website: identity.host,
          connectedAt: c.created_at.toISOString(),
          capabilities: ASSISTANT_CAPABILITIES.map(({ capability, label, action }) => {
            const given = authorized.find((a) => a.connection_id === c.id && a.capability === capability)
            const state: CapabilityState = !mayUseAssistantCapability(actor, capability)
              ? 'not_permitted'
              : !enabled.has(capability) ? 'policy_disabled' : given ? 'authorized' : 'not_authorized'
            return { capability, label, action, state, authorizedAt: state === 'authorized' ? given!.authorized_at.toISOString() : null }
          }),
        }
      }),
    }
  })
}

/**
 * The owner permits (`enabled`) or stops permitting a capability to assistants here. Permitting it
 * authorizes nobody. Stopping ends every authorization for it (migration 014's trigger, in this
 * transaction); permitting it again later is a new enablement: everyone must authorize again.
 * Asking for what already holds changes nothing and succeeds.
 */
export async function setAssistantPolicy(
  db: Db, actorId: string, workspaceId: string, capabilityInput: unknown, enabled: boolean,
): Promise<{ ok: true; capability: AssistantCapability; enabled: boolean } | AssistantAuthorityFailure> {
  const capability = parseAssistantCapability(capabilityInput)
  if (!capability) return { ok: false, reason: 'invalid_capability' }
  return db.begin(async (tx) => {
    const actor = await lockStanding(tx, actorId, workspaceId) // an ownership transfer waits, or is seen
    if (!actor) return { ok: false, reason: 'not_found' } as const
    if (!mayChangeAssistantPolicy(actor)) return { ok: false, reason: 'forbidden' } as const
    if (enabled) {
      await tx`
        INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by)
        SELECT w.id, ${capability}, ${actorId}
          FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
         WHERE w.id = ${workspaceId} AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.changeAssistantPolicy)}
        ON CONFLICT (workspace_id, capability) WHERE disabled_at IS NULL DO NOTHING`
    } else {
      await tx`
        UPDATE orbit.workspace_assistant_policies p SET disabled_at = now(), disabled_by = ${actorId}
          FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
         WHERE p.workspace_id = ${workspaceId} AND p.capability = ${capability} AND p.disabled_at IS NULL
           AND w.id = p.workspace_id AND m.user_id = ${actorId} AND ${tx.unsafe(SQL_MAY.changeAssistantPolicy)}`
    }
    return { ok: true, capability, enabled } as const
  })
}

/**
 * The person authorizes their own live connection for a capability here. Needs: their membership,
 * their own permission for it, the workspace permitting it. Locks all three (and the connection) for
 * the write, so a concurrent removal, policy change or disconnect waits and then ends it. Asking for
 * an authorization in force changes nothing and succeeds.
 */
export async function authorizeAssistant(
  db: Db, userId: string, workspaceId: string, connectionId: string, capabilityInput: unknown, issuer: string,
): Promise<{ ok: true; capability: AssistantCapability } | AssistantAuthorityFailure> {
  const capability = parseAssistantCapability(capabilityInput)
  if (!capability) return { ok: false, reason: 'invalid_capability' }
  if (!isOrbitId(workspaceId)) return { ok: false, reason: 'not_found' }
  if (!isOrbitId(connectionId)) return { ok: false, reason: 'connection_not_found' }
  try {
    return await db.begin(async (tx) => {
      const [m] = await tx<{ id: string; role: 'admin' | 'member'; owner: boolean }[]>`
        SELECT m.id, m.role, (w.owner_id = m.user_id) AS owner
          FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
         WHERE m.user_id = ${userId} AND w.id = ${workspaceId}
         FOR SHARE OF m`
      if (!m) return { ok: false, reason: 'not_found' } as const
      if (!mayUseAssistantCapability({ userId, role: m.role, owner: m.owner }, capability)) return { ok: false, reason: 'not_permitted' } as const
      const [c] = await tx`
        SELECT c.id FROM orbit.assistant_connections c
         WHERE c.id = ${connectionId} AND c.user_id = ${userId} AND c.issuer = ${issuer} AND ${tx.unsafe(LIVE_CONNECTION)}
         FOR SHARE`
      if (!c) return { ok: false, reason: 'connection_not_found' } as const
      const [p] = await tx<{ id: string }[]>`
        SELECT id FROM orbit.workspace_assistant_policies
         WHERE workspace_id = ${workspaceId} AND capability = ${capability} AND disabled_at IS NULL
         FOR SHARE`
      if (!p) return { ok: false, reason: 'policy_disabled' } as const
      await tx`
        INSERT INTO orbit.assistant_workspace_authorizations (connection_id, user_id, workspace_id, membership_id, policy_id, capability)
        VALUES (${connectionId}, ${userId}, ${workspaceId}, ${m.id}, ${p.id}, ${capability})
        ON CONFLICT (connection_id, workspace_id, capability) WHERE ended_at IS NULL DO NOTHING`
      return { ok: true, capability } as const
    })
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: true, capability }
    throw e
  }
}

/**
 * The person revokes their assistant's authorization for a capability here. Only that authorization
 * ends: the connection stays, and so does everything in other workspaces. Revoking what isn't in
 * force changes nothing and succeeds, for a member.
 */
export async function revokeAssistant(
  db: Db, userId: string, workspaceId: string, connectionId: string, capabilityInput: unknown,
): Promise<{ ok: true; capability: AssistantCapability } | AssistantAuthorityFailure> {
  const capability = parseAssistantCapability(capabilityInput)
  if (!capability) return { ok: false, reason: 'invalid_capability' }
  if (!isOrbitId(workspaceId)) return { ok: false, reason: 'not_found' }
  if (!isOrbitId(connectionId)) return { ok: false, reason: 'connection_not_found' }
  return db.begin(async (tx) => {
    if (!(await lockStanding(tx, userId, workspaceId))) return { ok: false, reason: 'not_found' } as const
    await tx`
      UPDATE orbit.assistant_workspace_authorizations SET ended_at = now(), ended_reason = 'revoked'
       WHERE connection_id = ${connectionId} AND user_id = ${userId} AND workspace_id = ${workspaceId}
         AND capability = ${capability} AND ended_at IS NULL`
    return { ok: true, capability } as const
  })
}

/**
 * Whether the assistant behind `grantId` (its person `userId`, in deployment `issuer`) may use
 * `capability` in `workspaceId` right now: all five conditions, in one statement. The one check every
 * assistant access to workspace data must pass (the Definition tools call it on every request, in the same
 * read-only snapshot as their read: server/assistant/definition-tools.ts).
 * Returns the authorization that permits it, or null.
 */
export async function assistantWorkspaceAuthority(
  db: Queryable,
  { issuer, grantId, userId, workspaceId, capability }: { issuer: string; grantId: string; userId: string; workspaceId: string; capability: AssistantCapability },
): Promise<{ authorizationId: string } | null> {
  if (!isOrbitId(workspaceId) || !isOrbitId(userId)) return null
  const [row] = await db<{ id: string }[]>`
    SELECT a.id
      FROM orbit.assistant_workspace_authorizations a
      JOIN orbit.assistant_connections c ON c.id = a.connection_id
      JOIN orbit.memberships m ON m.id = a.membership_id
      JOIN orbit.workspaces w ON w.id = m.workspace_id
      JOIN orbit.workspace_assistant_policies p ON p.id = a.policy_id
     WHERE a.workspace_id = ${workspaceId} AND a.user_id = ${userId} AND a.capability = ${capability} AND a.ended_at IS NULL
       AND c.issuer = ${issuer} AND c.grant_id = ${grantId} AND c.user_id = a.user_id AND ${db.unsafe(LIVE_CONNECTION)}
       AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
       AND p.workspace_id = a.workspace_id AND p.capability = a.capability AND p.disabled_at IS NULL
       AND ${db.unsafe(SQL_MAY_USE_ASSISTANT_CAPABILITY[capability])}`
  return row ? { authorizationId: row.id } : null
}

/**
 * The workspaces where the assistant behind `grantId` may use `capability` right now: exactly those for
 * which assistantWorkspaceAuthority holds (the same five conditions, the same joins), and only what's
 * needed to choose one: its identity and name. Ordered by name, then identity. Never anything about
 * workspaces it can't use, their members or their purpose.
 */
export async function assistantAuthorizedWorkspaces(
  db: Queryable,
  { issuer, grantId, userId, capability }: { issuer: string; grantId: string; userId: string; capability: AssistantCapability },
): Promise<{ id: string; name: string }[]> {
  if (!isOrbitId(userId)) return []
  return db<{ id: string; name: string }[]>`
    SELECT w.id, w.name
      FROM orbit.assistant_workspace_authorizations a
      JOIN orbit.assistant_connections c ON c.id = a.connection_id
      JOIN orbit.memberships m ON m.id = a.membership_id
      JOIN orbit.workspaces w ON w.id = m.workspace_id
      JOIN orbit.workspace_assistant_policies p ON p.id = a.policy_id
     WHERE a.user_id = ${userId} AND a.capability = ${capability} AND a.ended_at IS NULL
       AND c.issuer = ${issuer} AND c.grant_id = ${grantId} AND c.user_id = a.user_id AND ${db.unsafe(LIVE_CONNECTION)}
       AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
       AND p.workspace_id = a.workspace_id AND p.capability = a.capability AND p.disabled_at IS NULL
       AND ${db.unsafe(SQL_MAY_USE_ASSISTANT_CAPABILITY[capability])}
     ORDER BY lower(w.name), w.id
     LIMIT 500`
}
