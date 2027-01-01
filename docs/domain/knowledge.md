# Knowledge

What Knowledge is in Orbit, what it may and may not decide, and how its documents change over time. These are the domain's rules; the last sections say how Orbit applies them today.

## Purpose

Knowledge gives a workspace a place to keep and share its understanding:
- what it requires;
- what it has decided, and why;
- its principles;
- its direction: what people want to achieve.

Knowledge explains why things exist and what people want. It is for people to read and write.

## What Knowledge is not

Knowledge informs. It never decides anything Orbit enforces, and never overrides:
- **domain contracts.** A Definition version says what information is. A document describing a Definition differently doesn't change it.
- **permissions.** Who may do what is Orbit's authority model. A document saying someone may do something grants nothing.
- **Feature specifications.** What a Feature version does is its registration ([features.md](features.md)). A document can explain why a Feature is used, never what it does.
- **execution evidence.** What ran, and what happened, is evidence. A document saying something works is not evidence that it does.

When a document and one of these disagree, the document is out of date.

## Concepts

**Knowledge Document.** A workspace's document, with a stable identity that never changes. It belongs to exactly one workspace.

**Document Revision.** One saved state of a document, numbered from 1. Each revision preserves exactly what was saved:
- its title;
- its short description;
- its content, in Markdown;
- its revision number;
- who saved it;
- when it was saved.

**Current revision.** The latest revision: the workspace's latest saved understanding. Readers see it by default.

**Historical revision.** Any earlier revision. It stays readable, exactly as it was saved.

Knowledge revisions are not Definition versions. A revision is a moment in a document's history, not a contract: nothing is validated or executed against it, and nothing refers to a revision to depend on it.

## Revisions

- **The first save makes revision 1.** A document never exists without it.
- **A meaningful change makes the next revision.** A change to the title, the description or the content.
- **An unchanged save makes nothing.** A save identical to the current revision creates no revision. Spaces around the title and description, and the difference between line endings, aren't changes.
- **Revisions never change.** Nobody edits or removes a saved revision, for any reason. Changing a document means saving a new revision.

## Comparing revisions

Anyone who may read a document may see what changed between any two of its revisions. Comparing only reads: nothing is stored, and it says nothing about whether a change was right, or was reviewed.

- **From the revision history:** beside every other revision, a button compares it with the one being read. While comparing, **Compare with** chooses another.
- **Always from the earlier revision to the later**, whichever was chosen first. The address names both revisions, so a link keeps meaning the same two when newer ones are saved.
- **The whole document stays readable:** the later revision as it reads, with each change in its place. Text that didn't change looks as it always does.
- **Compared as it's read**, in pieces: a heading, a paragraph, a list's item, a table, a quote, a piece of code. A changed piece is shown before and after, with the words that differ marked. Neighbouring changes count as one.
- **A changed title or description** comes first. Appearance isn't part of a revision, so it isn't compared.
- **Never colour alone:** what was added or removed says so in a word, with a sign, and changed words are underlined or struck through.
- **What reading would hide is said in words:** a link or image that now goes elsewhere, formatting or numbering alone, the language named for code, characters that can't be seen. Text typed differently that reads the same isn't a change, and Orbit says when there is some.
- **Honest about its limits.** Comparing has a fixed allowance of work. When little of the earlier revision is left, or more differs than Orbit compares, it says so instead of guessing, and leads to both complete revisions.

## Appearance

A document may have an **icon and a colour**, chosen from the same curated set as Definitions, to tell documents apart in the Library and on the document. Until someone chooses, it shows the neutral book every document had before.

- Appearance is **presentation metadata on the document**, beside its revisions and never in one. Choosing or changing it makes **no revision**, and its content and history stay exactly as they were.
- It can be chosen when a document is made, and changed later by whoever may write Knowledge (the owner and stewards). Choosing "the book" again removes it.
- The server accepts only Orbit's own identifiers, both or neither; migration 021 holds the same in the database.

## Suggested changes

A person's connected assistant may prepare a revision of an existing document, for that person to review. **Assistants prepare. People decide.** Knowledge never needs an assistant, and a suggestion never changes it.

- **Who:** an assistant may suggest only while the workspace permits Suggest Knowledge changes and Read Knowledge, its person may save revisions here themselves, and that person's access for it includes this ([assistant-authority.md](assistant-authority.md)).
- **Exact:** a suggestion is made from the document's current revision, named, and holds the whole revision it proposes, with a short reason. It's made as exact replacements (each text found in that revision exactly once) or as complete content. What's ambiguous, out of date or changes nothing is refused, and nothing is made.
- **Private:** only its person sees it, in the deployment where it was made. It's no revision: no reader, search or history shows it.
- **One place each:** one waits per assistant, person and document, and at most 20 for a person in a workspace. It never changes while it waits. Its assistant may put another in its place only by naming it, so a late request never replaces a newer suggestion. The same one sent again makes nothing new.

**Finding it again:** besides Attention, a document with suggestions waiting for the person shows a small sparkle and how many, in the Library (grid and list) and on the document itself. It counts suggestions, not changes, and is a link of its own to the newest one's review; the document's own link is as ever. It shows what Attention knows ([attention.md](attention.md)), so only the person's own, made in this deployment. With none waiting, nothing is shown.

