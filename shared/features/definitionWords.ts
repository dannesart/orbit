/**
 * Definition problems in plain words, the same wherever they're shown: the server's refusals and the
 * Definitions Library's own checks. Ported unchanged from the approved Orbit Studio experiment
 * (d166c65, app/dev/features/experiment.ts). Words only: what is accepted is decided by the domain
 * (definitions.ts), never by these sentences.
 */
import { type DefinitionIssue, type DefinitionRef, MAX_OBJECT_LEVELS, type NamingIssue, propertyPathWords } from './definitions'

/** A version in words when nothing better is known: its identity and version. */
export const refWords = (ref: DefinitionRef) => `${ref.id} · v${ref.version}`

/**
 * The naming rule (checkPropertyNames) in words. Deduplicated: several names with surrounding spaces
 * make one sentence.
 */
export function describeNamingIssues(issues: readonly NamingIssue[]): string[] {
  return [...new Set(issues.map((issue) => {
    const name = issue.path.at(-1) ?? ''
    const within = issue.path.length > 1 ? `In ${propertyPathWords(issue.path.slice(0, -1))}: ` : ''
    switch (issue.problem) {
      case 'empty_name': return `${within}Every property needs a name.`
      case 'surrounding_whitespace': return `${within}Property names can’t start or end with a space.`
      case 'duplicate_name': return `${within}Two properties are called “${name}”.`
      case 'differs_only_by_case': return `${within}“${issue.other}” and “${name}” differ only in capital letters. Use one name, or two clearly different ones.`
      case 'equivalent_unicode': return `${within}“${issue.other}” and “${name}” are the same name, written with different characters.`
    }
  }))]
}

/** A problem with a contract (checkFields, checkContract), in words. `label` names a referenced version. */
export function describeDefinitionIssue(issue: DefinitionIssue, label: (ref: DefinitionRef) => string = refWords): string {
  const at = propertyPathWords(issue.path)
  switch (issue.problem) {
    case 'unresolved_reference': return `${at} refers to ${label(issue.definition)}, which can’t be found here.`
    case 'unavailable_reference': return `${at} refers to ${label(issue.definition)}, which this Definition may not depend on.`
    case 'cyclic_reference': return `${at} refers back to ${label(issue.definition)}, which contains it, so it never ends.`
    case 'too_deep': return `${at} would nest ${issue.level} levels deep. At most ${MAX_OBJECT_LEVELS} are allowed.`
    case 'malformed': return `${at} isn’t a property Orbit understands.`
    default: return describeNamingIssues([issue])[0]!
  }
}
