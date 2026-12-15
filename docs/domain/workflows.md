# Workflows: a home, and a place to build

A Workflow has a home of its own, its **overview**. Its **Designer** is a place a person enters to build or change the composition (Mission 9.3.1, #104).

## The overview

Opening a Workflow, from the Library or anywhere else that names it, opens its overview:

- **What it is:** its name and description.
  - Its maker, the owner and stewards may edit them here, as in the Designer.
  - Saving makes the next draft revision.
  - Only the name and description change: the composition is sent back exactly as saved, and a save from an older revision is refused, as in the Designer.
- **Its draft as saved:** "Draft revision N, saved …". A saved draft revision is never presented as a published version. Published Workflow versions are established in the Domain but not yet available.
- **The journey as saved,** read-only:
  - its Input, the steps connected after it in order, and the steps not connected to it;
  - at each step, the contract established for it: what the Input expects, what reaches a step by intention, and what a Transform builds once it has applied a Mapping;
  - how each step stands.

  All of it uses the Designer's own derivations (`app/workflows/overview.ts`: `pathFrom`, `stepCard`, `incomingContract`). Nothing here says anything has run or been received. A Transform step leads to its Mapping in Mapping Studio.
- **Ways onward:** Open Designer, and Run. Run opens the manual start with this Workflow chosen. Whether it can run is the server's to say when a run starts, never assumed here.
- **Its runs:** the newest, each with the draft revision that ran, and the way to all of them in Executions.

Nothing on the overview saves, applies or runs by itself.

## Where things are

| Place | Address |
|---|---|
| Overview | `/w/:id/workflows/:workflowId` |
| Designer | `/w/:id/workflows/:workflowId/designer` |
| A step's Mapping in Mapping Studio | `…/designer?mapping=<stepId>` |

- **Older addresses:** before the overview, the Designer lived at the overview's address. An older address with `?mapping=` still opens Mapping Studio, in the Designer.
- **Getting around:**
  - A new Workflow opens straight into its Designer, since that's what it's made for.
  - The Designer's way back leads to the overview.
  - A run's "Open Workflow" leads to the overview.
  - New execution's "in the Designer" links lead to the Designer.

## Not yet

Test suites and Test cases (9.3.2 and 9.3.3) will find their home on the overview when they exist. Until then it shows no empty places for them, and no statistics it doesn't have.
