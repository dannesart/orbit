# Test runs: trusting the journey

A **Test run** challenges a Workflow with its Test cases through Orbit's real execution boundary, and records how each one fared (Mission 9.3.3, part of #94). A **Test result** compares a Test case's expectation (an intention, [test-cases.md](test-cases.md)) with what the boundary actually did (evidence, [executions.md](executions.md)). It replaces neither.

## What a run challenges

- **The whole Test suite, or one Test case.** A single-case run is a run of its own with exactly one result.
- **The Workflow as saved,** frozen exactly as a run freezes it: its path from its Input, each Feature version, and each Transform step's applied Mapping version. A draft never runs. The run records exactly which save that was, as the Executions it makes do ([workflows.md](workflows.md#which-save-a-run-ran)).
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
- for an expected refusal for `invalid_value`, **whether each expected reason occurred**: one flag per reason, in the expectation's order (`expected_met`). The reasons themselves stay in the Test case's immutable revision.

**Reasons are judged before any are left out.** Whether each expected reason occurred is decided on every reason the boundary gave, and recorded for every expected reason. Reasons are compared where they are: the problem, then the place name by name, from the deepest name. Deciding copies no reason or place, however many reasons share a long parent place.

**Kept reasons are bounded twice.** The evidence keeps only the first of the boundary's reasons, in its order, with how many there were:
- **by number:** at most 200;
- **by bytes:** at most 8 KiB as compact JSON. A place can be long, because an unexpected property's name is a key of the Value, whatever its length.

A reason that doesn't fit ends the list; it's never skipped over, so what's kept is always the first ones, possibly none. Every expected reason is still explained by its flag.

**Database parity:** the database checks every flag it can against what's kept. A flag that a kept reason contradicts is refused. So is "occurred" for a reason that isn't among the kept ones when every reason was kept. A test holds `judge()` and the database's checks to the same verdicts and flags across expectations and observations.

**No Value is kept:** no Test case Value, and no step's input or output. Reasons are problems, places and kinds. An unexpected property's place is a key of the Value, as the boundary reports it, never a value.

## Recorded whole

- **One transaction:** a run, its results and its Executions are recorded in the one transaction that read what it ran. A run exists whole or not at all. An interrupted run never happened anywhere, because today's Features are pure and run in Orbit's own process. A "running" state arrives with the first run that can outlive its request.
- **Nothing to challenge isn't recorded:**
  - a Workflow with nothing to run says why (`not_runnable`);
  - a suite with no Test cases has nothing to run (`empty_suite`);
  - a suite larger than one run takes is refused whole (`too_many`), never run in part.
- **Never changed:** runs and results are never changed or deleted.
- **The same transaction means the transaction itself.** Results are added only by the transaction that recorded their run, and a result links only an Execution that transaction recorded. Each is proved by the rows' `xmin` (the inserting transaction's id), never by equal timestamps. Orbit records runs, results and their Executions at the transaction's top level.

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

| Suite of 50 | Database queries | Node CPU | Stored | Answer |
|---|---|---|---|---|
| Small Values, all accepted | 66 | about 0.1 s | 83 KiB | 18 KiB |
| Largest accepted Values (25 × 10,000 characters) | 66 | about 0.3 s | 84 KiB | 18 KiB |
| Refused, 22,260 unexpected properties each | 16 | about 2–3 s | 63 KiB | 421 KiB |
| Refused, 50 unexpected 5,000-character names each, all of them expected (about 250 KB expectations) | 16 | about 0.3 s | 35 KiB | 597 KiB |

**Answers and memory are bounded per result, so in aggregate:**
- **Runs and histories:** a view shows a result's kept evidence (at most 8 KiB) and its expectation, whose expected reasons are cut in the database at 8 KiB (`EXPECTED_SHOWN_BYTES`), with how many there are and every flag. A run's answer is at most about 50 × 16 KiB. One Test case's history of 50 results, measured: 606 KiB, read in 8 queries.
- **Status:** it carries no evidence or expectations: 14 KiB for 50 Test cases.
- **Memory:** a run holds the expectations and Values of ten Test cases at a time, and one Test case's full set of the boundary's reasons at a time. Heap growth was at most 74 MB in the worst case measured. Judging at Orbit's bounds (a 256 KiB Value with 12,801 reasons under one 120,000-character parent place, and a 469 KiB expectation) took 3 ms with no measurable heap growth.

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
  - `GET status` (each Test case's latest result and whether it's current; the latest suite run, how its results came out, and whether it covers the suite);
  - `GET :testCaseId/results` (a Test case's history, newest first).

## How it's shown

The experience (`app/testRuns/`) says what the server recorded. It never decides a verdict.

- **At a glance:** a verdict is always a word and a mark: Passed, Failed, Couldn't run, or Not run yet. Each result also has one line of why, such as "1 expected reason didn't occur" or "Expected success, but it was refused".
- **Earlier is said as earlier:** a result from before its Test case changed, or before the Workflow ran differently, keeps its verdict, outlined and dashed, and says why it's from before.
- **The whole suite, beside its count:** a compact status from its last run (`SuiteStatus`), linking to that run: "All tests passed", "1 of 2 failed", "1 of 2 couldn't run", or "Not run yet". When the last run doesn't cover the suite as it is now, no outcome is claimed: it says "Changed since last run", with what changed for those who ask (its title, and screen readers), and each Test case says it too. The same status shows on the overview, beside its count.
- **Expected and what happened, apart:**
  - **Expected:** the revision's expectation, with whether each expected reason occurred.
  - **What happened:** the boundary's answer, as kept, and its Execution when there was one.

  They're shown side by side where there's room and stacked otherwise, never blended. A result that didn't pass shows them from the start; otherwise they're one click away.
- **History, step by step:**
  - **Test suite:** each Test case's latest verdict, and the whole suite's status beside its count.
  - **Each run:** its own page, a permanent record.
  - **Each Test case:** its latest result, then earlier results when asked.
- **Running:**
  - **The whole suite:** run from the Test suite's own toolbar (a neutral button beside New Test case).
  - **One Test case:** run from its page ("Run it").
  - **Who and what:** every member may run. A run uses what's saved, so "Run it" waits while the Test case has unsaved changes.
  - **While it runs:** it says so continuously, from the click until the result is shown. The run isn't over for the person until what was recorded has been read again, so the result replaces "Running…" in one step, never with the old result shown in between. The suite's status says "Running 7 Test cases…" in its place, and a Test case's latest result stays where it is, quieter, under "Running it…". Buttons keep their width.
  - **Nothing moves as it loads:** a Test suite, a Test case and the overview are shown once how they fared is known too (or couldn't be read), so nothing pops in afterwards.
  - **The answer:** it's said only to whoever started the run, on that page.
  - **Refusals:** only the server's own refusals, not found and signed out mean nothing ran. Anything else is said as unconfirmed, and what was recorded is read again.
- **Executions made by a Test run:** listed with the others, and said as given by a Test case (`inputSource` on an Execution's summary).
- **Deferred until the product has been experienced:** a split Run button in the Workflow's header, and filtering Executions by their source.

## Not yet

- Inspecting a test run's Values.
- "Test, then run".
- New expectation types.
- External effects and their safe testing policy.
- Workflow publication.
