import { WORKSPACE_ACCESS_TERMS } from '#shared/features/assistantAccess'
import {
  type AssistantCapability, SQL_MAY, SQL_MAY_USE_ASSISTANT_CAPABILITY,
  mayChangeAssistantPolicy, mayEditKnowledge, mayUseAssistantCapability,
} from './authority'
import type { Db, Queryable } from './db'
import { type Role, isOrbitId, lockStanding } from './workspaces'

/**
 * Workspace assistant authority (migrations 014–016, 018, 025–027). The domain, and why:
 * docs/domain/assistant-authority.md. Personal settings decides WHERE an assistant may take part (its
 * person's workspace access); the workspace decides WHAT assistants may do there; Orbit enforces both. A
 * personal assistant connection (013) establishes who the assistant acts for, nothing more. It may use a
 * capability in a workspace only while ALL of these hold, at the moment of access
 * (assistantWorkspaceAuthority, one statement):
 *
 *   1. its personal connection is live (not ended; consent not run out);
 *   2. its person is a member of the workspace, under the same membership it was given access under;
 *   3. the person's own permissions there cover the capability (mayUseAssistantCapability);
 *   4. the workspace's policy permits the capability now (any enablement in force);
 *   5. the person has given that connection access to that workspace (a participation), and hasn't
 *      ended it;
 *   6. for a suggestion capability: that access includes it (its own consent record is in force);
 *   7. for Suggest Knowledge changes: the workspace permits Read Knowledge now too, as a change is prepared
 *      from what's read.
 * Access covers ordinary reads (participationCovers) and, each through a consent record of its own, exactly
 * Suggest Test cases (suggestionConsentCovers) and Suggest Knowledge changes (knowledgeConsentCovers): neither
 * record covers the other. Sensitive reads, writes, execution and any later suggestion type are covered by
 * none of them: each would be decided on its own when it's introduced.
 *
 * Access: one decision per assistant and workspace, the person's own. Given now, it is the workspace
 * access and both its suggestion consents, made together in one transaction (allowWorkspace): every ordinary
 * read the workspace permits, now and later, and private suggestions (Test cases, and changes to Knowledge
 * documents) wherever the workspace permits them, always within the person's own permissions. Access given
 * before that (a participation missing either consent) stays as it was given, until its person updates it
 * explicitly (allowSuggestions: Update access); turning a workspace on again changes nothing that's
 * already on. Both grants happen only under the terms offered now, named by the request that asks
 * (WORKSPACE_ACCESS_TERMS): a request naming none (a page loaded before these terms, which promised reading
 * only) or other terms is refused ('terms_outdated'), granting nothing. Revocation is honoured from any page:
 * a page loaded before still turns suggestions off for one workspace (endSuggestions), leaving that access
 * for reading only, as access given then was. Turning it off ends all of that assistant's access there, its consents with it (026's and
 * 027's triggers), and only there. Leaving the workspace or the connection ending ends every participation that
 * depended on it (migration 015 records why and when); rejoining or connecting again starts something no
 * earlier participation refers to, so it needs a fresh decision. 014's per-capability authorizations are
 * history: none authorizes anything, and none was carried over. Suggestions stay private to their person
 * and never become Test cases unless that person adds them (server/utils/testCaseSuggestions.ts). Nothing
 * here relies on an assistant asking its person before it acts.
 *
 * Policy: disabled by default; the owner and stewards change it, for every capability
 * (mayChangeAssistantPolicy); enabling grants nobody anything. It changes effective authority at once,
 * both ways, and never ends anyone's access: enabling a capability again permits it to every assistant
 * whose access, still in force, covers it.
 *
 * Every change runs in one transaction that locks what it depends on (FOR SHARE), so a concurrent
 * removal or disconnect either waits for it and then ends it, or is seen by it. The access check
 * itself depends on nothing written earlier being right: it re-checks every condition.
 */