**Reviewing** shows one working text in three views: **Changes** (each change beside the original, as in a comparison), **Edit** and **Preview**. It starts as suggested. What Changes shows is always worked out from the text itself, so it's exactly what saving would change.
- **Each change has one action**, which returns it to how it was: reject an addition, or restore removed or original text. It can be undone. Restored text reads like the rest. Neighbouring changes count as one, as in a comparison. A change that only makes sense with another (a link and where its address is defined, say) goes back together with it, or, when that would take too much along, is left for Edit.
- Orbit never leaves broken Markdown behind: it reads the text again after each, and does nothing if anything else would change.
- Nothing chosen here is kept until it's saved. Leaving asks first.
- Previous and Next go from change to change. The position ("2 of 3") shows only while that change is in view.
- On small screens the workspace's navigation steps aside during a review, and the way back stays at the top.

**Saving** makes an ordinary revision:
- the person who saves is its author. Members also see which assistant's suggestion it came from, and nothing else of it: not what was suggested, put back or said as the reason. The person is told so before they save;
- it says who saved it, never that anything was reviewed;
- the revision and the end of the suggestion happen together, or neither does.

**When it can't be saved any more**, Orbit says so, and the text stays to read and copy:
- the document has moved on. Nothing is merged or carried over;
- its assistant put a newer one in its place. The person opens that when they're ready;
- it was saved from or dismissed elsewhere;
- the person may no longer save revisions here.

Dismissing removes it for good.

## Saving safely

Several people may edit the same document. Nobody's work is overwritten silently.

- A save says which revision the person edited.
- If that is no longer the current revision, because someone else saved meanwhile, the save is refused. Nothing is saved, merged or written over.
- The person's unsaved changes stay exactly where they were. They decide what to do: read the newer revision, keep their own text to save later, or replace their changes with the newer revision.
- Two saves from the same revision at the same moment: one makes the next revision, and the other is refused in the same way.

## Permissions

- **Every member may discover and read every document**, including every historical revision.
- **The Owner and Stewards may create documents and save revisions.**
- **Members read only.**
- **Authorship grants nothing.** Having written a document or a revision gives no additional authority. A Steward who becomes a Member can't edit even what they wrote.
- **Isolation.** A workspace's documents exist only in that workspace. To anyone else, a document is indistinguishable from one that doesn't exist.
- **Permissions are current.** Each read and save is judged by the person's standing at that moment, never by a decision remembered from earlier.

Who saved a revision is part of its record, and stays so. People see that person's name while they still belong to the workspace, as elsewhere in Orbit.

## Reading and writing

- **Reading is the primary experience.** A document opens at its current revision, rendered for reading.
- **Markdown is rendered safely.** Content never executes:
  - no HTML from the text, scripts included;
  - links only to the web, email and places in the same document;
  - nothing from elsewhere loads automatically, images and embedded content included.
- **Writing is plain Markdown** in a text editor, with a preview that changes nothing. Save and Revert are explicit, and nothing saves by itself. Leaving with unsaved changes asks first.
- **Two views of one unsaved document.** Content (the text, given as much of the window as it needs) and Details (title, description, icon and colour). An existing document opens on its Content; a new one on its Details, since it needs a title. Both share one unsaved state and one set of actions, Revert, Cancel and Save, which stay in reach however long the text is. A view with something to fix is marked on its tab. Switching views changes nothing.

## How Orbit applies this today

- **Storage**: migration 017.
  - `orbit.knowledge_documents` holds the identity: the workspace, who made it and when.
  - `orbit.knowledge_revisions` holds every revision.
  - The database itself holds:
    - the first revision made with its document;
    - revisions in sequence, each changing something;
    - none ever changed or deleted;
    - identities and times its own;
    - the limits: a title of 1 to 120 characters on one line, a description of at most 280 on one line, content of at most 100,000 characters with line feeds only.
  - Orbit's application role may read and create. It may never update or delete.
- **Rules**: `server/utils/knowledge.ts` decides who may, which revision a save may build on, and whether it changes anything. It checks them before and inside the statement that writes.
  - The shared limits and comparisons are in `shared/features/knowledge.ts`, used by the server and the editor alike.
  - Saves of one document take turns.
- **Search** looks at each document's current title, description and content, ignoring case. It never looks at historical revisions.
- **One read for people and assistants.** The pages and the assistant tools read Knowledge through the same functions (`readKnowledgeLibrary`, `readRevisionHistory`, `readKnowledgeDocument`), with the same search and the same rule for whose names are shown. Each caller decides who may read first, in the same snapshot as the read.
- **Assistants** read Knowledge only under the Read Knowledge capability ([assistant-authority.md](assistant-authority.md)): listing, searching and reading exact revisions. They can't write it.
- **Suggestions**: migration 027, `server/utils/knowledgeSuggestions.ts` and the assistant's `suggest_knowledge_revision` (`server/assistant/knowledge-suggestion-tools.ts`).
  - `orbit.knowledge_suggestions` holds what waits, apart from revisions. A saved revision's `suggested_by` holds the assistant's verified web address, and the database accepts it only while that person's suggestion waits.
  - Making, replacing, saving and dismissing take turns: on the document, then on the person's suggestions in the workspace.
  - The review compares in the browser (`shared/features/knowledgeReview.ts`, `app/knowledge/review.ts`), with the comparison below.
- **Comparing** saved revisions is the server's work (`compareKnowledgeRevisions`, `shared/features/knowledgeComparison.ts`; `GET …/knowledge/:documentId/comparison?revision=5&compare=4`), with the same safe renderer. Its limits are counted, never timed, so the same two revisions always compare the same.
- **Rendering** uses one renderer for preview and reading, on the server and in the browser (`shared/features/knowledgeMarkdown.ts`).

## Not covered here

These don't exist yet:
- deleting or archiving documents;
- folders, categories, tags and attachments;
- comments and discussions;
- links to other Orbit entities;
- semantic search;
- assistants writing Knowledge, or suggesting new documents;
- bringing an outdated suggestion up to date with the current revision.

Each would arrive as its own change, following these rules.
