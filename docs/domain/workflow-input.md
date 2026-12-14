# Workflow Input

Where a Workflow's journey begins. A Workflow says **what information it expects**, independently of **where that information comes from**. These are the domain's rules; the last sections say how Orbit applies them today and how the transition from Example data runs.

## Concepts

**Input.** The Workflow's entry point: a step on its canvas that names exactly one Definition version, by identity and version, never a name and never "the latest". It's what the Workflow expects to start with. Until one is chosen, the Input is unconfigured and the Workflow can't run. A Workflow has one Input, and nothing hands on to it.

**Value.** The information a run actually starts with. It's never part of the Workflow: it's supplied when a run starts, as plain JSON for exactly the version the Input expects. A Value isn't a Record: supplying one creates nothing anywhere.

**Source.** How a Value was supplied. Today only by hand (`manual`). Test cases, external providers and webhooks are later sources, and they reach the same execution boundary. The Input never owns a source or its configuration: what a Workflow expects and how a run is started are separate concepts.

**Sample.** An Input may hold a sample: illustrative information for its exact version, authored the way Example data was. It's a deliberate, transitional bridge to Test cases (Mission 9.3), not a domain concept of its own.
- It never supplies a Value by itself. Someone running the Workflow can choose to start from it, explicitly.
- It's part of the Workflow's draft, so everyone in the workspace can see it. It's for illustration, never real or personal information.
- A sample says nothing about what a run should produce. Expected outcomes belong to Test cases, and must be established explicitly there.

## Starting a run

1. The person chooses a Workflow. Orbit reads its saved Input and lays out a form from the exact version it expects (the same Definition-driven form Example data used), empty.
2. They give the information by hand, or explicitly start from the sample. Orbit's own validation judges it as it's typed, and what's still needed is said quietly, never as a mistake.
3. **Run** sends the Value itself, with the exact version it's for: `{ workflowId, input: { definition: { id, version }, value } }`. Never form state.
4. The server decides, in the run's one snapshot ([executions.md](executions.md)):
   - **Stale contract.** A Value supplied for another version than the Input expects now (the Workflow changed since the form was made) is refused (409, with what it expects). It's never judged against another version. The page reads the Workflow again and starts afresh.
   - **Refused Value.** The execution boundary's one way in for a supplied Value (`acceptValue`) accepts exactly what the version describes, or refuses with a structured reason:
     - `not_found`: the version isn't this workspace's, or doesn't exist. The two are never told apart.
     - `invalid_contract`: the version can't be used as a whole here.
     - `invalid_value`: it isn't what the version describes. Its issues are paths and kinds, never the Value.
     - `too_large`: larger than Orbit takes in one Value.
   - **Accepted.** The run starts with exactly that Value, and is recorded.

Nothing is converted, filled in or trimmed on the way in. A refused Value never starts a run, and a Value given by hand that's refused creates no Execution. Whether a refusal is recorded is the caller's decision, not the boundary's: a future Test case may supply an invalid Value deliberately and verify that it's refused, and why, through the same boundary.

**Nothing given is kept.** The run's record says how it started (`source: manual`) and which exact version it expected and handed on. It never keeps the Value. Right after running, the person who ran it sees what it started with and what it finally handed on (the run's Input and Output: [executions.md](executions.md)), in that tab, until it reloads or closes or they sign out. Nothing typed is cached or reused: every new run starts empty.

**Run again** opens a new run of the same Workflow as it's saved now, already chosen, with nothing given yet. It never replays an earlier run, and never reuses what that run was given.

## Who may

Anyone in the workspace may run any of its Workflows, so anyone may supply a Value. A run changes nothing outside its own record, which is right for today's Features ([executions.md](executions.md)). Choosing what an Input expects, and its sample, follows the Workflow's draft: its maker while they belong to the workspace, the Owner and Stewards.

## How Orbit applies this today

- **The model:** [`shared/features/workflowGraph.ts`](../../shared/features/workflowGraph.ts).
  - The `input` step kind, with an optional exact Definition version and an optional sample.
  - `configureInput`, and `workflowEntry`: what a Workflow starts with, read from its Input.
  - Samples are authored and bounded exactly as Example data was ([`exampleData.ts`](../../shared/features/exampleData.ts)).
- **The boundary:** [`server/execution/run.ts`](../../server/execution/run.ts).
  - `acceptValue` and its `Rejection` reasons.
  - The Input step hands on the accepted Value, only for exactly the version it expects.
- **Running:** [`server/utils/executions.ts`](../../server/utils/executions.ts) and `POST /api/workspaces/:id/executions`.
- **The Designer:** the Input in the step catalogue ("Where the journey begins").
  - Its inspector asks **What are we starting with?** until a version is chosen.
  - Its sample opens in a panel that says what a sample is and who can see it.
  - A new Workflow starts with an unconfigured Input already on its canvas. Opening one that doesn't say what it starts with selects its Input.
- **The run page:** `app/pages/w/[id]/executions/new.vue` (`?workflow=` chooses one).
- **Mapping Studio** reads what arrives at a step from the Input's version, exactly as it read Example data's. A Mapping is never changed by this.

## The transition from Example data

Example data held one fixed set of information inside the draft, and ran with it. It's superseded by the Input. Everything it held is preserved:
- the same step identity, position and connections, so every Transform step's configuration and applied Mapping is untouched;
- its exact Definition version;
- its authored values, as the Input's sample.

The transition is staged, so no deployed code ever meets a kind of step it doesn't know:

1. **This release** reads both, and writes only Inputs.
   - It still accepts Example data in a save, so an older client is never refused for it. The server keeps what it accepts as the Input it is (`withInput`, before anything is compared or stored). So Example data is never written again, including into a draft migration 022 didn't need to change. Revision checks, step identities, connections, places, authored values and Mappings are untouched.
   - The Designer opens Example data as the Input it has become, without calling that an unsaved change.
   - A Workflow still saved with Example data runs as its Input: with a Value given by hand, never with its old values.
2. **Migration 022** ([`server/db/migrations/022_workflow_input.sql`](../../server/db/migrations/022_workflow_input.sql)), applied only once this release is deployed, turns every remaining Example data step into its Input, exactly as `inputFromExample` does. Each changed draft moves to its next revision, so a save made from before is refused as stale and never written over it. Nothing else changes.
3. **A later release** stops accepting Example data in drafts.

**Rolling back isn't safe once this release has written anything.** The release before it doesn't know the Input: it refuses to save a graph holding one, and finds nothing to run. This release writes Inputs from the start: every new Workflow, and every save. So deploying the previous release becomes unsafe even before migration 022 is applied. Roll forward with a fix instead. Should a rollback ever be unavoidable, Input is turned back into Example data without loss (the Definition, and the sample as the values), but that conversion isn't built.

**Recorded runs are never touched.** Runs that started from Example data stay exactly as recorded, and are read as such for good: "Started with Person · v1, from its Example data."

## Not yet

Test suites and Test cases (with explicit expected outcomes), external providers, webhooks and other initiation mechanisms, operational publication, grouping executions, and running directly from the Designer.
