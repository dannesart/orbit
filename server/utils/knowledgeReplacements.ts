import { normaliseContent } from '#shared/features/knowledge'

/**
 * Exact text replacements in a Knowledge revision's content, as an assistant sends them with a suggestion
 * (knowledgeSuggestions.ts). Each names text the revision holds exactly once, and what stands there instead.
 *
 * All of them are about the revision as it is, never about one another's results, so their order means nothing.
 * Nothing is guessed: text that isn't there, that's there more than once (however the copies overlap), or that two
 * of them share is refused, saying which, and then none of them is made.
 */
export interface Replacement { find: string; replaceWith: string }

export const REPLACEMENTS_MAX = 100

/** Where `find` is in `text`: how many times (overlapping copies too, up to a few), and where first. */
function placesOf(text: string, find: string): { count: number; at: number } {
  const at = text.indexOf(find)
  let count = 0
  for (let i = at; i >= 0 && count < 100; i = text.indexOf(find, i + 1)) count++
  return { count, at }
}

export function applyReplacements(content: string, given: readonly Replacement[], revision: number): { ok: true; content: string } | { ok: false; problems: string[] } {
  if (!given.length || given.length > REPLACEMENTS_MAX) return { ok: false, problems: [`Send 1 to ${REPLACEMENTS_MAX} replacements.`] }
  const problems: string[] = []
  const found: { n: number; from: number; to: number; text: string }[] = []
  given.forEach((r, i) => {
    const n = i + 1
    const find = normaliseContent(r.find)
    const text = normaliseContent(r.replaceWith)
    if (!find) return problems.push(`Replacement ${n} has no text to find.`)
    if (find === text) return problems.push(`Replacement ${n} changes nothing.`)
    const { count, at } = placesOf(content, find)
    if (!count) return problems.push(`Replacement ${n}: its text isn’t in revision ${revision}. It must be there exactly, spaces and line breaks included.`)
    if (count > 1) return problems.push(`Replacement ${n}: its text is in revision ${revision} ${count >= 100 ? '100 times or more' : `${count} times`}. Include more of what’s around the one you mean.`)
    found.push({ n, from: at, to: at + find.length, text })
  })
  found.sort((a, b) => a.from - b.from)
  found.forEach((f, i) => {
    const before = found[i - 1]
    if (before && before.to > f.from) problems.push(`Replacements ${Math.min(before.n, f.n)} and ${Math.max(before.n, f.n)} overlap. Make them one.`)
  })
  if (problems.length) return { ok: false, problems }
  let result = ''
  let done = 0
  for (const f of found) {
    result += content.slice(done, f.from) + f.text
    done = f.to
  }
  return { ok: true, content: result + content.slice(done) }
}
