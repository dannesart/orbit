# Mappings

How information of one exact Definition version becomes information of another, as a Transform step configures it: what a Mapping is, who owns it, how it changes over time, and what makes one applicable. These are the domain's rules; the last sections say how Orbit applies them today.

## Concepts

**Mapping.** How a configured Feature (Orbit.Transform) builds one exact Definition version from another: a list of output properties, each with a name and a **source**. A source is a small, closed expression: data, never code. Nothing is parsed from text, and nothing is evaluated as JavaScript.

**Contracts.** A Mapping reads exactly one Definition version and builds exactly one. Identity and version, never a name, and never "the latest". Structural similarity is not compatibility: two Definitions with the same properties are still different contracts.

**Sources.**
- a **fixed value**: text, a number, or yes/no;
- an **input property**, by its exact name;
- a **nested value**, inside a local object or a referenced Definition, by its exact path of names;
- an **operation call**: one of the operations the Transform version owns, with arguments of the right types;
- a **built object**: an output local object or referenced Definition, made property by property, always or only while a chosen source object is present;
- a **copy**: a whole value of exactly the output property's Definition identity and version.

Names are matched exactly, case included, and never split or corrected: a property literally named `a.b` is one name. A built object or a copy is a property's whole source, never part of another.

**Operations.** Each Transform version owns exactly the operations its specification lists ([features.md](features.md)). Transform v1 owns five: `trim`, `join`, `firstCharacter`, `uppercase` and `lowercase`. Any other operation is refused, whichever version owns it. There is no arbitrary code.

The specification is the one authority on what each operation is. The operations' signatures (their types) belong to the version's implementation, which fulfils that specification. The Mapping checker and, later, the evaluator use the same signatures.

## Values, absence and completeness

- **Absent, empty text, an empty object, false and zero are all different.** Only a missing property is absence. Nothing ever fills one in.
- **Absence follows the contract, never example data.** A value may be absent when any property on its path is optional.
- A source that may be absent can feed an **optional** output property, which is then left out. It can never feed a **required** one.
- **Presence guarantees.** Inside an object built only while source object P is present, P and everything on its path are known to be present. Other optional properties still may be absent.
- **Completeness at every level.** Every object a Mapping builds is checked against its own contract:
  - every required property is made, by something that can't be absent there;
  - each property is of the right type;
  - nothing the object doesn't have is made.
- **Whole values are copied only between exactly the same Definition identity and version.** Another version, another Definition or a matching structure is never enough: build the value instead. A local object has no identity of its own, so it is never copied whole.

## Ownership, drafts and versions

- **A Mapping belongs to the Transform step that applies it.** Each step has one configuration: its draft, its Mappings, and the version it has applied.
- **The exact contract pair identifies a Mapping within its step.** A step has one Mapping per pair of exact contracts: the Definition version it reads and the one it builds.
  - Its versions are always read against exactly those contracts.
  - Changing what a step reads or builds is therefore another Mapping, starting at version 1. An existing Mapping's expressions are never reinterpreted against other contracts.
  - Going back to a pair applied before returns to that Mapping.
- **A draft is work in progress.** It may be saved unfinished: contracts not chosen yet, properties incomplete or wrong. It may also hold properties set aside, kept exactly and never assessed or applied.
- Drafts are saved by revision. A save says which revision it started from. If someone else saved meanwhile it is refused, and nothing is merged or written over.
- **Only an applicable draft is applied, and the server decides.** On every Apply, the server checks:
  - the draft's exact contracts, resolved in the step's workspace, with every reference they reach;
  - every property, checked with the step's own Transform version's operations.

  Nothing a client says about readiness is trusted.
- **Applied versions are immutable.** Apply makes a new version only when the properties differ from the Mapping's latest, ignoring the order of properties. Applying something unchanged makes nothing. Changing the draft never changes an applied version.
- **Nothing upgrades by itself.** A version records the exact Transform version it was applied for. Neither Definition nor Feature versions are ever upgraded silently.

## Assessment

One assessment says whether a draft may be applied, and why not. Each state comes from the problems' categories, never from their words:

| State | Meaning |
|---|---|
| `unresolved` | A contract, or a Definition it reaches, can't be established in the workspace. |
| `invalid` | A source is wrong: an unknown property or operation, a wrong type, a misplaced object or copy, a copy between different identities. |
| `incomplete` | Sound so far, but something isn't chosen or made yet: a contract, a required property, a condition's source object. |
| `unchanged` | Sound and complete, and exactly what the step has applied. |
| `applicable` | Sound, complete and different. Apply makes a version, or points the step at an existing one. |

## Permissions

- Every member of the workspace may read a step's Mapping.
- Changing it (saving the draft, applying) follows the step's Workflow: its maker while they belong to the workspace, the Owner and Stewards.
- A step's configuration, Mappings and versions exist only in that workspace. They can only name that workspace's own Definition versions.

## How Orbit applies this today

- **The model**: [`shared/features/mappings.ts`](../../shared/features/mappings.ts) holds the expression model and its checks against exact contracts.
  - It was ported from the approved experiment's nested checker (d166c65). That is exactly what Transform v1 specifies.
  - The experiment's flat checker, for its earlier provisional versions, and its evaluation were not ported.
- **Transform v1's operation signatures** are part of its implementation, in [`shared/features/featureImplementations.ts`](../../shared/features/featureImplementations.ts), under its exact identity.
  - The published specification is the only authority on what each operation is, and it is pinned. A test holds the signatures to it: the same operations, in order, with matching arity and results.
- **Drafts and assessment**: [`shared/features/mappingDrafts.ts`](../../shared/features/mappingDrafts.ts). It is shared, so the server and, later, Mapping Studio assess identically.
- **Storage**: migration 019.
  - `orbit.transform_configurations`: one per step. It holds the draft by revision and what the step has applied.
  - `orbit.mappings`: one per step and contract pair.
  - `orbit.mapping_versions`: immutable versions, each in sequence, each changing something.
  - Every contract is a foreign key to an exact Definition version of the same workspace.
  - Orbit's application role may read, create, save drafts and move what's applied. It may never delete or rewrite a version.
- **Authority**: [`server/utils/mappings.ts`](../../server/utils/mappings.ts).
  - Each write runs in one transaction that locks the actor's standing, the step's Workflow draft and the step's configuration.
  - The permission is checked again inside every statement that writes.

## Not covered yet

- **Mapping Studio**, the editing experience. Until it exists, Transform's configuration availability stays `not-built`.
- **Running a Mapping** (Mission 9): evaluation, the execution boundary and run evidence. These are server-only.
  - The approved experiment's evaluator (d166c65, `shared/features/mappings.ts`, `evaluate` and `evaluatePresent`) is preserved there for reuse.
  - It takes exactly the operation signatures above, plus each operation's behaviour.
- Executable Workflow publication, with its steps' applied Mapping versions (Mission 9).
- Assistant access to Mappings.
