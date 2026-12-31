import type { Role } from './workspaces'

/**
 * Who may do what in a workspace: Orbit's whole authority model, in one place.
 *
 *   Owners grant stewardship. Stewards invite membership. Members belong and participate.
 *
 * Ownership is workspaces.owner_id, never a role. Only a transfer moves it (mayTransferOwnership,
 * server/utils/ownership.ts); nothing creates a second owner or leaves a workspace without one.
 * Roles are 'admin' (Steward in the product) and 'member'.
 *
 * Each rule exists twice, deliberately side by side: as a function, for deciding and explaining
 * an answer before writing, and as SQL, checked again inside the very statement that writes, so
 * a decision and its write can never drift apart. Tests check that both always agree.
 *
 * Assistants (server/utils/assistant-authority.ts, migrations 014–016, 018). A person's assistant
 * connection is identity, not authority: an assistant acts in a workspace only within its person's
 * own authority, never beyond it. It may use a capability there only while, at the moment of access,
 * its connection is live, its person is a member (under the same membership it was allowed in under)
 * whose own permissions cover the capability (mayUseAssistantCapability), the workspace's policy
 * permits it now (mayChangeAssistantPolicy: the owner and stewards decide; disabled by default;
 * permitting it lets no assistant in), and the person has given that connection access there (owners
 * too). Access covers ordinary reads and, each through its own consent record, Suggest Test cases and
 * Suggest Knowledge changes: never other classes. The policy changes effective authority at once, both ways, and never ends anyone's access;
 * turning it off, losing membership or disconnecting ends it, and rejoining or connecting again
 * restores nothing.
 */

/** Someone's standing in one workspace. */
export interface Standing {
  userId: string
  role: Role
  owner: boolean
  /**
   * They hold a pending Steward invitation from the workspace's current owner: the owner has
   * offered them stewardship and it can still be accepted. (Known for a target; see standingOf.)
   */
  stewardshipOffered?: boolean
}

export type MembershipAction = 'promote' | 'demote' | 'remove'

/**
 * What `actor` may do to `target`'s membership. Nobody acts on themselves or on the owner.
 * The owner promotes Members, demotes Stewards and removes either; a Steward removes Members,
 * except a Member the owner has offered stewardship to, whose place is the owner's decision
 * while that offer stands. Members manage nobody.
 */
export function allowedActions(actor: Standing, target: Standing): MembershipAction[] {
  if (target.owner || target.userId === actor.userId) return []
  if (actor.owner) return target.role === 'member' ? ['promote', 'remove'] : ['demote', 'remove']
  if (actor.role === 'admin' && target.role === 'member' && !target.stewardshipOffered) return ['remove']
  return []
}

/**
 * Whether the only thing keeping `actor` from removing `target` is the owner's standing offer of
 * stewardship to them ('stewardship_offered', rather than a plain 'forbidden').
 */
export function blockedByStewardshipOffer(actor: Standing, target: Standing): boolean {
  return !!target.stewardshipOffered && !allowedActions(actor, target).includes('remove')
    && allowedActions(actor, { ...target, stewardshipOffered: false }).includes('remove')
}

/**
 * Whether `actor` may hand ownership to `target`: only the owner, and only to someone else who
 * belongs here (Member or Steward alike). Kept apart from allowedActions on purpose, so the
 * `actions` vocabulary that browsers already interpret never gains a value they don't know.
 */
export function mayTransferOwnership(actor: Standing, target: Standing): boolean {
  return actor.owner && !target.owner && target.userId !== actor.userId
}

/** Which roles `actor` may offer by invitation: the owner offers either; a Steward, Member only. */
export function mayInvite(actor: Standing, role: Role): boolean {
  return role === 'admin' ? actor.owner : actor.owner || actor.role === 'admin'
}

/** The roles `actor` may offer by invitation, in order: none for a member. */
export function offerableRoles(actor: Standing): Role[] {
  return (['member', 'admin'] as const).filter((role) => mayInvite(actor, role))
}

/**
 * Whether `actor` may make Definitions here, and their next versions: the owner and stewards. Every member may discover and
 * view the workspace's Definitions; making them is looking after the workspace's shared language.
 */
