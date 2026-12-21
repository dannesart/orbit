import {
  type AssistantCapability, SQL_MAY, SQL_MAY_USE_ASSISTANT_CAPABILITY,
  mayChangeAssistantPolicy, mayUseAssistantCapability,
} from './authority'
import type { Db, Queryable } from './db'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Workspace assistant authority (migrations 014–016, 018). The domain, and why:
 * docs/domain/assistant-authority.md. Personal settings decides WHERE an assistant may take part; the
 * workspace decides WHAT assistants may do there; Orbit enforces both. A personal assistant connection
 * (013) establishes who the assistant acts for, nothing more. It may use a capability in a workspace
 * only while ALL of these hold, at the moment of access (assistantWorkspaceAuthority, one statement):
 *
 *   1. its personal connection is live (not ended; consent not run out);
 *   2. its person is a member of the workspace, under the same membership it was allowed in under;
 *   3. the person's own permissions there cover the capability (mayUseAssistantCapability);
 *   4. the workspace's policy permits the capability now (any enablement in force);
 *   5. the person has allowed that connection to take part in that workspace, and hasn't ended it;
 * and the capability is one participation covers: an ordinary read (participationCovers). Sensitive
 * reads, writes and execution are other classes, which no participation ever authorizes.
 *
 * Suggestions (Mission 10.2, migration 026) are a class of their own: making suggestions a person
 * reviews in Orbit (Suggest Test cases), changing nothing the workspace holds. Participation doesn't
 * cover them either: they also need the person's own suggestion consent, given explicitly for one
 * participation (allowSuggestions), off for every participation until then. It ends when the person
 * turns it off or the participation ends (the database records which), and returns only by turning it
 * on again. Every other condition holds as for reads, checked the same way at every access.
 *
 * Policy: disabled by default; only the owner changes it (mayChangeAssistantPolicy); enabling grants
 * nobody anything. It changes effective authority at once, both ways, and never ends a participation:
 * enabling a capability again permits it to every assistant whose participation is still in force.
 *
 * Participation: a person allows their own live connection to take part in one workspace where
 * they're a member; the owner too. It covers every ordinary read capability the workspace permits,
 * now and later, within the person's own permissions: an assistant never exceeds its person. It may be
 * given while the workspace permits nothing yet. Ending it ends all of that assistant's access there,
 * and only there. Leaving the workspace or the connection ending ends every participation that
 * depended on it (migration 015 records why and when); rejoining or connecting again starts something
 * no earlier participation refers to, so it needs fresh consent. 014's per-capability authorizations
 * are history: none authorizes anything, and none was carried over.
 *
 * Every change runs in one transaction that locks what it depends on (FOR SHARE), so a concurrent
 * removal or disconnect either waits for it and then ends it, or is seen by it. The access check
 * itself depends on nothing written earlier being right: it re-checks every condition.
 */

/**
 * Kinds of capability. Participation covers ordinary reads only; sensitive reads, writes and execution
 * are outside personal workspace consent, and a capability of those classes is never authorized by it.
 */
export type AssistantCapabilityClass = 'read' | 'sensitive_read' | 'suggest' | 'write' | 'execute'
export const PARTICIPATION_COVERS: readonly AssistantCapabilityClass[] = ['read']
/** What a person's suggestion consent covers, on top of their participation (and only with it). */
export const SUGGESTION_CONSENT_COVERS: readonly AssistantCapabilityClass[] = ['suggest']

export interface AssistantCapabilityInfo {
  capability: AssistantCapability
  class: AssistantCapabilityClass
  label: string
  action: string
  description: string
}

