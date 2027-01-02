# Workflows: a home, its places, and a place to build

A Workflow has a home of its own and places beside it: its **Overview**, its **Test suite** and its **Executions** (Missions 9.3.1 and 9.3.2, #104 and #108). Its **Designer** is a place a person enters to build or change the composition.

Every one of its places carries the same Workflow header at the top. The header belongs to the Workflow, not to the place, so it reads the same on all three:
- its name and description, its draft as saved, and a clock beside that opening its [Save history](#save-history);
- for its maker, the owner and stewards, a pencil beside Run to edit its name and description;
- Run and Open Designer;
- the way between its places.

Each place is its own address, so this is navigation, not tabs. The Workflow's name is the page's heading, and the current place establishes what the page is about, so the page doesn't repeat it with a heading or an introduction of its own.

**Layout.** Places use the page's full width, as the Definitions Library does. Where there's room (88rem and wider), the header is three zones on one line: the Workflow to the left, its places in the centre, its actions to the right. Narrower, the actions sit beside the Workflow (on phones, beneath it) and the places follow below.

**Actions belong to what they act on** (#97, superseding the earlier "one primary action per place"). Moving between places changes only which place is current; the header's actions stay put, the same ones in the same order, styled alike, in every place (`WorkflowPlaceHeader`):

| Action | Style |
|---|---|
| Edit details (the pencil) | neutral icon button |
| Open Designer | primary, solid accent (`btn-primary`) |

An action of a place's own content sits with that content, not in the header. Each place's toolbar has its count to the left and its actions to the right:
- **Test suite:** Run the suite (neutral) and New Test case, outlined in the accent (`btn-outline`).
- **Executions:** Run (neutral, `btn-secondary`): the manual start, opening New execution with the Workflow chosen. Run belongs to its Executions as Run the suite belongs to its Test suite, so the two are never confused, and there's no split Run. Run is there as soon as the Workflow is, even while its runs load or if they couldn't be loaded. Its count comes from the list itself, once it has answered: "No Executions yet", "1 Execution", "5 Executions", or "Latest 50 Executions" when the list holds as many as it shows. A limited list is never presented as a total, and nothing implies none before the list has answered.

So there are three levels of action: solid accent for the primary, an accent outline for an important action of the content, neutral for the rest. Each action appears once: an empty Test suite points to New Test case above rather than repeating it, and no Executions yet keeps Run in the toolbar rather than repeating it.

When someone is working on something, it has their full attention (#97). Editing the Workflow's details and writing a Test case each happen by themselves: the header, the places and Open Designer step aside. What stays is quiet context and the way back, as in Mapping Studio, above the page's own title ("Workflow details", the Test case's name, "New Test case").

## The Overview

Opening a Workflow, from the Library or anywhere else that names it, opens its Overview. It's for understanding the journey at a glance:

- **What it is:** its name and description, in the header.
- **Its draft as saved:** "Draft, saved …", with the day and time. A saved draft is never presented as a published version, and its internal revision number is never shown. Published Workflow versions are established in the Domain but not yet available.
- **Its journey, told as a story:** "This Workflow takes a Candidate, transforms it into an Employee and displays the result."
  - Three things stay apart. The description says why the Workflow exists, the journey says what it's configured to do, and its Executions establish what happened.
  - The story is made from the saved configuration each time (`app/workflows/story.ts`). Nobody writes it, and it's stored nowhere.
  - Each Feature version brings its own phrase ([features.md](features.md)). Orbit owns the order, the grammar and where each reference leads.
  - It tells only what's established: what reaches a step is exactly the version it expects, and its applied Mapping, never its draft, says what it makes. It stops at the first step where that isn't so, and what's missing or wrong is said apart from it, briefly, with the way to put it right: "Mapping required · Set up Mapping".
  - It never says that a Workflow is ready to run. Orbit's check before a run asks for less than a whole journey.
- **Its steps,** behind Show steps, read-only:
  - its Input, the steps connected after it in order, and the steps not connected to it;
  - at each step, the contract established for it: what the Input expects, what reaches a step by intention, and what a Transform builds once it has applied a Mapping;
  - how each step stands, including an applied Mapping that reads something else than what reaches it;
  - each Feature version's effects, as its specification says them, and what a run's record keeps.

  All of it uses the Designer's own derivations (`app/workflows/overview.ts`: `pathFrom`, `stepCard`, `incomingContract`). Nothing here says anything has run or been received. A Transform step leads to its Mapping in Mapping Studio.
- **Beneath the journey,** two cards, each one link to its own place:
  - **Test suite:** how many Test cases challenge it, counted by the server, and how the suite's last run stands.
  - **Latest run:** only its latest run, or its Executions when it hasn't run. The list of runs holds the newest few, so no total is ever said.

Nothing on the Overview saves, applies or runs by itself.

## Its details

The header's pencil opens the Workflow's name and description by themselves, on one white surface, from whichever place it was pressed in. Save and Cancel return there.
- Its maker, the owner and stewards may edit them, as in the Designer.
- Saving is a save of the Workflow, kept in its Save history. Only the name and description change: the composition is sent back exactly as saved.
- If the Workflow was saved meanwhile, the save is refused and keeps every edit, with the way to load the latest instead. Leaving with unsaved changes asks first.

## The Test suite

The Workflow's Test cases, each with what it's given and what should happen (docs/domain/test-cases.md). There's nothing to make before the first Test case: a suite is simply the Workflow's Test cases. Nothing here runs, and a Test case that hasn't run hasn't passed or failed.

## Executions

The Workflow's runs, newest first, each with the save that ran. It's the same list as the workspace's Executions, filtered to this Workflow by the server (`app/executions/ExecutionsList.vue`): one implementation of runs, wherever they're listed.

## Save history

A Workflow's **Draft** is work in progress. **Saving** keeps a checkpoint in it. A published **Version** will be something else, and doesn't exist yet: a save is never one, and has no number people see.

**The Draft has an identity of its own** (`workflow_drafts.id`), from its creation and for good. Its saves belong to it, not only to its Workflow.

**What makes a save:**

| What happens | In Save history |
|---|---|
| The Workflow is made | its first save |
| Its name, description, steps, places or connections are saved, or what its Input expects | a save, with a comment if one was written |
| A step applies another Mapping version | a save, in the same transaction |
| Only the Input's sample is saved | nothing: the working copy is updated |
| A Mapping's draft is saved | nothing: it changes nothing the Workflow does |
| Something is saved, or applied, exactly as it was | nothing |

**What a save holds,** for good: the name, description and graph, and the exact Mapping version each Transform step had applied. Feature and Definition versions are named exactly in the graph. All of those are immutable, so the save refers to them and copies nothing. It never holds a sample's Values.

**Who writes it.** The database writes a save from the Draft itself (migration 028): its content, its author and its time. Code says only which Draft, and the comment. At commit, the database refuses any change to a Draft's design or its applied Mappings that wasn't kept, so the two can't come apart. Nobody can change or delete a save.

**What people see** (`app/workflows/SaveHistory.vue`): newest first, when and by whom. What changed is Orbit's account, worked out from the save before it and stored nowhere (`shared/features/workflowSaves.ts`). A comment is its author's words, and is set apart from that. The list shows the newest 50, and says when there are earlier ones. Every member may read it. It can't be compared, opened or restored yet.

**Comments** are optional and short (280 characters), written in the Designer with Save with comment, beside Save draft. Ordinary saving stays one click. A comment needs a save that history keeps: there's none for a change to only the sample.

**History starts here.** Workflows from before this have one first save: their Draft as it was then, with the Mappings applied then. Nobody made that save, so nobody is named, and nothing earlier is reconstructed.

### Which save a run ran

Every run and Test run names its save (`save_id`), recorded with it. Nothing is ever worked out from times.

- The Draft keeps an internal counter, its `revision`. It advances with every change, sample changes included, so some of its numbers have no save.
- A run reads the counter in its own snapshot. The database gives the run the Draft's latest save at or before that number.
- Only a sample change can advance the counter without a save, and a sample never runs. So that save is exactly what ran. The database checks that too: a run is refused when it names a Mapping version that isn't the save's, or leaves out one the save applies to a connected step.
- Code can't say which save a run ran: the column isn't its to write.
- Runs from before Save history name none. One number could then have run as several compositions, so assigning one would be a guess. What each ran stays in its own frozen composition.

### When two people work at once

- **The design was saved meanwhile:** the later save is refused. Nothing is merged, and the edits stay.
- **Only Mappings were applied meanwhile:** they aren't part of what the Designer sends, so the save goes through and keeps them. What someone else applied is said quietly afterwards.
- **The save would remove or replace a step someone else just applied a Mapping to:** refused, and it says who. Their work is never silently discarded. Once the latest is loaded, removing the step is a decision like any other.
- **One's own Apply,** in Mapping Studio, never stands in the way.

The server tells these apart by `design_revision`: the counter's value when the design, its sample included, last changed.

## Where things are

| Place | Address |
|---|---|
| Overview | `/w/:id/workflows/:workflowId` |
| Test suite | `/w/:id/workflows/:workflowId/tests` |
| Its details | `/w/:id/workflows/:workflowId/details` (`?from=tests` or `?from=executions`: where Save and Cancel return) |
| A new Test case | `/w/:id/workflows/:workflowId/tests/new` |
| A Test case | `/w/:id/workflows/:workflowId/tests/:testCaseId` |
| Executions | `/w/:id/workflows/:workflowId/executions` |
| Designer | `/w/:id/workflows/:workflowId/designer` |
| A step's Mapping in Mapping Studio | `…/designer?mapping=<stepId>` |

- **Older addresses still work:**
  - Before the Overview, the Designer lived at the Overview's address. An older address with `?mapping=` still opens Mapping Studio, in the Designer.
  - The workspace's Executions with `?workflow=<id>` still lists one Workflow's runs, with the way to its own Executions place.
- **Getting around:**
  - A new Workflow opens straight into its Designer, since that's what it's made for.
  - The Designer's way back leads to the Overview.
  - A run's "Open Workflow" leads to the Overview.
  - New execution's "in the Designer" links lead to the Designer.