/**
 * Kinds of capability. Participation covers ordinary reads, by class: a read the workspace permits later
 * is covered too. Sensitive reads, writes and execution are outside personal workspace access, and a
 * capability of those classes is never authorized by it.
 */
export type AssistantCapabilityClass = 'read' | 'sensitive_read' | 'suggest' | 'write' | 'execute'
export const PARTICIPATION_COVERS: readonly AssistantCapabilityClass[] = ['read']
/**
 * What a suggestion consent record covers, on top of its participation (and only with it): exactly the
 * suggestion capabilities named here, never the suggestion class. A suggestion type introduced later isn't
 * covered by any consent given before it: it's evaluated on its own, and decided with its own wording.
 */
export const SUGGESTION_CONSENT_COVERS: readonly AssistantCapability[] = ['suggest_test_cases']
/** What a Knowledge suggestion consent record covers, in the same way: a consent of its own (migration 027). */
export const KNOWLEDGE_CONSENT_COVERS: readonly AssistantCapability[] = ['suggest_knowledge_changes']
/** Where the consent to each suggestion capability is recorded. */
const CONSENTS: Partial<Record<AssistantCapability, string>> = {
  suggest_test_cases: 'orbit.assistant_suggestion_consents',
  suggest_knowledge_changes: 'orbit.assistant_knowledge_suggestion_consents',
}
/** A capability that's only usable while the workspace permits another one too. */
export const CAPABILITY_NEEDS: Partial<Record<AssistantCapability, AssistantCapability>> = { suggest_knowledge_changes: 'read_knowledge' }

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
    description: 'Prepare Test cases for a Workflow, which only the person who asked sees and reviews. Nothing joins a Test suite until they add it.',
  },
  {
    capability: 'suggest_knowledge_changes',
    class: 'suggest',
    label: 'Suggest Knowledge changes',
    action: 'suggest Knowledge changes',
    description: 'Prepare changes to existing Knowledge documents, which only the person who asked sees and reviews. For assistants of the owner and stewards, and only while Read Knowledge is allowed too. Nothing in Knowledge changes until the person saves it.',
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

/**
 * Whether `capability` is one a suggestion consent record covers (with its participation): a known suggestion
 * capability, named in SUGGESTION_CONSENT_COVERS. Another suggestion capability, as it would be described, isn't.
 */
export function suggestionConsentCovers(
  capability: unknown,
  capabilities: readonly { capability: string; class: AssistantCapabilityClass }[] = ASSISTANT_CAPABILITIES,
): boolean {
  const known = capabilities.find((c) => c.capability === capability)
  return !!known && known.class === 'suggest' && (SUGGESTION_CONSENT_COVERS as readonly string[]).includes(known.capability)
}

/** Whether `capability` is one a Knowledge suggestion consent record covers (with its participation). */
export function knowledgeConsentCovers(capability: unknown): boolean {
  const known = ASSISTANT_CAPABILITIES.find((c) => c.capability === capability)
  return !!known && known.class === 'suggest' && (KNOWLEDGE_CONSENT_COVERS as readonly string[]).includes(known.capability)
}

/** Whether a person's workspace access can cover `capability`: ordinary reads, or (each with its own consent record) a suggestion capability. */
export const consentCovers = (capability: unknown) => participationCovers(capability) || suggestionConsentCovers(capability) || knowledgeConsentCovers(capability)

/** Workspace Settings → Assistants: the workspace's policy, and whether this person may change it. */
export interface WorkspaceAssistantsView {
  /** May change the policy: the owner and stewards. */
  canChangePolicy: boolean
  policy: (Omit<AssistantCapabilityInfo, 'class'> & { enabled: boolean })[]
}

/** Personal settings → Assistants: where the person's assistants may take part, and what each workspace allows them. */
export interface PersonalWorkspaceAccess {
  /**
   * Every workspace the person belongs to, by name, with what assistants may read there now (`allows`), and
   * whether it permits them to suggest Test cases now (`allowsSuggestions`) and Knowledge changes now
   * (`allowsKnowledgeSuggestions`), within the person's own permissions. `writesKnowledge`: whether they may write
   * Knowledge there themselves, so whether their assistant could ever suggest changes to it.
   */
  workspaces: {
    id: string; name: string; allows: { capability: AssistantCapability; label: string }[]
    allowsSuggestions: boolean; allowsKnowledgeSuggestions: boolean; writesKnowledge: boolean
  }[]
  /**
   * The workspace access in force: which of the person's live connections may take part where, and since
   * when. `includesSuggestions`: whether that access includes Test case suggestions (its consent record), and
   * `includesKnowledgeSuggestions`, Knowledge suggestions (theirs). Access given now always includes both; false
   * is access given before that kind was part of it, until its person updates it.
   */
  participations: {
    connectionId: string; workspaceId: string; since: string; includesSuggestions: boolean; includesKnowledgeSuggestions: boolean
    /**
     * @deprecated The same as `includesSuggestions`, under its earlier name, for Personal settings pages loaded
     * before it was renamed: they show their suggestions switch from it, so it must stay true to what's in force.
     */
    suggests: boolean
  }[]
}

export type AssistantAuthorityFailure =
  | { ok: false; reason: 'not_found' } // not a member here (or no such workspace): nothing is confirmed
  | { ok: false; reason: 'invalid_capability' }
  | { ok: false; reason: 'forbidden' } // policy: neither the owner nor a steward
  | { ok: false; reason: 'connection_not_found' } // not their connection in this deployment (a live one, to allow it)
  | { ok: false; reason: 'not_taking_part' } // Update access: the assistant has no access to that workspace
  | { ok: false; reason: 'terms_outdated' } // a grant that doesn't name the terms offered now (a page loaded before them)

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
    const participating = await tx<{ connection_id: string; workspace_id: string; granted_at: Date; includes_suggestions: boolean; includes_knowledge: boolean }[]>`
      SELECT a.connection_id, a.workspace_id, a.granted_at,
             EXISTS (SELECT 1 FROM orbit.assistant_suggestion_consents s WHERE s.participation_id = a.id AND s.ended_at IS NULL) AS includes_suggestions,
             EXISTS (SELECT 1 FROM orbit.assistant_knowledge_suggestion_consents s WHERE s.participation_id = a.id AND s.ended_at IS NULL) AS includes_knowledge
        FROM orbit.assistant_workspace_participations a
        JOIN orbit.memberships m ON m.id = a.membership_id AND m.user_id = a.user_id AND m.workspace_id = a.workspace_id
        JOIN orbit.assistant_connections c ON c.id = a.connection_id AND c.user_id = a.user_id
       WHERE a.user_id = ${userId} AND a.ended_at IS NULL AND c.issuer = ${issuer} AND ${tx.unsafe(LIVE_CONNECTION)}
       ORDER BY a.granted_at, a.connection_id`
    return {
      workspaces: memberships.map((m) => {
        const who = { userId, role: m.role, owner: m.owner }
        const permits = (c: AssistantCapability): boolean => enabled.some((e) => e.workspace_id === m.id && e.capability === c)
          && (!CAPABILITY_NEEDS[c] || permits(CAPABILITY_NEEDS[c]))
        const allows = (c: AssistantCapability) => mayUseAssistantCapability(who, c) && permits(c)
        return {
          id: m.id,
          name: m.name,
          allows: ASSISTANT_CAPABILITIES.filter((c) => participationCovers(c.capability) && allows(c.capability)).map(({ capability, label }) => ({ capability, label })),
          allowsSuggestions: allows('suggest_test_cases'),
          allowsKnowledgeSuggestions: allows('suggest_knowledge_changes'),
          writesKnowledge: mayEditKnowledge(who),
        }
      }),
      participations: participating.map((p) => ({
        connectionId: p.connection_id, workspaceId: p.workspace_id, since: p.granted_at.toISOString(),
        includesSuggestions: p.includes_suggestions, includesKnowledgeSuggestions: p.includes_knowledge, suggests: p.includes_suggestions,
      })),
    }
  })
}