/** The capabilities, in the order they're shown, with their class and how they're described to people. */
export const ASSISTANT_CAPABILITIES: readonly AssistantCapabilityInfo[] = [
  {
    capability: 'read_definitions',
    class: 'read',
    label: 'Read Definitions',
    action: 'read Definitions', // as in "assistants may now read Definitions here"
    description: 'Discover and read Definitions.',
  },
  {
    capability: 'read_features',
    class: 'read',
    label: 'Read Features',
    action: 'read Feature specifications',
    description: 'Discover and read Feature specifications.',
  },
  {
    capability: 'read_knowledge',
    class: 'read',
    label: 'Read Knowledge',
    action: 'read Knowledge',
    description: 'Discover, search and read Knowledge documents.',
  },
  {
    capability: 'read_workflows',
    class: 'read',
    label: 'Read Workflows',
    action: 'read Workflows, their runs and Test results',
    description: 'Discover and read Workflows with their applied Mappings, their Executions, and their Test suites, runs and results. Never a Value.',
  },
  {
    capability: 'suggest_test_cases',
    class: 'suggest',
    label: 'Suggest Test cases',
    action: 'suggest Test cases',
    description: 'Prepare Test cases for a Workflow, which only the person who asked sees and reviews. Nothing joins a Test suite until they add it. Each person also decides whether their own assistant may suggest.',
  },
]

export const parseAssistantCapability = (input: unknown): AssistantCapability | null =>
  ASSISTANT_CAPABILITIES.some((c) => c.capability === input) ? (input as AssistantCapability) : null

/** Whether participation in a workspace can authorize `capability` at all: a known capability of a class it covers. */
export function participationCovers(
  capability: unknown,
  capabilities: readonly { capability: string; class: AssistantCapabilityClass }[] = ASSISTANT_CAPABILITIES,
): boolean {
  const known = capabilities.find((c) => c.capability === capability)
  return !!known && PARTICIPATION_COVERS.includes(known.class)
}

/** Whether `capability` needs the person's suggestion consent too (with participation): a known capability of a class it covers. */
export function suggestionConsentCovers(capability: unknown): boolean {
  const known = ASSISTANT_CAPABILITIES.find((c) => c.capability === capability)
  return !!known && SUGGESTION_CONSENT_COVERS.includes(known.class)
}

/** Whether any consent a person can give covers `capability`: participation (ordinary reads), or participation with suggestion consent (suggestions). */
export const consentCovers = (capability: unknown) => participationCovers(capability) || suggestionConsentCovers(capability)

/** Workspace Settings → Assistants: the workspace's policy, and whether this person may change it. */
export interface WorkspaceAssistantsView {
  /** May change the policy: the owner only. */
  canChangePolicy: boolean
  policy: (Omit<AssistantCapabilityInfo, 'class'> & { enabled: boolean })[]
}

/** Personal settings → Assistants: where the person's assistants may take part, and what each workspace allows them. */
export interface PersonalWorkspaceAccess {
  /**
   * Every workspace the person belongs to, by name, with what assistants may read there now (`allows`), and
   * whether it permits them to suggest Test cases now (`allowsSuggestions`), within the person's own permissions.
   */
  workspaces: { id: string; name: string; allows: { capability: AssistantCapability; label: string }[]; allowsSuggestions: boolean }[]
  /** The participations in force: which of the person's live connections may take part where, since when, and whether it may suggest there. */
  participations: { connectionId: string; workspaceId: string; since: string; suggests: boolean }[]
}

export type AssistantAuthorityFailure =
  | { ok: false; reason: 'not_found' } // not a member here (or no such workspace): nothing is confirmed
  | { ok: false; reason: 'invalid_capability' }
  | { ok: false; reason: 'forbidden' } // policy: not the owner
  | { ok: false; reason: 'connection_not_found' } // not their connection in this deployment (a live one, to allow it)
  | { ok: false; reason: 'not_taking_part' } // suggestions: the assistant doesn't take part in that workspace

const UNIQUE_VIOLATION = '23505'
const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === UNIQUE_VIOLATION

/** The person's own live connections in this deployment (issuer). */
export const LIVE_CONNECTION = `c.ended_at IS NULL AND c.consent_expires_at > now()`

