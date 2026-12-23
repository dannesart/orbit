// How Attention is said and where it leads (docs/domain/attention.md): the bell, its panel and Home. Each kind
// of Attention has its words here; a later kind adds its own beside them.
import type { AttentionItem, AttentionView } from '~~/server/utils/attention'
import type { AttentionEntry } from './store'

/** The bell's badge: nothing when nothing waits, then 1 to 9, then "9+" (the exact count is in its label). */
export const badgeText = (total: number): string => (total <= 0 ? '' : total > 9 ? '9+' : String(total))

/** The bell's accessible name: exact, and never claiming nothing waits when that isn't known. */
export function bellLabel(entry: AttentionEntry): string {
  if (entry.status === 'loading') return 'Waiting for you: checking'
  if (entry.status === 'failed') return 'Waiting for you: couldn’t check'
  return entry.view.total ? `Waiting for you: ${entry.view.total}` : 'Waiting for you: nothing'
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** Home's short summary of what waits (only said when something does). Like every line of Home's two, it fits one
 *  line of its 20rem column: two lines, whatever they say, so nothing moves when they change. */
export function homeSummary(view: AttentionView): string {
  const kinds = new Set(view.items.map((i) => i.kind))
  if (kinds.size === 1 && kinds.has('test_case_suggestions')) {
    return view.total === 1 ? 'A Test case suggestion to review.' : `${view.total} Test case suggestions to review.`
  }
  return view.total === 1 ? 'Something is waiting for you.' : `${view.total} things are waiting for you.`
}

/** The panel's sections: one per kind, in the order the newest of each waits. */
export function panelSections(view: AttentionView): { kind: AttentionItem['kind']; title: string; items: AttentionItem[] }[] {
  const sections: { kind: AttentionItem['kind']; title: string; items: AttentionItem[] }[] = []
  for (const item of view.items) {
    let section = sections.find((s) => s.kind === item.kind)
    if (!section) sections.push(section = { kind: item.kind, title: sectionTitle(item.kind), items: [] })
    section.items.push(item)
  }
  return sections
}

const sectionTitle = (kind: AttentionItem['kind']) => {
  switch (kind) {
    case 'test_case_suggestions': return 'Test case suggestions'
  }
}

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
  }
}
