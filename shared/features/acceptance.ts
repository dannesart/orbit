// The execution boundary's one way in for a supplied Value (moved here from server/execution/run.ts so
// that what Orbit says about a Value before anything runs is the boundary's own judgement, never a
// lookalike): its exact Definition version must be this workspace's, usable as a whole, and the Value
// exactly what it describes, within Orbit's bounds. Pure and storage-free: the server runs it on every
// initiation, and a Test case's editor runs the same function to say how its Value would be met.
import type { Data, DefinitionIssue, DefinitionRef, Issue, Resolve } from './definitions'
import { checkContract, frozenCopy, kindOf, refOf, sameDefinition, validate } from './definitions'
import { EXAMPLE_PROPERTIES_MAX, EXAMPLE_TEXT_MAX } from './exampleData'

/** A supplied Value the boundary has accepted: exactly what its Definition version describes, frozen. */
export type Accepted = { readonly definition: DefinitionRef; readonly data: Data } & { readonly accepted: true }

/**
 * Why the boundary refused a supplied Value, as a structured reason (paths and kinds, never the data),
 * in the order it judges them (the first that applies is the reason):
 *   not_found         its Definition version isn't this workspace's (or doesn't exist: never told apart)
 *   invalid_contract  that version can't be used as a whole here (a reference inside doesn't resolve)
 *   invalid_value     it isn't what the version describes (Orbit's own validation: issues by path)
 *   too_large         it's larger than Orbit takes in one Value (the same bounds as authored information)
 * A refused Value never starts a run. Whether a refusal is recorded is the caller's to decide: a Value
 * given by hand is refused and nothing is recorded; a Test case may supply an invalid Value
 * deliberately and expect that it's refused, and why.
 */
export type Rejection =
  | { readonly reason: 'not_found' }
  | { readonly reason: 'invalid_contract'; readonly definition: DefinitionRef; readonly issues: readonly DefinitionIssue[] }
  | { readonly reason: 'invalid_value'; readonly issues: readonly Issue[] }
  | { readonly reason: 'too_large'; readonly limit: 'text' | 'properties' }

/** Within Orbit's bounds for one Value: no text longer, and no more values in all, than authored information may have. */
function withinBounds(data: Data): Rejection | null {
  let count = 0
  const walk = (object: Data): Rejection | null => {
    for (const value of Object.values(object)) {
      if (++count > EXAMPLE_PROPERTIES_MAX) return { reason: 'too_large', limit: 'properties' }
      if (typeof value === 'string' && [...value].length > EXAMPLE_TEXT_MAX) return { reason: 'too_large', limit: 'text' }
      if (kindOf(value) === 'object') {
        const inner = walk(value as Data)
        if (inner) return inner
      }
    }
    return null
  }
  return walk(data)
}

/**
 * The boundary's one way in for a supplied Value, whatever supplies it: it must be exactly what its
 * exact Definition version describes, in this workspace. Nothing is converted, filled in or trimmed.
 */
export function acceptValue(definition: DefinitionRef, value: unknown, resolve: Resolve): { ok: true; value: Accepted } | { ok: false; rejection: Rejection } {
  const version = resolve(definition)
  if (!version || !sameDefinition(version, definition)) return { ok: false, rejection: { reason: 'not_found' } }
  const contract = checkContract(version, resolve)
  if (contract.length) return { ok: false, rejection: { reason: 'invalid_contract', definition: refOf(version), issues: contract } }
  const issues = validate(version, value, resolve)
  if (issues.length) return { ok: false, rejection: { reason: 'invalid_value', issues } }
  // Validated, so it's an object of the version's own properties: only its size is left to judge.
  const large = withinBounds(value as Data)
  if (large) return { ok: false, rejection: large }
  return { ok: true, value: { definition: refOf(version), data: frozenCopy(value as Data), accepted: true } }
}