/** What the person sees in Workspace Settings → Assistants. Null if they aren't a member here. */
export async function getWorkspaceAssistants(db: Db, userId: string, workspaceId: string): Promise<WorkspaceAssistantsView | null> {
  if (!isOrbitId(workspaceId)) return null
  return db.begin(async (tx) => {
    const actor = await lockStanding(tx, userId, workspaceId) // one consistent view of standing and policy
    if (!actor) return null
    const enabled = new Set((await tx<{ capability: AssistantCapability }[]>`
      SELECT capability FROM orbit.workspace_assistant_policies WHERE workspace_id = ${workspaceId} AND disabled_at IS NULL`).map((r) => r.capability))
    return {
      canChangePolicy: mayChangeAssistantPolicy(actor),
      policy: ASSISTANT_CAPABILITIES.map(({ class: _class, ...c }) => ({ ...c, enabled: enabled.has(c.capability) })),
    }
  })
}

/** What the person sees under each connected assistant in Personal settings → Assistants (this deployment's connections only). */
export async function getPersonalWorkspaceAccess(db: Db, userId: string, issuer: string): Promise<PersonalWorkspaceAccess> {
  if (!isOrbitId(userId)) return { workspaces: [], participations: [] }
  return db.begin('isolation level repeatable read read only', async (tx) => { // one consistent view
    const memberships = await tx<{ id: string; name: string; role: Role; owner: boolean }[]>`
      SELECT w.id, w.name, m.role, (w.owner_id = m.user_id) AS owner
        FROM orbit.memberships m JOIN orbit.workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = ${userId}
       ORDER BY lower(w.name), w.id`
    const enabled = await tx<{ workspace_id: string; capability: AssistantCapability }[]>`
      SELECT p.workspace_id, p.capability FROM orbit.workspace_assistant_policies p
        JOIN orbit.memberships m ON m.workspace_id = p.workspace_id AND m.user_id = ${userId}
       WHERE p.disabled_at IS NULL`
    // In force: under the person's current membership, for their live connections in this deployment.
    const participating = await tx<{ connection_id: string; workspace_id: string; granted_at: Date; suggests: boolean }[]>`
      SELECT a.connection_id, a.workspace_id, a.granted_at,
             EXISTS (SELECT 1 FROM orbit.assistant_suggestion_consents s WHERE s.participation_id = a.id AND s.ended_at IS NULL) AS suggests
        FROM orbit.assistant_workspace_participations a
        JOIN orbit.memberships m ON m.id = a.membership_id AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
        JOIN orbit.assistant_connections c ON c.id = a.connection_id AND c.user_id = a.user_id
       WHERE a.user_id = ${userId} AND a.ended_at IS NULL AND c.issuer = ${issuer} AND ${tx.unsafe(LIVE_CONNECTION)}
       ORDER BY a.granted_at, a.connection_id`
    return {
      workspaces: memberships.map((m) => ({
        id: m.id,
        name: m.name,
        allows: ASSISTANT_CAPABILITIES
          .filter((c) => participationCovers(c.capability)
            && mayUseAssistantCapability({ userId, role: m.role, owner: m.owner }, c.capability)
            && enabled.some((e) => e.workspace_id === m.id && e.capability === c.capability))
          .map(({ capability, label }) => ({ capability, label })),
        allowsSuggestions: mayUseAssistantCapability({ userId, role: m.role, owner: m.owner }, 'suggest_test_cases')
          && enabled.some((e) => e.workspace_id === m.id && e.capability === 'suggest_test_cases'),
      })),
      participations: participating.map((p) => ({ connectionId: p.connection_id, workspaceId: p.workspace_id, since: p.granted_at.toISOString(), suggests: p.suggests })),
    }
  })
}

/**
 * The owner permits (`enabled`) or stops permitting a capability to assistants here. Permitting it
 * lets no assistant in by itself; stopping refuses it from the next access. Neither ends anyone's
 * participation, so permitting it again permits it to every assistant still taking part here. Asking
 * for what already holds changes nothing and succeeds.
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
 * The person allows their own live connection to take part in a workspace where they're a member,
 * whatever it permits now. Locks the membership and the connection for the write, so a concurrent
 * removal or disconnect waits and then ends it. Allowing what's already allowed changes nothing and
 * succeeds.
 */