/**
 * The owner or a steward permits (`enabled`) or stops permitting a capability to assistants here.
 * Permitting it lets no assistant in by itself; stopping refuses it from the next access. Neither ends
 * anyone's access, so permitting it again permits it to every assistant whose access here covers it.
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
 * The person gives their own live connection access to a workspace where they're a member, whatever it
 * permits now: every ordinary read the workspace permits, now and later, and private suggestions (Test cases,
 * and changes to Knowledge documents) wherever it permits them, within their own permissions. The access and its
 * two suggestion consent records are made together, in one transaction: all or none. Locks the membership and the connection for the
 * write, so a concurrent removal or disconnect waits and then ends it. Giving access that's already in
 * force changes nothing and succeeds; in particular, access given earlier for less stays so
 * (updating it is its person's separate, explicit decision: allowSuggestions). `terms` are the terms the
 * request says the person accepted: anything but the terms offered now (WORKSPACE_ACCESS_TERMS) is refused
 * first, with nothing looked up or made.
 */
export async function allowWorkspace(
  db: Db, userId: string, connectionId: string, workspaceId: string, issuer: string, terms: unknown,
): Promise<{ ok: true } | AssistantAuthorityFailure> {
  if (terms !== WORKSPACE_ACCESS_TERMS) return { ok: false, reason: 'terms_outdated' }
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
      const [made] = await tx<{ id: string }[]>`
        INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
        VALUES (${connectionId}, ${userId}, ${workspaceId}, ${m.id})
        ON CONFLICT (connection_id, workspace_id) WHERE ended_at IS NULL DO NOTHING
        RETURNING id`
      // Only access made now includes suggestions; access already in force is left exactly as it was given.
      if (made) {
        await tx`INSERT INTO orbit.assistant_suggestion_consents (participation_id) VALUES (${made.id})`
        await tx`INSERT INTO orbit.assistant_knowledge_suggestion_consents (participation_id) VALUES (${made.id})`
      }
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
 * Update access (Personal settings, for access given before it included every kind of suggestion it does now):
 * the person explicitly extends their assistant's access to a workspace to what access given now includes:
 * private Test case suggestions and private suggestions of changes to Knowledge documents, wherever the
 * workspace permits them and their own permissions reach. Whichever consent is missing is made; one in force
 * stays as it is. Its consent records belong to that access: they end with it. Locks the
 * membership, the connection and the participation for the write, so a concurrent removal, disconnect or
 * turning off waits and then ends it. Updating what already includes them changes nothing and succeeds;
 * an assistant with no access there is refused. As for giving access, `terms` must be the terms offered now
 * (WORKSPACE_ACCESS_TERMS), or nothing is looked up or made.
 */
export async function allowSuggestions(
  db: Db, userId: string, connectionId: string, workspaceId: string, issuer: string, terms: unknown,
): Promise<{ ok: true } | AssistantAuthorityFailure> {
  if (terms !== WORKSPACE_ACCESS_TERMS) return { ok: false, reason: 'terms_outdated' }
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
      await tx`
        INSERT INTO orbit.assistant_knowledge_suggestion_consents (participation_id) VALUES (${a.id})
        ON CONFLICT (participation_id) WHERE ended_at IS NULL DO NOTHING`
      return { ok: true } as const
    })
  } catch (e) {
    if (isUniqueViolation(e)) return { ok: true }
    throw e
  }
}

