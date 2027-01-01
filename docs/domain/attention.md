# Attention

What's waiting for a person in the workspace they're in (Mission 11.1). It answers one question, "is there something here for me to decide?", and leads to where that's decided. These are the domain's rules, independent of how Orbit implements them.

## Derived, never stored

Attention is worked out afresh each time it's asked, from what Orbit already holds:
- nothing is marked as read or seen, and there's no history of what once waited;
- something stops waiting exactly when what it's about is resolved, and not before;
- looking at it, or at what it leads to, changes nothing.

## What waits

Two kinds today.

**Test case suggestions** ([test-cases.md](test-cases.md)). For each Workflow where some of the person's own suggestions wait:
- how many, and when the newest arrived;
- whether the person may add them to the Workflow's Test suite now. Suggestions they can no longer add (say, a Steward who became a Member) still wait for them, because they can still open and dismiss them.

**Knowledge suggestions** ([knowledge.md](knowledge.md), Suggested changes). For each document where some of the person's own suggestions wait:
- how many (one from each assistant at most, however many changes it holds), from which assistants, and when the newest arrived;
- whether the person may save them now. As above, one they can no longer save still waits for them, to read and dismiss. So does one the document has moved on from.
- Only those made in this deployment of Orbit: elsewhere they couldn't be opened.

A suggestion stops waiting when it's added to the suite, saved from, dismissed or replaced by its assistant: then it's gone.

## Private, and within what the person may see

- Only the person's own suggestions, never anyone else's, as everywhere suggestions appear.
- Only in the workspace they're in, and only while they're a member: anyone else learns nothing, not even that the workspace exists.
- Only what leads somewhere the person can go: every Workflow and document is open to every member, and a suggestion goes with its person's membership.

## Where it shows

- **The bell**, always in the workspace header.
  - A small badge counts what waits: 1 to 9, then "9+". The exact count is in the bell's name.
  - With nothing waiting, there's no badge. When Orbit couldn't check, a quiet grey mark, and the name says so.
- **The panel**, under the bell, opened from the bell or from Home. It lists what waits by kind and place, and never reaches past the screen: when more waits than fits, its list scrolls under its title.
  - Each row leads there: a Workflow's Test suite, with its suggestions opened and read afresh. When that suite is already the page on screen, its suggestions open and are read again there. A document's row leads to its newest suggestion's review, which leads to the others for that document.
  - The suite's own suggestion chip and review stay as they are.
- **Knowledge** shows each document's waiting suggestions on the document, in its Library and when it's read, from the same answer as the bell. While that isn't known, it shows nothing there, and the bell says so.
- **Home** keeps its calm scene. Its two quiet lines say "It's calm in here", but only when nothing is known to be waiting. Otherwise they give a short summary and **See what's waiting**, which opens the same panel.

## Honest about what isn't known

What Orbit hasn't been able to check is never shown as nothing waiting.
- **Before the first answer:** the panel says it's checking, and so do the bell's name and Home's lines.
- **When it's told of something it doesn't know.** A page loaded before a newer Orbit may be told of a kind it has no words for. That is counted, by the bell and on Home, and the panel says that more is waiting and offers to refresh Orbit. What the page does know is listed as ever.
- **If the answer fails:** the panel and Home say Orbit couldn't check, with Try again. The bell shows no count.

## When it's asked again

No polling and no live updates. It's asked:
- as a workspace is entered, alongside its own load. Only Home waits for it, so its lines usually know it when the page first shows: a slow answer gets a moment's grace, then Home says it's checking, in the room its answer will take. Every other page shows at once, its bell checking until the answer comes;
- when the panel opens;
- when the person comes back to the tab, for example from their assistant;
- right after a suggestion is added, saved from or dismissed, or found already gone;
- when the person asks to try again.

The newest question's answer decides: an older answer arriving later never replaces it. An answer about one workspace is never shown in another. Only coming back to the tab is ever merged, with a question asked a moment before; focus and visibility arrive together.

*The limit:* if an assistant suggests something while Orbit stays in front, it shows at the next return, opening or move to another workspace.

## Later kinds

A new kind is its own source of what waits, deciding its own privacy and permissions, plus its own words in the panel. Nothing stored changes. The bell is about the workspace you're in: what concerns a person across workspaces, such as invitations, belongs elsewhere.