export async function allowWorkspace(
  db: Db, userId: string, connectionId: string, workspaceId: string, issuer: string,
): Promise<{ ok: true } | AssistantAuthorityFailure> {
  if (!isOrbitId(workspaceId)) return { ok: false, reason: 'not_found' }
  if (!isOrbitId(connectionId)) return { ok: false, reason: 'connection_not_found' }
  try {
    return await db.begin(async (tx) => {
      const [m] = await tx<{ id: string }[]>`
        SELECT m.id FROM orbit.memberships m
         WHERE m.user_id = ${userId} AND m.workspace_id = ${workspaceId}
         FOR SHARE`
      if (!m) return { ok: false, reason: 'not_found' } as const
      const [c] = await tx`
        SELECT c.id FROM orbit.assistant_connections c
         WHERE c.id = ${connectionId} AND c.user_id = ${userId} AND c.issuer = ${issuer} AND ${tx.unsafe(LIVE_CONNECTION)}
         FOR SHARE`
      if (!c) return { ok: false, reason: 'connection_not_found' } as const
      await tx`
        INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
        VALUES (${connectionId}, ${userId}, ${workspaceId}, ${m.id})
        ON CONFLICT (connection_id, workspace_id) WHERE ended_at IS NULL DO NOTHING`
      return { ok: true } as const
    })
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: true }
    throw e
  }
}

/**
 * The person ends their assistant's participation in a workspace: all of its access there ends. The
 * connection stays, and so does everything in other workspaces. Ending what isn't in force changes
 * nothing and succeeds, for a member and their own connection.
 */
export async function endWorkspace(
  db: Db, userId: string, connectionId: string, workspaceId: string, issuer: string,
): Promise<{ ok: true } | AssistantAuthorityFailure> {
  if (!isOrbitId(workspaceId)) return { ok: false, reason: 'not_found' }
  if (!isOrbitId(connectionId)) return { ok: false, reason: 'connection_not_found' }
  return db.begin(async (tx) => {
    if (!(await lockStanding(tx, userId, workspaceId))) return { ok: false, reason: 'not_found' } as const
    const [c] = await tx`SELECT 1 FROM orbit.assistant_connections WHERE id = ${connectionId} AND user_id = ${userId} AND issuer = ${issuer}`
    if (!c) return { ok: false, reason: 'connection_not_found' } as const
    await tx`
      UPDATE orbit.assistant_workspace_participations SET ended_at = now(), ended_reason = 'revoked'
       WHERE connection_id = ${connectionId} AND user_id = ${userId} AND workspace_id = ${workspaceId} AND ended_at IS NULL`
    return { ok: true } as const
  })
}

/**
 * The person lets their assistant, already taking part in a workspace, also suggest there (Suggest Test
 * cases, as far as the workspace permits it and their own permissions reach). Their consent belongs to
 * that participation: it ends with it. Locks the membership, the connection and the participation for
 * the write, so a concurrent removal, disconnect or turning off waits and then ends it. Allowing what's
 * already allowed changes nothing and succeeds; an assistant that doesn't take part there is refused.
 */
export async function allowSuggestions(
  db: Db, userId: string, connectionId: string, workspaceId: string, issuer: string,
): Promise<{ ok: true } | AssistantAuthorityFailure> {
  if (!isOrbitId(workspaceId)) return { ok: false, reason: 'not_found' }
  if (!isOrbitId(connectionId)) return { ok: false, reason: 'connection_not_found' }
  try {
    return await db.begin(async (tx) => {
      const [m] = await tx`SELECT m.id FROM orbit.memberships m WHERE m.user_id = ${userId} AND m.workspace_id = ${workspaceId} FOR SHARE`
      if (!m) return { ok: false, reason: 'not_found' } as const
      const [c] = await tx`
        SELECT c.id FROM orbit.assistant_connections c
         WHERE c.id = ${connectionId} AND c.user_id = ${userId} AND c.issuer = ${issuer} AND ${tx.unsafe(LIVE_CONNECTION)}
         FOR SHARE`
      if (!c) return { ok: false, reason: 'connection_not_found' } as const
      const [a] = await tx<{ id: string }[]>`
        SELECT a.id FROM orbit.assistant_workspace_participations a
         WHERE a.connection_id = ${connectionId} AND a.user_id = ${userId} AND a.workspace_id = ${workspaceId} AND a.membership_id = ${m.id} AND a.ended_at IS NULL
         FOR SHARE`
      if (!a) return { ok: false, reason: 'not_taking_part' } as const
      await tx`
        INSERT INTO orbit.assistant_suggestion_consents (participation_id) VALUES (${a.id})
        ON CONFLICT (participation_id) WHERE ended_at IS NULL DO NOTHING`
      return { ok: true } as const
    })
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: true }
    throw e
  }
}

