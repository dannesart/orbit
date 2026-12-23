# Test cases: challenging a Workflow

A Test case states what a Workflow is given and what should happen (Mission 9.3.2, #108, part of #94). It's an intention, not evidence. Running Test cases through the real boundary, and how each fared, is [test-runs.md](test-runs.md) (9.3.3).

## What a Test case is

A Test case challenges one Workflow and answers three questions:

- **What are we testing?** Its name.
- **What are we giving it?** An Input: an exact Definition version and a Value.
- **What should happen?** Its expectation.

A Workflow's **Test suite** is simply its Test cases. It has no record of its own, so there's nothing to make before the first Test case. Each Test case in it says what it expects, in words that are clearly the person's expectation and never an outcome: "Expects success", "Expects a refusal: …" (`expectationWords`). Nothing has run.

## Identity and revisions

- **Permanent identity:** a Test case has an identity that never changes, and belongs to one Workflow in one workspace.
- **Immutable revisions:** each save makes the next revision, numbered from 1, and the current revision is the latest. Revisions are never changed or deleted. That's what lets 9.3.3 say exactly what was expected when a Test case was challenged, without evidence ever holding a Value.
- **Concurrency:** each save says which revision it was edited from. A save from an earlier revision is refused as stale: nothing is merged or written over, and the person's edits stay with them. A save that changes nothing makes no revision.
- **Independent of the Workflow:** saving a Test case never changes the Workflow's composition or its draft revision.
- **No removal yet:** there's no deletion, retirement or archiving, as for Definitions, Workflows and Knowledge. A governed removal policy may be needed later.

## The Input

- **Exact:** the Input names an exact Definition version of the workspace's own, never "the latest". The database guarantees the version exists, in the same workspace.
- **Never upgraded:** if the Workflow's Input changes, existing Test cases keep the version they were written for, and the suite and editor say so. Moving a Test case to another version is an explicit edit that keeps its Value exactly as it is.
- **Any JSON:** the Value may be any JSON value, because some Test cases deliberately give a Workflow something it should refuse. Examples: `null`, a list, the wrong kind of value in a property, a property the Definition doesn't have.
- **Kept exactly:** a Value is kept exactly as written. Orbit reads JSON exactly (`shared/features/exactJson.ts`) and holds back, rather than silently changing:
  - a key that appears twice;
  - a number Orbit can't hold exactly, and `-0`;
  - text PostgreSQL can't store: a NUL character, or half of a character.

  Whitespace and the order of an object's keys aren't information, and aren't kept.
- **Bounded:** a Value may be up to 256 KiB of JSON, nested at most 64 levels. That's above the execution boundary's own limits, so a refusal for size can be expected.
- **Samples:** a sample can be copied into a Test case explicitly ("Start from its sample"). Samples are never turned into Test cases by themselves.
- **Test data:** test data is illustrative and visible to the whole workspace, and every revision keeps it. It must never contain real or personal information.

## The expectation

The expectation is only ever what Orbit's authoritative boundary can actually say (`shared/features/acceptance.ts`, `acceptValue`):

| Expectation | Meaning |
|---|---|
| `{ kind: "succeeds" }` | The journey succeeds. |
| `{ kind: "refused", reason: "invalid_value", issues: [{ problem, path }, …] }` | The Value is refused for what it is, for each named reason. A `problem` is `missing`, `unexpected`, `wrong_type` or `not_an_object`, at a property `path`. |
| `{ kind: "refused", reason: "too_large", limit: "text" \| "properties" }` | The Value is refused for its size. |

- **Places, two kinds of name:** a place's names are the boundary's own, and are of two kinds.
  - **A property of the Definition:** every name of a `missing` or `wrong_type` place, and the names leading to an `unexpected` property. Definitions' naming rule applies: never empty, never whitespace around it. The boundary can only name a property the Definition has there.
  - **The unexpected property itself:** the last name of an `unexpected` place is a key of the Value, whatever it is: empty, only spaces, a line break. Any key a Value can hold can be expected, exactly as the boundary reports it. Only what can't be stored at all (a NUL, half of a character) is refused, as in a Value.

  The database's check holds the same distinction.
- **Shown exactly:** a name that doesn't read as itself is quoted, with anything that doesn't show spelled out: an empty name is `“”`, a line break `\n`, a no-break space `\u00A0`. A name with a line break can't be edited in a text box, so the editor shows it instead of editing it.
- **Bounded:** an expected refusal names at most 50 reasons, and an expectation is at most 512 KiB of JSON. The database holds a backstop of 1 MiB.
- **Never quietly fewer:** the boundary can give more reasons than one Test case expects. "Expect these reasons" then offers "Expect the first 50", saying how many there are and that the rest stay allowed. Reasons too large to keep as an expectation aren't offered, and the editor says why.
- **One order:** the boundary gives the same reasons in the same order for the same Value, whatever the order of its keys, which jsonb doesn't keep. Each object's properties come in the Definition's order, then the properties it doesn't expect, sorted by name. So "the first 50" are always the same 50.
- **Never offered:** the Input's Definition version not being found, or not being usable as a whole. The database makes both impossible for a Test case. Nor is the Workflow now expecting another version: that's the Test case not fitting the Workflow, not the Workflow refusing the Value.
- **Nothing the boundary doesn't check:** for example a format, such as an email address, where a Definition only establishes text.
- **How refusals compare (approved):** every problem and place an expected refusal names must be among the boundary's reasons. The boundary may give others too, and future Test results must show them.
- **Independent of the Input:** the Input and the expectation are edited independently, and neither is ever changed to match the other. The editor shows what the boundary would say about the Value now, using the same `acceptValue` that every start runs, as guidance. "Expect these reasons" copies those reasons into the expectation only when the person presses it.

### Future directions (not built)

- The journey stops at a particular Step, for a specific reason.
- The journey produces specific information.

The `kind` of an expectation leaves room for these without changing existing Test cases.

## Who may

- **Viewing:** every member of the workspace may see a Workflow's Test cases, including their Values.
- **Writing:** whoever may change the Workflow's draft may write and change them: its maker while they belong to the workspace, the owner and stewards.
- **Running:** every member may run a Workflow's Test cases, as they may run the Workflow itself ([test-runs.md](test-runs.md)).

## The Test suite

A Workflow's Test cases, listed with what each expects ("Expects success", "Expects a refusal: …"), never as if it had run. Its own toolbar holds its count and, for whoever may write them, New Test case, outlined in the accent: an action of the suite, not of the Workflow, so it isn't in the Workflow's header.

## Writing one

Writing a Test case has the page's full attention (#97). The Workflow's header, places and Open Designer step aside for quiet context ("Workflow › Test suite"), the way back to its Test suite, and the page's own title: its name, or "New Test case".
- **One working surface:** the three authored answers share one white surface: what we're testing (its name), what we're giving it (its Input) and what should happen (its expectation). The expectation is authored, like the other two, not guidance.
- **A side panel:** Orbit's judgement, what it says about the Value now, sits beside the surface and apart from it. Many reasons show the first eight, and all of them when asked.
- **Saving:** through PageActions, as everywhere in Orbit.

**The Input, briefly.** On the surface the Input is a compact summary, however large the Value is: its exact Definition version, its first four properties (the Definition's own first, then the rest by name) and how many more. "Edit the Value" (for those who may not: "Show the Value") opens it in a drawer.

**The Value drawer** (`TestValueDrawer`), beside the page as the Designer's sample is beside the canvas, a sheet on phones. It holds the exact Definition choice, Fields and JSON, "Start from its sample", and how Orbit would meet the Value now, live, at its foot.
- **One unsaved Value:** the drawer edits the Test case editor's own unsaved Value; it keeps no copy. Closing it and opening it again finds everything as it was, unfinished JSON included.
- **Saves nothing:** Done, Close, Escape and the backdrop only close it. It sits outside the editor's form, so Enter in one of its fields can't submit it. Only Save Test case keeps a revision.

The drawer edits the Value as **Fields** or as **JSON**, one Value either way.

- **Fields:** Fields uses the Definition's own form (`ExampleValues`). A property is editable there only when its value goes through Fields and back unchanged. Anything else stays exactly as it is and is shown as "Only in JSON": text that reads as a number in a number's place, `null`, a list, or the wrong kind of value. Properties the Definition doesn't have are listed apart.
- **JSON:** text that isn't JSON yet is kept as typed, can't be saved, and Fields open only once it's a Value. JSON Orbit would read differently is held back the same way, saying why.
- **Saving:** saving uses PageActions. While Orbit answers, the fields hold still. Leaving with unsaved work asks first.

## Suggested Test cases

A connected assistant may prepare Test cases for a Workflow, for the person it acts for to review (Mission 10.2; who may: [assistant-authority.md](assistant-authority.md), Suggest Test cases).

- **Not a Test case:** a suggestion lives apart from Test cases. It's never in the suite, its count, its status or a run, and nothing about it is judged.
- **Private:** only the person it was made for sees it, adds it or dismisses it.
- **On the Test suite:** below the suite, quietly, a folded section ("2 suggested Test cases, for you to review") that isn't there when none wait. Each opens in the Test case editor.
- **Reviewing:** the Test case editor and its Value drawer, as for any new Test case, starting with exactly what was suggested. Orbit says which assistant suggested it and when, that it's not in the suite and nothing has run, and asks the person to check its Values before adding it (they become permanent and visible to the workspace). Orbit's judgement beside it works as ever.
- **The Workflow's Input, then and now:** a suggestion records what the Workflow's Input started with when it was made. If that has changed since, the review says so, then and now. The suggestion is never retargeted: it gives what it was suggested with until the person changes it.
- **Adding it:** Add to suite makes the Test case from what the person sends, changed or not, as theirs (revision 1, by them, with no mark of the assistant), and removes the suggestion in the same step. It happens once: a second click or another tab finds the suggestion gone and makes nothing.
- **Dismissing it:** removes it for good, asked first. Nothing in the suite changes.
- **Leaving:** keeps it waiting, exactly as it was. Suggestions are never changed: edits live in the editor until the person adds it.
- **It goes** when it's added or dismissed, or when its person leaves the workspace. Turning suggestions off keeps what already waits.
- **Bounded:** at most 20 wait for one person in one Workflow, each at most 64 KiB; the same suggestion made again is the one already waiting.
- **In Attention:** while any wait, the person's bell and Home say so, by Workflow, and lead to the suite with its suggestions opened ([attention.md](attention.md)). Adding or dismissing one is what takes it out of Attention: viewing it isn't.
- **Where it lives:** migration 026 (`test_case_suggestions`), `server/utils/testCaseSuggestions.ts`, and the API under `/api/workspaces/:id/workflows/:workflowId/tests/suggestions` (adding: `POST …/tests` with `suggestion`).

## Where it lives

- **Migration 023 (`test_cases`, `test_case_revisions`):**
  - the identity and its immutable revisions;
  - composite foreign keys keeping one workspace;
  - the exact Definition version;
  - revisions in sequence, each changing something;
  - an expectation CHECK that is false, never unknown, for anything else, a missing or null `kind` included;
  - triggers refusing any change or deletion, by anyone;
  - least-privilege grants: orbit_app may read, and insert only what isn't the database's to decide.
- **Server:** `server/utils/testCases.ts`, and the API under `/api/workspaces/:id/workflows/:workflowId/tests`. Request bodies are read exactly (`readExactObject`).
