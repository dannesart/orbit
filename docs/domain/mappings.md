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
- **Applying is a save of the Workflow.** What the Workflow does changes, so its [Save history](workflows.md#save-history) keeps the exact version, in the same transaction: both, or neither. Saving a Mapping's draft isn't one.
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
- **Drafts and assessment**: [`shared/features/mappingDrafts.ts`](../../shared/features/mappingDrafts.ts). It is shared, so the server and Mapping Studio assess identically.
- **Storage**: migration 019.
  - `orbit.transform_configurations`: one per step. It holds the draft by revision and what the step has applied.
  - `orbit.mappings`: one per step and contract pair.
  - `orbit.mapping_versions`: immutable versions, each in sequence, each changing something.
  - Every contract is a foreign key to an exact Definition version of the same workspace.
  - Orbit's application role may read, create, save drafts and move what's applied. It may never delete or rewrite a version.
- **Authority**: [`server/utils/mappings.ts`](../../server/utils/mappings.ts).
  - Each write runs in one transaction that locks the actor's standing, the step's Workflow draft and the step's configuration.
  - The permission is checked again inside every statement that writes.

- **A Workflow at a glance**: `GET /api/workspaces/:id/workflows/:workflowId/mappings` gives each Transform step's standing for the Designer's canvas. It is derived on every read from exactly what the step's own Mapping endpoint reads, and assessed the same way. Nothing is kept apart from it.

## Mapping Studio

Mapping Studio is where a Transform step's Mapping is made: [`app/mappings/`](../../app/mappings/). It opens from the step's inspector as part of the Workflow: its header names the Workflow and the step, and leads back to the canvas. It has the page's own address (`?mapping=<step>`), so Back closes it too. It works with the Workflow as saved: a new step is saved first.

- **Where it starts.** While nothing says what it builds, it asks one question, "What are you building?", answered by choosing an exact Definition version. What arrives at the step is said there as context. Once that's chosen, or for any Mapping that already builds something, it opens straight to the editor.
- **Create a Definition.** When nothing in the workspace is what it should build, the owner and stewards can create one there, without leaving the Workflow: the same creation as the New Definition page (`DefinitionCreator`), with the same checks, permissions and publication. It starts from scratch, or from a copy of an exact version of another Definition (what arrives at the step is suggested): a genuinely new Definition with its own identity, references to exactly the versions they named, and nothing linking it to where it started. Creating it is an action of its own, not part of the Mapping's draft: it publishes version 1 to the workspace at once, and it stays whatever then happens to the Mapping (a failed save, a conflict, Discard or Undo); Definitions can't be deleted yet, and that's said beside Create. Once created, the catalogue is loaded again and the step builds exactly that version. Members are told who can create a missing Definition.
- **What it shows.** What it builds is the main surface: the output and its properties, each opening in place to how it's made. Beside it, supporting it, is what it reads, following what's being edited: the values that fit the property or part being chosen come first, then all of the input, searchable, with what the selected property uses highlighted. When nothing fits, it says so in terms of what the step's Feature version does. On narrow screens, the values that fit are listed in the editor, and all of the input opens over the output when asked for.
- **Guidance, not a sequence.** The first property still to do is opened to start with, and "Next to do" is offered, but any property can be opened at any time, and nothing moves on after a value is chosen.
- **Modifiers.** The version's one-value operations (remove surrounding spaces, first character, uppercase, lowercase) are called modifiers in the editor, so they're never confused with a Workflow's steps; in the domain they're unchanged. Each is offered with an icon, a few words and a small example written in advance (`operations.ts`): an illustration, never a value worked out.
- **Applied and draft, always apart.** The header says what the step has applied ("In use: Mapping v2") and, separately, how the draft stands. An unfinished or wrong draft never makes the applied Mapping look any less applied.
- **One assessment.** Every state it shows comes from the shared assessment of what's on screen, with the step's own Transform version and the workspace's Definitions. The server assesses again whenever it saves or applies, and decides.
- **Editing.** A source is shown as readable pieces (`pieces.ts`): a value of the input, fixed text, values combined in order, modifiers from the version's own operations, objects built (always, or while a source object is present), copied whole (exactly the same Definition version only) or left out. The pieces turn back into exactly the same source, so nothing is simplified or lost. A source the pieces can't show is kept exactly as it is, said in words, and can only be cleared and rebuilt. While a value is being chosen, it can be chosen from what it reads, beside the output.
- **Contracts never change silently.** A change that would set properties aside says which first. A property set aside is kept exactly, listed with why, never assessed or applied, and comes back when the contracts fit it again (`switching.ts`). A brand-new Mapping starts by reading what arrives at the step; a saved one is never changed by what arrives.
- **Saving and applying.** Save draft keeps unfinished work. Apply saves first, then applies exactly that saved revision; if saving works and applying doesn't, the saved draft stays saved and the Studio says so. A save from an earlier revision than the latest is refused: nothing is merged, and the latest can be loaded instead.
- **Undo** is local to the open Studio: every change, with a burst of typing in one box as one step. Nothing about it is kept or sent.
- **Leaving** with unsaved changes asks first: closing the Studio, Back, leaving the page, reloading and signing out.
- **Earlier versions** can be brought into the draft. Applying earlier content after a different version makes a new version, so the history of the decision stays true.

Transform v1's configuration is available because this whole journey works. Nothing in Mapping Studio previews values: a preview needs the shared evaluator (Mission 9).

## Not covered yet

- **Previews of values** in Mapping Studio. A Mapping now runs in an Execution ([executions.md](executions.md)): the step's applied version, on the server, through the execution boundary, with the approved experiment's evaluator (d166c65) and Transform v1's operation behaviour (`server/execution/`). A preview would use the same evaluator; it isn't built.
- Executable Workflow publication, with its steps' applied Mapping versions (Mission 9).
- Assistant access to Mappings.