/**
 * The person stops their assistant suggesting in a workspace: its suggestion consent there ends. It keeps
 * taking part (reads), and suggestions already waiting stay theirs to review. Ending what isn't in force
 * changes nothing and succeeds, for a member and their own connection.
 */
export async function endSuggestions(
  db: Db, userId: string, connectionId: string, workspaceId: string, issuer: string,
): Promise<{ ok: true } | AssistantAuthorityFailure> {
  if (!isOrbitId(workspaceId)) return { ok: false, reason: 'not_found' }
  if (!isOrbitId(connectionId)) return { ok: false, reason: 'connection_not_found' }
  return db.begin(async (tx) => {
    if (!(await lockStanding(tx, userId, workspaceId))) return { ok: false, reason: 'not_found' } as const
    const [c] = await tx`SELECT 1 FROM orbit.assistant_connections WHERE id = ${connectionId} AND user_id = ${userId} AND issuer = ${issuer}`
    if (!c) return { ok: false, reason: 'connection_not_found' } as const
    await tx`
      UPDATE orbit.assistant_suggestion_consents s SET ended_at = now(), ended_reason = 'revoked'
        FROM orbit.assistant_workspace_participations a
       WHERE s.participation_id = a.id AND s.ended_at IS NULL
         AND a.connection_id = ${connectionId} AND a.user_id = ${userId} AND a.workspace_id = ${workspaceId}`
    return { ok: true } as const
  })
}

/**
 * Whether the assistant behind `grantId` (its person `userId`, in deployment `issuer`) may use
 * `capability` in `workspaceId` right now: every condition, in one statement, for a capability
 * participation covers, or (a suggestion) participation with the person's suggestion consent in force.
 * The one check every assistant access to workspace data must pass (the read tools call it on every
 * request, in the same read-only snapshot as their read: server/assistant/tools.ts; suggestions, in the
 * transaction that makes one: server/utils/testCaseSuggestions.ts). Returns the participation that
 * permits it, or null.
 */
export async function assistantWorkspaceAuthority(
  db: Queryable,
  { issuer, grantId, userId, workspaceId, capability }: { issuer: string; grantId: string; userId: string; workspaceId: string; capability: AssistantCapability },
): Promise<{ participationId: string } | null> {
  const suggests = suggestionConsentCovers(capability)
  if ((!participationCovers(capability) && !suggests) || !isOrbitId(workspaceId) || !isOrbitId(userId)) return null
  const [row] = await db<{ id: string }[]>`
    SELECT a.id
      FROM orbit.assistant_workspace_participations a
      ${suggests ? db`JOIN orbit.assistant_suggestion_consents s ON s.participation_id = a.id AND s.ended_at IS NULL` : db``}
      JOIN orbit.assistant_connections c ON c.id = a.connection_id
      JOIN orbit.memberships m ON m.id = a.membership_id
      JOIN orbit.workspaces w ON w.id = m.workspace_id
      JOIN orbit.workspace_assistant_policies p ON p.workspace_id = a.workspace_id AND p.capability = ${capability} AND p.disabled_at IS NULL
     WHERE a.workspace_id = ${workspaceId} AND a.user_id = ${userId} AND a.ended_at IS NULL
       AND c.issuer = ${issuer} AND c.grant_id = ${grantId} AND c.user_id = a.user_id AND ${db.unsafe(LIVE_CONNECTION)}
       AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
       AND ${db.unsafe(SQL_MAY_USE_ASSISTANT_CAPABILITY[capability])}`
  return row ? { participationId: row.id } : null
}