/**
 * Revocation from a Personal settings page loaded before suggestions became part of workspace access (its
 * "Suggest Test cases" switch, turned off): honoured, as revocation always is, whichever page sends it. That
 * access's suggestion consent records end ('revoked'), the Knowledge one included: that page knows of one kind of
 * suggestion only, and says what's left is reading, so nothing more may be. The access itself stays, for reading
 * only, as access given then was, and suggestions already waiting stay the person's to review. Today's page doesn't offer it:
 * it offers turning the workspace off, and Update access to include suggestions again. Ending what isn't in
 * force changes nothing and succeeds, for a member and their own connection.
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
    await tx`
      UPDATE orbit.assistant_knowledge_suggestion_consents s SET ended_at = now(), ended_reason = 'revoked'
        FROM orbit.assistant_workspace_participations a
       WHERE s.participation_id = a.id AND s.ended_at IS NULL
         AND a.connection_id = ${connectionId} AND a.user_id = ${userId} AND a.workspace_id = ${workspaceId}`
    return { ok: true } as const
  })
}

/**
 * Whether the assistant behind `grantId` (its person `userId`, in deployment `issuer`) may use
 * `capability` in `workspaceId` right now: every condition, in one statement, for a capability
 * participation covers (an ordinary read), or for a suggestion capability, participation whose own consent
 * record for it is in force (access given now has both; access given earlier may lack either) and, where it
 * needs another capability (CAPABILITY_NEEDS), the workspace's permission for that too.
 * The one check every assistant access to workspace data must pass (the read tools call it on every
 * request, in the same read-only snapshot as their read: server/assistant/tools.ts; suggestions, in the
 * transaction that makes one: server/utils/testCaseSuggestions.ts, knowledgeSuggestions.ts). Returns the participation that
 * permits it, or null.
 */
