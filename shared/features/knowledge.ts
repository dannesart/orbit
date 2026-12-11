// Knowledge documents (docs/domain/knowledge.md): what a revision holds, and the rules both the editor
// and the server apply to it, in one place. A revision is a saved understanding (a title, a short
// description and Markdown content), never a contract: nothing here validates or executes anything
// against it. Migration 017 holds the same limits in the database.

export const KNOWLEDGE_TITLE_MAX = 120
export const KNOWLEDGE_DESCRIPTION_MAX = 280
export const KNOWLEDGE_CONTENT_MAX = 100_000

/** What one revision says. */
export interface KnowledgeContent {
  title: string
  description: string
  /** Markdown, with line feeds only. */
  content: string
}

/** Characters, as the database counts them (code points, not UTF-16 units). */
const length = (text: string) => [...text].length
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/

/** Line endings as stored: line feeds only, whatever the browser or platform sent. */
export const normaliseContent = (text: string) => text.replace(/\r\n?/g, '\n')

export function knowledgeTitleProblem(title: string): string | null {
  const t = title.trim()
  if (!t) return 'Give the document a title.'
  if (length(t) > KNOWLEDGE_TITLE_MAX) return `Keep the title to ${KNOWLEDGE_TITLE_MAX} characters.`
  if (CONTROL.test(t)) return 'Keep the title to one line.'
  return null
}

export function knowledgeDescriptionProblem(description: string): string | null {
  const d = description.trim()
  if (length(d) > KNOWLEDGE_DESCRIPTION_MAX) return `Keep the description to ${KNOWLEDGE_DESCRIPTION_MAX} characters.`
  if (CONTROL.test(d)) return 'Keep the description to one line.'
  return null
}

export function knowledgeContentProblem(content: string): string | null {
  if (length(normaliseContent(content)) > KNOWLEDGE_CONTENT_MAX) return `Keep the content to ${KNOWLEDGE_CONTENT_MAX.toLocaleString('en-GB')} characters.`
  return null
}

/** What a revision would hold, from what was sent: trimmed title and description, content with line feeds only. */
export function parseKnowledgeContent(input: { title?: unknown; description?: unknown; content?: unknown }):
  { ok: true; value: KnowledgeContent } | { ok: false; problems: string[] } {
  if (typeof input.title !== 'string') return { ok: false, problems: ['Give the document a title.'] }
  if (input.description !== undefined && typeof input.description !== 'string') return { ok: false, problems: ['A description is text.'] }
  if (input.content !== undefined && typeof input.content !== 'string') return { ok: false, problems: ['Content is Markdown text.'] }
  const value = { title: input.title.trim(), description: (input.description ?? '').trim(), content: normaliseContent(input.content ?? '') }
  const problems = [knowledgeTitleProblem(value.title), knowledgeDescriptionProblem(value.description), knowledgeContentProblem(value.content)]
    .filter((p): p is string => !!p)
  return problems.length ? { ok: false, problems } : { ok: true, value }
}

/** Whether two revisions say the same thing, as they'd be saved: a save that changes nothing makes no revision. */
export function sameKnowledge(a: KnowledgeContent, b: KnowledgeContent): boolean {
  return a.title.trim() === b.title.trim() && a.description.trim() === b.description.trim()
    && normaliseContent(a.content) === normaliseContent(b.content)
}

/** What a save from an earlier revision is told. */
export const staleKnowledgeWords = (basedOn: number, latest: number) =>
  `Someone saved revision ${latest} of this document while you were editing revision ${basedOn}. Nothing of yours was saved, and your changes are still here.`

/** The longest search Orbit runs. */
export const KNOWLEDGE_SEARCH_MAX = 200