/**
 * The workspaces where the assistant behind `grantId` may use any capability right now, each with exactly
 * the capabilities it may use there: for each, assistantWorkspaceAuthority holds (the same conditions,
 * the same joins, the person's permission per capability), in one statement. Only what's needed to
 * choose one: its identity, name and those capabilities (in ASSISTANT_CAPABILITIES order). Ordered by
 * name, then identity. Never anything about workspaces it can't use, their members or their purpose.
 */
export async function assistantWorkspaceCapabilities(
  db: Queryable,
  { issuer, grantId, userId }: { issuer: string; grantId: string; userId: string },
): Promise<{ id: string; name: string; capabilities: AssistantCapability[] }[]> {
  const covered = ASSISTANT_CAPABILITIES.filter((c) => consentCovers(c.capability))
  if (!covered.length || !isOrbitId(userId)) return []
  // Per policy row: the person's own permission for that row's capability, and for a suggestion their
  // suggestion consent on this participation. Capabilities no consent covers match nothing. (Identifiers
  // and expressions here are Orbit's own constants, never input.)
  const consented = `EXISTS (SELECT 1 FROM orbit.assistant_suggestion_consents s WHERE s.participation_id = a.id AND s.ended_at IS NULL)`
  const mayUse = `CASE p.capability ${covered.map((c) => `WHEN '${c.capability}' THEN ${SQL_MAY_USE_ASSISTANT_CAPABILITY[c.capability]}${suggestionConsentCovers(c.capability) ? ` AND ${consented}` : ''}`).join(' ')} ELSE false END`
  const rows = await db<{ id: string; name: string; capability: AssistantCapability }[]>`
    SELECT w.id, w.name, p.capability
      FROM orbit.assistant_workspace_participations a
      JOIN orbit.assistant_connections c ON c.id = a.connection_id
      JOIN orbit.memberships m ON m.id = a.membership_id
      JOIN orbit.workspaces w ON w.id = m.workspace_id
      JOIN orbit.workspace_assistant_policies p ON p.workspace_id = a.workspace_id AND p.disabled_at IS NULL
     WHERE a.user_id = ${userId} AND a.ended_at IS NULL
       AND c.issuer = ${issuer} AND c.grant_id = ${grantId} AND c.user_id = a.user_id AND ${db.unsafe(LIVE_CONNECTION)}
       AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
       AND ${db.unsafe(mayUse)}
     ORDER BY lower(w.name), w.id
     LIMIT ${500 * covered.length}`
  const byWorkspace = new Map<string, { id: string; name: string; capabilities: AssistantCapability[] }>()
  for (const r of rows) {
    const w = byWorkspace.get(r.id) ?? byWorkspace.set(r.id, { id: r.id, name: r.name, capabilities: [] }).get(r.id)!
    w.capabilities.push(r.capability)
  }
  const order = (c: AssistantCapability) => covered.findIndex((x) => x.capability === c)
  return [...byWorkspace.values()].map((w) => ({ ...w, capabilities: w.capabilities.sort((x, y) => order(x) - order(y)) }))
}

/** The workspaces where the assistant behind `grantId` may use `capability` right now (assistantWorkspaceCapabilities, for one). */
export async function assistantAuthorizedWorkspaces(
  db: Queryable,
  { issuer, grantId, userId, capability }: { issuer: string; grantId: string; userId: string; capability: AssistantCapability },
): Promise<{ id: string; name: string }[]> {
  if (!consentCovers(capability)) return []
  return (await assistantWorkspaceCapabilities(db, { issuer, grantId, userId }))
    .filter((w) => w.capabilities.includes(capability))
    .map(({ id, name }) => ({ id, name }))
}
