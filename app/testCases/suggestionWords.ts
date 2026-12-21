// Test case suggestions (Mission 10.2), in words: how a suggestion is introduced on review, what to check
// before adding it, and how a change to the Workflow's Input since it was suggested is explained. Orbit never
// says a suggested Value is illustrative: it can't know. It asks the person to check, because adding it makes
// it permanent and visible to the workspace. And it never retargets a suggestion: it says what changed.
import type { DefinitionRef } from '#shared/features/definitions'
import type { SuggestionInputChange } from '~~/server/utils/testCaseSuggestions'
import { momentOf } from '../executions/words'

/** What to check before adding a suggestion: in place of a Test case's own note on test data. */
export const SUGGESTED_VALUES_NOTE = 'Check these Values before you add it to the suite: once added, they’re kept in every revision and visible to everyone in this workspace. They must never hold real or personal information.'

/** Who suggested it and when, and that it's not a Test case yet. */
export const suggestedWords = (by: string, at: string) =>
  `${by} suggested this on ${momentOf(at)}. It isn’t in the Test suite, and nothing has run, until you add it.`

/** The Workflow's Input has changed since it was suggested: then, now, and that the suggestion still gives what it was suggested with. */
export function inputChangeWords(change: SuggestionInputChange, given: DefinitionRef, label: (ref: DefinitionRef) => string): string {
  const then = change.then ? `started with ${label(change.then)}` : 'had no Definition for its Input'
  const now = change.now ? `It now starts with ${label(change.now)}.` : 'Its Input now has no Definition.'
  return `When this was suggested, the Workflow ${then}. ${now} The suggestion still gives ${label(given)}, as it was suggested: change it in the Value drawer if it should give another.`
}

/** The suite's section of suggestions, folded: how many wait. */
export const suggestionCountWords = (n: number) => (n === 1 ? '1 suggested Test case' : `${n} suggested Test cases`)
