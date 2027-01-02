# Executions

An **Execution** is one run of a Workflow, from start to outcome, and the record of what happened. A test Execution is a genuine Execution: the same boundary, the same Feature implementations and the same evidence as any later kind of run. It isn't a simulation, and publication isn't needed to start one.

## What runs

- **The Workflow as saved.** Its saved draft runs, never unsaved work in someone's Designer. The run records exactly which save it was ([workflows.md](workflows.md#which-save-a-run-ran)).
- **From its Input, with a Value it's given, along its connections.** The path starts at the Workflow's Input and follows each connection. Steps not on that path aren't part of the run. The run starts with a Value supplied when it starts (today, given by hand), for exactly the Definition version the Input expects ([workflow-input.md](workflow-input.md)). A Workflow with no Input, an Input that doesn't say what it starts with, or nothing connected after it has nothing to run: Orbit says so and records nothing. So does a Value for another version than the Input expects now, or one the boundary refuses.
- **Exact versions, frozen.** Each step runs its exact Feature version. Each Transform step runs exactly the Mapping version it has **applied**: a Mapping draft never runs, and a step with nothing applied doesn't run. The run's record freezes all of this as references:
  - the step order;
  - each Feature version;
  - the Definition version its Input expected, and how its Value was supplied (`manual`, or `test_case` when a Test run supplied it: [test-runs.md](test-runs.md));
  - each applied Mapping version, with the exact Definition versions it reads and builds.

  Runs recorded before the Input started from Example data, and froze the Definition version it said it was. They're read as they were recorded, for good.

## The execution boundary

Orbit's boundary does everything around a Feature, and the Feature does only its own work, on plain, already-checked, frozen data ([features.md](features.md)).

A supplied Value enters through the boundary's one way in, `acceptValue`, whatever supplies it: given by hand, or by a Test case ([test-runs.md](test-runs.md)). It's exactly what its version describes, or it's refused with a structured reason (`not_found`, `invalid_contract`, `invalid_value` with paths and kinds, `too_large`), and it never starts a run.

The reason never depends on the order of the Value's keys, which isn't information (jsonb doesn't keep it):
- **Which reason:** the first that applies, in the order above.
- **`invalid_value`:** issues come in one order. Each object's properties come in its Definition's order, then the properties it doesn't expect, sorted by name.
- **`too_large`:** how many values the Value has in all is judged first, over the whole Value, then the length of its text. A Value too large both ways is always refused with `limit: "properties"` (`exceededBound`).

Then, for each Feature step, in order:
1. What it's handed resolves in this workspace, exactly, as a whole contract.
2. It's validated against that exact Definition version, whoever made it.
3. For a step configured by a Mapping: the applied version must read exactly that Definition version ("alike isn't enough"), and the running Feature version must accept the Mapping.
4. The Feature runs on a private copy. What comes back is checked: a pass-through must hand on exactly what it received; a Mapping's output must satisfy exactly the Definition version it builds.

Nothing is converted, filled in or reinterpreted. An absent optional property stays absent, and an empty object stays empty.

## Outcomes

Each step ends exactly one way, and only as the boundary saw it:
- **Succeeded:** it ran, and what it handed on satisfies its contract.
- **Not attempted:** it never ran, so nothing it could do happened. Either it was refused before running (with why: not configured, not runnable in Orbit, not found, invalid input, contract mismatch, invalid Mapping, invalid contract), or it was **not reached** because the step before it handed nothing on.
- **Failed:** it ran, and threw or broke its contract. Its result went nowhere. Only an error's kind is kept, never its message, because a message can quote the data.

The run **succeeded** only when every step on its path did. Otherwise it **failed**, and it says where it stopped.

## Evidence, not values

The record keeps what ran and what happened:
- references, outcomes, kinds and locations;
- the exact Definition versions each step was actually handed, and actually handed on;
- which properties those had, by name.

It never keeps the information itself. The Value a run was given and every step's input and output aren't recorded, so **no run's values can be recovered from its record later**, by anyone. It does keep how the Value was supplied (`manual`): evidence of how the run started, not the information. Validation problems name paths and kinds, never data ([`Issue`](../../shared/features/definitions.ts)).

Evidence and expectation stay apart. A step's `output` is recorded only when it succeeded: it's what it actually handed on. What a step was meant to hand on (the version its Input expects, the version its applied Mapping builds) is part of the frozen composition, and is shown as "nothing handed on" when it didn't.

**What a Console shows** goes to the person who ran it, in the answer to running it, and isn't kept (Console v1's specified effect). In the browser it's held only in the memory of the tab it was run from, for the account that ran it: coming back to the run in that tab shows it again. It's forgotten when the tab reloads or closes, on sign-out, when the session ends, and when another account signs in. Anywhere else (another tab, another device, anyone else), the run's page says that it was shown, never what. Every `/api/workspaces/**` answer, this one included, is `private, no-store`.

