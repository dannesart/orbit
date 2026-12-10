# Assistant authority

How a person's assistant (such as Claude) comes to be allowed to do anything in an Orbit workspace, and how that permission ends. These are the domain's rules, independent of how Orbit implements them.

## Concepts

**Person.** Someone with an Orbit account. People belong to workspaces; workspaces don't own people.

**Workspace.** A shared place. It has exactly one **Owner**, who governs it. Its other **members** are Stewards or Members. What each may do there is their **personal authority** in that workspace.

**Assistant connection.** A link a person makes between their own Orbit account and an external assistant, through Orbit's sign-in and consent. It belongs to that person only and lasts at most 90 days from consent. A connection establishes **identity**: requests come from this assistant, acting for this person. It establishes nothing else.

**Capability.** One named thing an assistant could be allowed to do in a workspace. The first is **Read Definitions**: find and read the workspace's Definitions, changing nothing. Capabilities are listed one by one; there is no "everything".

**Workspace policy.** For each capability, whether the workspace permits it to assistants at all. It belongs to the workspace and is governed by its Owner.

**Personal authorization.** A person's explicit decision that one of their own assistant connections may use one capability in one workspace.

**Workspace authority.** What an assistant may actually do in a workspace at a given moment: the result of all of the above together, never any one of them alone.

## Relationships

- A connection belongs to one person. A person may have several connections.
- A personal authorization names exactly one connection, one workspace and one capability, and is given by that connection's own person.
- A policy names one workspace and one capability.
- Nothing about a connection, a membership or a policy refers to any other workspace.

## The authority conditions

An assistant may use a capability in a workspace only while **all** of these hold, **at the moment of access**:

1. **Its connection is active.** It hasn't been disconnected, replaced or revoked, and consent hasn't run out.
2. **Its person is a member** of the workspace, by the same membership under which they authorized it.
3. **Its person's own authority there covers the capability.** An assistant never exceeds its person: it can't be allowed what its person couldn't do themselves. Every member may read the workspace's Definitions, so Read Definitions is open to every member's assistant.
4. **The workspace's policy permits the capability**, as it did when the person authorized it.
5. **The person has authorized that connection for that capability in that workspace**, and hasn't revoked it.

*Why all five, every time.* Each condition belongs to a different decision-maker and can change independently: the person (connection, authorization), the workspace's governance (membership, policy) and Orbit's rules (personal authority). Authority that was right yesterday may not be right now, so nothing is decided once and remembered. Every access asks again.

## Policy

- **Disabled by default.** A workspace exposes nothing to assistants until its Owner decides it should.
- **Only the Owner changes it.** It's a decision about what the workspace allows, which is governance.
- **Enabling grants nobody anything.** It makes a capability *possible*; each person still decides for their own assistant. *Why:* an Owner governs the workspace, not other people's assistants or accounts.
- **The policy belongs to the workspace, not to its Owner.** Transferring ownership changes who governs it; the policy and every authorization given under it stay as they are.

## Personal authorization

- **A person authorizes only their own connected assistant.** No one, the Owner included, can authorize someone else's.
- **It is specific:** one connection, one workspace, one capability. Authorizing Claude to read Definitions in one workspace says nothing about another workspace, another assistant or another capability.
- **Owners must authorize their own assistants too.** Governing the workspace doesn't authorize anyone's assistant, not even the Owner's own.
- **It needs the policy to permit the capability.** A person can't authorize what the workspace doesn't allow.

## Lifecycle and revocation

**Authority never silently returns.** Once any condition fails, the authorization it supported is over for good. When the condition holds again, authority comes back only by a new, explicit personal authorization.

| What happens | Effect on authorization | What restores it |
|---|---|---|
| The person **revokes** it | That one authorization ends. The assistant stays connected; other workspaces and capabilities are unaffected. | A new authorization |
| The Owner **disables** the capability | Every authorization for that capability in that workspace ends. | Re-enabling, then a new authorization by each person |
| The person **loses membership** (removed or leaves) | Their authorizations in that workspace end. | Rejoining, then a new authorization |
| The connection **ends** (disconnected, replaced, revoked by the assistant, misuse detected) | Its authorizations in every workspace end. | Connecting again, then a new authorization in each workspace |
| **Consent runs out** (90 days) | The connection is no longer active, so its authority ends at that moment. | Connecting again, then a new authorization |

*Why authority never returns by itself.* Each fact that once supported an authorization could have been meant to end it. Re-enabling a capability, being invited back or reconnecting an assistant are new decisions, made at a new time, possibly by someone else. Treating them as restoring old authority would let a past decision quietly outlive its context. Asking again is the only way to know the person still means it.

*Why revocation is narrow.* Revoking is about one assistant's access to one thing in one place. Ending more than that (disconnecting the assistant, or touching other workspaces) would punish the person for being careful.

*Why a workspace-level change is broad.* When a workspace stops permitting a capability or someone leaves, the workspace's own boundary has changed. Everything that relied on it ends together, so no part of the old arrangement lingers.

## Isolation

- An assistant's authority in one workspace is independent of every other workspace. Revoking, disabling or leaving in one place never affects another.
- One person's decisions never affect another person's assistant, apart from the Owner's policy, which applies to everyone in the workspace equally.
- A connection made with one Orbit deployment (for example, a preview) means nothing to another.

## History

What happened stays true. An authorization's beginning, its end and why it ended are part of the workspace's history. History is only ever added to: an ended authorization isn't reopened or edited, and it isn't removed while its person's account and the workspace exist. Deleting an account or a workspace takes its history with it.

## Not covered here

What each capability lets an assistant actually see, and how assistants reach it, belong to the capability itself (Read Definitions arrives with Orbit's Definition tools for assistants). So do Workflow and Knowledge access, editing, execution and assistant-generated proposals, none of which exist yet.