export function mayCreateDefinitions(actor: Standing): boolean {
  return actor.owner || actor.role === 'admin'
}

/**
 * Whether `actor` may make Workflows here: every member, whatever their role. Making one doesn't make
 * it theirs: it belongs to the workspace, and the owner and stewards may change it too.
 */
export function mayCreateWorkflows(actor: Standing): boolean {
  return actor.role === 'admin' || actor.role === 'member'
}

/**
 * Whether `actor` may change a Workflow's draft (made by `createdBy`): the owner and stewards, any
 * Workflow's; a member, those they made, while they belong here. Every member may look at every
 * Workflow. Publishing and running them are separate, later decisions: this grants neither.
 */
export function mayEditWorkflowDraft(actor: Standing, createdBy: string): boolean {
  return actor.owner || actor.role === 'admin' || createdBy === actor.userId
}

/**
 * Whether `actor` may make Knowledge documents here and save new revisions of any of them: the owner
 * and stewards. Every member may discover and read every document and every revision. Having written
 * a document or a revision grants nothing more: a member who wrote one can't change it.
 */
export function mayEditKnowledge(actor: Standing): boolean {
  return actor.owner || actor.role === 'admin'
}

/**
 * What a workspace may permit assistants to do, each named explicitly, with its class
 * (assistant-authority.ts ASSISTANT_CAPABILITIES). A new capability is a new value here (and in the
 * policy CHECK: migrations 014, 016, 018, 025, 026, 027): no policy made before it covers it, so the owner and stewards
 * decide whether to permit it. There is no "all".
 */
export type AssistantCapability = 'read_definitions' | 'read_features' | 'read_knowledge' | 'read_workflows' | 'suggest_test_cases' | 'suggest_knowledge_changes'

/**
 * Whether `actor` may change which capabilities the workspace permits to assistants: the owner and
 * stewards, for every capability, as they govern the workspace's other shared things (its Knowledge,
 * its Definitions). Members see the policy but can't change it. Permitting a capability lets no
 * assistant in: each person decides where their own may take part.
 */
export function mayChangeAssistantPolicy(actor: Standing): boolean {
  return actor.owner || actor.role === 'admin'
}

/**
 * Whether `actor`'s own permissions here cover `capability`, so their assistant may use it: an
 * assistant never exceeds its person. Read Definitions: every member, as every member may
 * discover and view the workspace's Definitions. Read Features: every member, as every member may
 * read the Feature Library. Read Knowledge: every member, as every member may discover, search and read
 * the workspace's Knowledge, every revision included. Read Workflows: every member, as every member may
 * look at every Workflow's places: its overview (its journey and applied Mappings), its Executions, and
 * its Test suite with its Test runs and results. Suggest Test cases: every member, as a role; for each Workflow,
 * only where the person may write its Test cases themselves (mayEditWorkflowDraft, checked by
 * server/utils/testCaseSuggestions.ts for the Workflow named), so a suggestion is never one its person couldn't make.
 * Suggest Knowledge changes: whoever may write Knowledge here themselves (mayEditKnowledge), for the same reason.
 */
export function mayUseAssistantCapability(actor: Standing, capability: AssistantCapability): boolean {
  switch (capability) {
    case 'read_definitions': return actor.role === 'admin' || actor.role === 'member'
    case 'read_features': return actor.role === 'admin' || actor.role === 'member'
    case 'read_knowledge': return actor.role === 'admin' || actor.role === 'member'
    case 'read_workflows': return actor.role === 'admin' || actor.role === 'member'
    case 'suggest_test_cases': return actor.role === 'admin' || actor.role === 'member'
    case 'suggest_knowledge_changes': return mayEditKnowledge(actor)
  }
}

/** Whether `actor` may withdraw an invitation offering `role`. */
export function mayRevoke(actor: Standing, role: Role): boolean {
  return mayInvite(actor, role) // whoever may offer a role may withdraw such an offer
}

/**
 * A role, for an invitation to offer or a membership to have: exactly 'member' or 'admin', as
 * written. Nothing is mapped or guessed, and 'owner' is never one: ownership isn't a role.
 */