export async function assistantWorkspaceAuthority(
  db: Queryable,
  { issuer, grantId, userId, workspaceId, capability }: { issuer: string; grantId: string; userId: string; workspaceId: string; capability: AssistantCapability },
): Promise<{ participationId: string } | null> {
  if (!consentCovers(capability) || !isOrbitId(workspaceId) || !isOrbitId(userId)) return null
  const needs = CAPABILITY_NEEDS[capability]
  const [row] = await db<{ id: string }[]>`
    SELECT a.id
      FROM orbit.assistant_workspace_participations a
      ${CONSENTS[capability] ? db.unsafe(`JOIN ${CONSENTS[capability]} s ON s.participation_id = a.id AND s.ended_at IS NULL`) : db``}
      JOIN orbit.assistant_connections c ON c.id = a.connection_id
      JOIN orbit.memberships m ON m.id = a.membership_id
      JOIN orbit.workspaces w ON w.id = m.workspace_id
      JOIN orbit.workspace_assistant_policies p ON p.workspace_id = a.workspace_id AND p.capability = ${capability} AND p.disabled_at IS NULL
      ${needs ? db`JOIN orbit.workspace_assistant_policies n ON n.workspace_id = a.workspace_id AND n.capability = ${needs} AND n.disabled_at IS NULL` : db``}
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
  // Per policy row: the person's own permission for that row's capability and, for a suggestion capability, its
  // consent record on this participation, with the policy for whatever it needs. Capabilities no access covers match nothing. (Identifiers
  // and expressions here are Orbit's own constants, never input.)
  const consented = (c: AssistantCapability) => (CONSENTS[c] ? ` AND EXISTS (SELECT 1 FROM ${CONSENTS[c]} s WHERE s.participation_id = a.id AND s.ended_at IS NULL)` : '')
  const needed = (c: AssistantCapability) => (CAPABILITY_NEEDS[c] ? ` AND EXISTS (SELECT 1 FROM orbit.workspace_assistant_policies n WHERE n.workspace_id = a.workspace_id AND n.capability = '${CAPABILITY_NEEDS[c]}' AND n.disabled_at IS NULL)` : '')
  const mayUse = `CASE p.capability ${covered.map((c) => `WHEN '${c.capability}' THEN ${SQL_MAY_USE_ASSISTANT_CAPABILITY[c.capability]}${consented(c.capability)}${needed(c.capability)}`).join(' ')} ELSE false END`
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
