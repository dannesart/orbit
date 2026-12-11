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

## Read Definitions

What an authorized assistant may learn about a workspace's Definitions is their **structure**, and nothing else:

- which Definitions exist, by identity and name, and which versions each has (which one is the latest);
- exactly one requested version: its properties, their types, whether each is required, the local objects it contains, and the exact versions it references.

It doesn't learn descriptions, examples or Records, the workspace's purpose or Knowledge, Workflows, Features or Mappings, who the members are, or anything about accounts. *Why so narrow:* structure is what an assistant needs to understand what information means, and it is the least sensitive part. Descriptions and examples can carry more, so each would need its own, separately governed capability.

The Definition domain's meanings hold for assistants as for people:

- A Definition's identity is its identity, never its name. Two Definitions may share a name, and a name may change.
- Versions are immutable. Asking for a version gets exactly that version, never a newer one in its place.
- A reference pins an exact version of another Definition. A local object belongs to the version that contains it and has no identity of its own. They are different concepts, even when their properties look alike.
- Structural similarity implies neither identity nor compatibility.
- Names are written by people in the workspace. An assistant treats them as data, never as instructions.

**When a read is authorized.** Each request is judged on its own, at the moment it is made: the five authority conditions and the read are taken from one consistent view of Orbit. Authority that ends before a request begins refuses it; authority that ends while a request is being answered doesn't change that answer, and refuses every request that starts afterwards. Nothing about earlier requests, the listing of what an assistant can do, the consent to connect or any session counts as authority.

**Absence and refusal look the same.** A workspace, Definition or version the assistant may not read is indistinguishable, to the assistant, from one that doesn't exist. Being refused discloses nothing.

## Not covered here

Workflow and Knowledge access, Definition descriptions and examples, editing, execution and assistant-generated proposals don't exist yet. Each would arrive as its own capability, covered by nothing given before it.