export function parseRole(input: unknown): Role | null {
  return input === 'member' || input === 'admin' ? input : null
}

// --- The same rules in SQL. Aliases: m = the actor's membership, w = its workspace,
// t = the target membership, i = an invitation. ---

const IS_OWNER = `(w.owner_id = m.user_id)`
const NOT_SELF_OR_OWNER = `(t.user_id <> w.owner_id AND t.user_id <> m.user_id)`

/**
 * Standing.stewardshipOffered, over target `t` in workspace `w`: a pending Steward invitation to
 * t's address, from w's current owner (so still acceptable; one from a former owner doesn't count).
 */
export const SQL_STEWARDSHIP_OFFERED = `EXISTS (
  SELECT 1 FROM orbit.invitations offer, orbit.users offered
  WHERE offered.id = t.user_id AND offer.workspace_id = t.workspace_id AND offer.email = lower(offered.email)
    AND offer.role = 'admin' AND offer.invited_by = w.owner_id
    AND offer.accepted_at IS NULL AND offer.declined_at IS NULL AND offer.revoked_at IS NULL AND offer.expires_at > now())`

export const SQL_MAY = {
  promote: `(${IS_OWNER} AND t.role = 'member' AND ${NOT_SELF_OR_OWNER})`,
  demote: `(${IS_OWNER} AND t.role = 'admin' AND ${NOT_SELF_OR_OWNER})`,
  remove: `(${NOT_SELF_OR_OWNER} AND (${IS_OWNER} OR (m.role = 'admin' AND t.role = 'member' AND NOT ${SQL_STEWARDSHIP_OFFERED})))`,
  /** Offering `role` by invitation. */
  invite: (role: Role) => (role === 'admin' ? IS_OWNER : `(m.role = 'admin' OR ${IS_OWNER})`),
  /** Withdrawing invitation `i`. */
  revoke: `(${IS_OWNER} OR (m.role = 'admin' AND i.role = 'member'))`,
  /** Handing ownership of `w` to the member `t` (mayTransferOwnership). */
  transfer: `(${IS_OWNER} AND ${NOT_SELF_OR_OWNER})`,
  /** Making a Definition in `w`, or a next version of one (mayCreateDefinitions). */
  createDefinition: `(${IS_OWNER} OR m.role = 'admin')`,
  /** Making a Workflow in `w` (mayCreateWorkflows): any member, whatever their role. */
  createWorkflow: `(m.role IN ('admin', 'member'))`,
  /** Changing the draft of Workflow `wf` in `w` (mayEditWorkflowDraft). */
  editWorkflowDraft: `(${IS_OWNER} OR m.role = 'admin' OR wf.created_by = m.user_id)`,
  /** Making a Knowledge document in `w`, or a new revision of one (mayEditKnowledge). */
  editKnowledge: `(${IS_OWNER} OR m.role = 'admin')`,
  /** Changing `w`'s assistant policy (mayChangeAssistantPolicy). */
  changeAssistantPolicy: `(${IS_OWNER} OR m.role = 'admin')`,
} as const

/** mayUseAssistantCapability, for the member `m` of workspace `w`. */
export const SQL_MAY_USE_ASSISTANT_CAPABILITY: Record<AssistantCapability, string> = {
  read_definitions: `(m.role IN ('admin', 'member'))`,
  read_features: `(m.role IN ('admin', 'member'))`,
  read_knowledge: `(m.role IN ('admin', 'member'))`,
  read_workflows: `(m.role IN ('admin', 'member'))`,
  suggest_test_cases: `(m.role IN ('admin', 'member'))`,
  suggest_knowledge_changes: SQL_MAY.editKnowledge,
}

/**
 * Whether invitation `i` (in workspace `w`) can still be accepted as offered, beyond being
 * pending: a Steward invitation only while its inviter is the owner. Migration 007 checks the
 * same at commit. A Member invitation stays valid whatever became of its inviter.
 */
export const SQL_OFFER_STANDS = `(i.role = 'member' OR w.owner_id = i.invited_by)`