**Input and Output** go the same way. The answer to running carries the accepted Value the run started with, and its output:
- The output is what the last step handed on, and only when every step succeeded. The boundary knows it, so no Console is needed.
- A run that stopped has no output. An earlier step's Value is never presented as the Workflow's.

The run's page shows both in collapsible sections, beside the exact versions from the record, only for the account that ran it, in that tab, with the same protections: a late answer after the account or workspace changed is never kept or shown. After the tab reloads, in another tab, or for anyone else, the page says truthfully why a Value isn't there.

A pending run may present its answer only while the context it started in lasts. Changing account or workspace, signing out, or leaving the page ends that, for good: coming back to the same account and workspace doesn't revive it. A late answer is then never kept, shown or followed, and a late 401 never signs out a context it isn't from. Neither is ever recorded.

## Recording

A run is recorded in the same transaction that read what it ran, in one snapshot (repeatable read). The runner's membership is checked once, by the transaction's first statement, and locked (`FOR SHARE`) until commit: leaving or being removed waits for the run to be recorded, and a change committed after the snapshot makes the run fail, with nothing recorded. Every later read sees the same snapshot: none of them is a fresh check. Console v1 and Transform v1 are pure and run in Orbit's own process, so a run is either recorded whole or never happened anywhere. Records are never changed or deleted. Migration 020 holds this whatever code writes: [`server/db/migrations/020_executions.sql`](../../server/db/migrations/020_executions.sql).

A "running" state, waiting, retrying, resuming and recovery from interruption arrive with the first run that can outlive its request or reach outside Orbit.

**Run again** opens a new run of the Workflow as it's saved now, already chosen, with nothing given yet. The earlier run's Value isn't kept, and nothing given is ever reused. It never replays an earlier run, which stays as it ran.

When the app gets no clear answer to running (no response, or a server error), it doesn't say nothing ran: the run may have been recorded. It sends the person to Executions before they try again.

**A Workflow's runs.** A Workflow has its own Executions place (`/w/:id/workflows/:workflowId/executions`): its own runs, newest first, each with the save that ran, or that it's from before Save history. Its Overview shows only its latest run, with the way there. The workspace's Executions can still be narrowed to one Workflow's runs (`?workflow=<id>`), with the way back to every run. One list everywhere (`app/executions/ExecutionsList.vue`), filtered by the server: never counted or kept apart. Its toolbar, as the Test suite's: how many runs the list holds to the left, once it has answered ("Latest 50 Executions" when it holds as many as a list shows: never a total), and Run to the right, the manual start with this Workflow chosen. Run is there before it has run, and while its runs load or if they couldn't be loaded.

## Who may

Any member of the workspace may run any of its Workflows with a Value they give, and read every run. Members can already read every Workflow, and a run changes nothing outside its own record. That's right for today's Features (Console v1 and Transform v1), not a general rule: a Feature with effects outside Orbit will need its own decision about who may run it.

## Where it lives

- **Boundary, evaluator and Feature implementations** (server-only): [`server/execution/`](../../server/execution/).
  - `run.ts`: the boundary, and running a path.
  - `evaluate.ts`: the approved experiment's evaluator (d166c65).
  - `operations.ts`: Transform v1's operation behaviour.
  - `features.ts`: Console v1 and Transform v1, with the completeness check.
- **Reading, freezing and recording:** [`server/utils/executions.ts`](../../server/utils/executions.ts), and the `/api/workspaces/:id/executions` routes.
- **The Executions area:** `app/pages/w/[id]/executions/` and [`app/executions/`](../../app/executions/).

## Not yet

Scheduling, webhooks, Providers, operational invocation, Workflow publication, branching, waiting, retry and resume. Keeping values from a run (with consent, retention and access rules) is an open decision. So is pruning old runs. The list shows the newest 50, without paging.
