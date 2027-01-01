// How Attention is said and where it leads (docs/domain/attention.md): the bell, its panel and Home. Each kind
// of Attention has its words here; a later kind adds its own beside them.
import type { AttentionItem, AttentionView } from '~~/server/utils/attention'
import type { AttentionEntry } from './store'

/**
 * The kinds this page has words for. A page can be older than the server that answers it: loaded before a
 * release that brought a new kind, it's told of something it has no words for and nowhere to lead. That is
 * never shown as nothing waiting, and never keeps what it does know from being shown: it's counted, and the
 * panel says there's more, which a refresh brings.
 */
const KNOWN_KINDS: Record<AttentionItem['kind'], true> = { test_case_suggestions: true, knowledge_suggestions: true }
const known = (view: AttentionView) => view.items.filter((i) => Object.hasOwn(KNOWN_KINDS, i.kind))
const knownTotal = (view: AttentionView) => known(view).reduce((sum, i) => sum + i.count, 0)

/** How many things wait that this page has no words for. */
export const unknownWaiting = (view: AttentionView): number =>
  Math.max(view.items.length - known(view).length, view.total - knownTotal(view), 0)
/** Everything waiting, whether this page has words for it or not. */
export const waitingTotal = (view: AttentionView): number => knownTotal(view) + unknownWaiting(view)
/** What the panel says of those it has no words for. `others`: it lists something else too. */
export function unknownWords(n: number, others: boolean): string {
  const what = n === 1 ? (others ? 'One more thing is waiting' : 'Something is waiting') : `${n} ${others ? 'more ' : ''}things are waiting`
  return `${what}. Refresh Orbit to see ${n === 1 ? 'it' : 'them'}.`
}

/** The bell's badge: nothing when nothing waits, then 1 to 9, then "9+" (the exact count is in its label). */
export const badgeText = (total: number): string => (total <= 0 ? '' : total > 9 ? '9+' : String(total))

/** The bell's accessible name: exact, and never claiming nothing waits when that isn't known. */
export function bellLabel(entry: AttentionEntry): string {
  if (entry.status === 'loading') return 'Waiting for you: checking'
  if (entry.status === 'failed') return 'Waiting for you: couldn’t check'
  const total = waitingTotal(entry.view)
  return total ? `Waiting for you: ${total}` : 'Waiting for you: nothing'
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** Home's short summary of what waits (only said when something does). Like every line of Home's two, it fits one
 *  line of its 20rem column: two lines, whatever they say, so nothing moves when they change. */
export function homeSummary(view: AttentionView): string {
  const kinds = new Set(view.items.map((i) => i.kind))
  const total = waitingTotal(view)
  if (kinds.size === 1 && !unknownWaiting(view)) {
    if (kinds.has('test_case_suggestions')) return total === 1 ? 'A Test case suggestion to review.' : `${total} Test case suggestions to review.`
    if (kinds.has('knowledge_suggestions')) return total === 1 ? 'A Knowledge suggestion to review.' : `${total} Knowledge suggestions to review.`
  }
  return total === 1 ? 'Something is waiting for you.' : `${total} things are waiting for you.`
}

/** The panel's sections: one per kind this page knows, in the order the newest of each waits. */
export function panelSections(view: AttentionView): { kind: AttentionItem['kind']; title: string; items: AttentionItem[] }[] {
  const sections: { kind: AttentionItem['kind']; title: string; items: AttentionItem[] }[] = []
  for (const item of known(view)) {
    let section = sections.find((s) => s.kind === item.kind)
    if (!section) sections.push(section = { kind: item.kind, title: sectionTitle(item.kind), items: [] })
    section.items.push(item)
  }
  return sections
}

const sectionTitle = (kind: AttentionItem['kind']) => {
  switch (kind) {
    case 'test_case_suggestions': return 'Test case suggestions'
    case 'knowledge_suggestions': return 'Knowledge suggestions'
  }
}

/** The person's own suggestions waiting for one Knowledge document, or null: none, or not known. */
export const knowledgeWaiting = (entry: AttentionEntry, documentId: string) =>
  entry.view?.items.find((i) => i.kind === 'knowledge_suggestions' && i.document.id === documentId) ?? null

/** What a row is about, among all rows: its kind and its place. */
export const itemKey = (item: AttentionItem) => `${item.kind}:${item.kind === 'knowledge_suggestions' ? item.document.id : item.workflow.id}`
const listed = (names: readonly string[]) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** One row: where it is, how many, what's possible there, and where it leads. */
export function itemWords(workspaceId: string, item: AttentionItem): { place: string; count: string; detail: string | null; to: string; label: string } {
  switch (item.kind) {
    case 'test_case_suggestions':
      return {
        place: item.workflow.name,
        count: String(item.count),
        // Still theirs to look at and dismiss, but the suite would no longer take them from this person.
        detail: item.canAdd ? null : plural(item.count, 'You can no longer add it here: open it to dismiss it.', 'You can no longer add these here: open them to dismiss them.'),
        // The Workflow's Test suite, with its suggestions opened (its chip and review stay as they are).
        to: `/w/${workspaceId}/workflows/${item.workflow.id}/tests?suggestions=open`,
        label: `${item.workflow.name}: ${item.count} ${plural(item.count, 'Test case suggestion', 'Test case suggestions')}`,
      }
    case 'knowledge_suggestions':
      return {
        place: item.document.title,
        count: String(item.count),
        // Still theirs to read and dismiss, but not to save any more.
        detail: `From ${listed(item.from)}${item.canSave ? '' : `. You can no longer save ${plural(item.count, 'it', 'them')} here: open ${plural(item.count, 'it', 'them')} to dismiss.`}`,
        // The newest, to review; it leads to the others for the same document.
        to: `/w/${workspaceId}/knowledge/${item.document.id}/suggestions/${item.suggestionId}`,
        label: `${item.document.title}: ${item.count} ${plural(item.count, 'Knowledge suggestion', 'Knowledge suggestions')}, from ${listed(item.from)}`,
      }
  }
}
