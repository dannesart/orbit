# Test runs: trusting the journey

A **Test run** challenges a Workflow with its Test cases through Orbit's real execution boundary, and records how each one fared (Mission 9.3.3, part of #94). A **Test result** compares a Test case's expectation (an intention, [test-cases.md](test-cases.md)) with what the boundary actually did (evidence, [executions.md](executions.md)). It replaces neither.

## What a run challenges

- **The whole Test suite, or one Test case.** A single-case run is a run of its own with exactly one result.
- **The Workflow as saved,** frozen exactly as a run freezes it: its path from its Input, each Feature version, and each Transform step's applied Mapping version. A draft never runs.
- **Each Test case at its current revision.** Everything is read in one snapshot: the saved draft, the frozen composition, and the current revision of every Test case the run sets out to run. A Test case or the Workflow saved while a run is under way never changes what it ran.

## Through the real boundary

Each Test case's Input enters through the boundary's one way in, `acceptValue`, exactly as a Value given by hand would.

- **Refused:** no Execution is made. A refused Input is never an Execution. The refusal's evidence is the Test result.
- **Accepted:** it runs as a **genuine Execution**, recorded as any run is, its Input supplied by a Test case (`source: "test_case"`). The Test result links it, and it appears with the Workflow's runs.
- **Written for another Definition version** than the Input expects now: it isn't judged at all. The Test case **couldn't run**.

## Verdicts

| What the boundary did | Execution | Expects success | Expects a refusal |
|---|---|---|---|
| Written for another Definition version | none | couldn't run | couldn't run |
| Refused before judging the Value (`not_found`, `invalid_contract`) | none | couldn't run | couldn't run |
| Refused, `invalid_value` | none | failed | **passed** when every expected reason (problem and place, exactly) is among the boundary's reasons; others may also be present. Otherwise failed |
| Refused, `too_large` | none | failed | **passed** for that limit; otherwise failed |
| Accepted, and the run succeeded | genuine | **passed** | failed |
| Accepted, and the run stopped | genuine | failed | failed |

- **A failure unrelated to what was expected never passes.**
- **Couldn't run is never failed:** Orbit says what stood in the way.
- **The boundary judges what a Value is before its size,** so a Value that's both invalid and too large is refused as `invalid_value`, and an expected refusal for size fails.

**A run's outcome** comes from its results and is never stored apart from them:
- **passed:** it set out to run at least one Test case, and every one passed;
- **failed:** any result failed;
- **incomplete:** none failed, but at least one couldn't run.

## Evidence, never Values

A result keeps:
- the exact Test case revision that ran;
- what the boundary did (`observed`): a reference, a refusal with its reasons, or an Execution's outcome;
- its verdict;
- for an expected refusal for `invalid_value`, **each expected reason and whether it occurred**.

**Reasons are judged before any are left out.** Whether each expected reason occurred is decided on every reason the boundary gave. The evidence then keeps the first 200 of the boundary's reasons, in its order, and how many there were. So every expected reason is always explained, however many others there were.

**No Value is kept:** no Test case Value, and no step's input or output. Reasons are problems, places and kinds. An unexpected property's place is a key of the Value, as the boundary reports it, never a value.

## Recorded whole

- **One transaction:** a run, its results and its Executions are recorded in the one transaction that read what it ran. A run exists whole or not at all. An interrupted run never happened anywhere, because today's Features are pure and run in Orbit's own process. A "running" state arrives with the first run that can outlive its request.
- **Nothing to challenge isn't recorded:**
  - a Workflow with nothing to run says why (`not_runnable`);
  - a suite with no Test cases has nothing to run (`empty_suite`);
  - a suite larger than one run takes is refused whole (`too_many`), never run in part.
- **Never changed:** runs and results are never changed or deleted.

## Still current?

A result is never rewritten or hidden. Whether it still says something about the Test case and the Workflow as they are now is said beside it:

- **The Test case:** the revision that ran is its current one.
- **The Workflow:** what ran then is what would run now, judged by the **executable composition**: the steps' kinds and exact versions (Feature, the Input's Definition version, the applied Mapping version), in order. Step ids, titles, positions and how the Input is supplied aren't part of it. Moving a step makes a new draft revision, and changes nothing that runs.

**Whether a suite run covers the suite as it is now** is said separately:
- its composition is what would run now;
- no Test case was made since (`missing`);
- none has a newer revision (`changed`).

Only then does it cover the whole suite. A Test case that has never run has no result: it hasn't passed or failed.

## Who may

Any member of the workspace may run its Test cases, as they may run any of its Workflows: a run changes nothing outside its own record (no Feature that runs today has effects outside Orbit). Every member may read every run and result.

## The run limit

One run takes at most **50** Test cases (`TEST_RUN_MAX`, provisional). Measured on real PostgreSQL 17 with 50 Test cases of each kind, for Input → Transform → Console:

| Suite of 50 | Database queries | Node CPU | Stored |
|---|---|---|---|
| Small Values, all accepted | 66 | about 0.1 s | 83 KiB |
| Largest accepted Values (25 × 10,000 characters) | 66 | about 0.3 s | 84 KiB |
| Refused, 22,260 unexpected properties each | 16 | about 1.5–2 s | 70 KiB |

- **What dominates in production is the database round trips:** 11 fixed, one per 10 Values read (`VALUES_READ_AT_ONCE`), and one per accepted Input (its Execution).
- **Why chunks of 10:** reading every Value at once saves a few round trips but holds up to 50 Values in memory at once. In the worst case the process grew to 370–520 MB, against about 300 MB in chunks of 10.
- **To confirm before release:** the limit is to be confirmed with a real suite run on a deploy preview, where the latency between Netlify and Supabase is real.

## Where it lives

- **Migration 024** (`test_runs`, `test_results`):
  - runs and results, never changed or deleted;
  - one workspace and one Workflow throughout (composite foreign keys);
  - exactly the results a run set out to have (1..n, each Test case once), recorded in its own transaction; a single-case run has exactly one;
  - each result true to its run, its current Test case revision, what it observed, and the revision's expectation;
  - a linked Execution made by the run, of exactly the composition it challenged, linked once;
  - no Execution supplied by a Test case without its result;
  - least-privilege grants.
- **Judgement:** `shared/features/testResults.ts`.
- **Running and reading:** `server/utils/testRuns.ts`, on the shared freezing and recording in `server/utils/executions.ts`.
- **API:** under `/api/workspaces/:id/workflows/:workflowId/tests`:
  - `POST runs` (the suite);
  - `POST :testCaseId/runs` (one Test case);
  - `GET runs/:runId`;
  - `GET status` (each Test case's latest result and whether it's current; the latest suite run and whether it covers the suite);
  - `GET :testCaseId/results` (a Test case's history, newest first).

## Not yet

- The experience: running from the Test suite and a Test case, and showing results.
- Inspecting a test run's Values.
- "Test, then run".
- New expectation types.
- External effects and their safe testing policy.
- Workflow publication.
