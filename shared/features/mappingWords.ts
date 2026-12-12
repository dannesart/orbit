/**
 * Mapping problems in plain words, the same wherever they're shown: the server's assessment and,
 * later, Mapping Studio. Ported from the approved Orbit Studio experiment (d166c65,
 * app/dev/features/experiment.ts, describeMappingIssue), unchanged but for what named its provisional
 * versions. Words only: what is accepted is decided by the checks (mappings.ts), never by these.
 */
import { type PropertyPath, propertyPathWords } from './definitions'
import type { ArgumentType, MappingIssue, MappingProblemLocation } from './mappings'

const kindWords: Record<ArgumentType | 'invalid', string> = {
  string: 'text', number: 'a number', boolean: 'yes or no', 'string[]': 'a list of text', invalid: 'something invalid',
}

const optionalWords = (optional: readonly PropertyPath[]) => optional.map(propertyPathWords).join(', ')

/** One problem in words. */
export function describeMappingIssue(issue: MappingIssue): string {
  switch (issue.problem) {
    case 'empty_name': return 'Give this property a name.'
    case 'duplicate_name': return 'Another property already has this name.'
    case 'unknown_property': return `The input has no property “${issue.name}”.`
    case 'unknown_function': return `This version of the Transform has no operation “${issue.fn}”.`
    case 'argument_count': return `${issue.fn} takes ${issue.expected} arguments, not ${issue.actual}.`
    case 'argument_type': return `${issue.fn} needs ${kindWords[issue.expected]} here, not ${kindWords[issue.actual]}.`
    case 'list_item_type': return `Only text can be joined; this is ${kindWords[issue.actual]}.`
    case 'list_not_allowed': return 'A property can’t be a list.'
    case 'invalid_literal': return 'That isn’t a usable value: a fixed value is text, a number, or yes or no.'
    case 'may_be_absent': return `${optionalWords(issue.optional)} may be missing, but this property is required.`
    case 'object_property': return `${issue.name} is an object. A source can read text, numbers and yes or no, not a whole object.`
    case 'unsupported_source': return 'This version of the Transform doesn’t understand this kind of source.'
    case 'malformed_path': return 'A nested source needs a path of at least two property names.'
    case 'unknown_path_property': return `The input has no property “${issue.name}” there.`
    case 'path_through_value': return 'This path goes on past a value, as if it were an object.'
    case 'path_to_object': return 'This path ends at an object. A source can read text, numbers and yes or no, not a whole object.'
    case 'unresolved_path': return 'A Definition along this path can’t be found here.'
    case 'malformed_construction': return 'This object’s construction isn’t complete: it needs a presence and its properties.'
    case 'construction_in_expression': return 'An object can only be built as a property’s whole value, not inside an operation or a list.'
    case 'construct_into_value': return 'This property is a value, not an object, so it can’t be built.'
    case 'value_into_object': return 'This property is an object: build it property by property.'
    case 'unknown_output_property': return `This object has no property “${issue.name}”.`
    case 'missing_output_property': return `${issue.name} needs a value.`
    case 'wrong_output_type': return `This needs ${kindWords[issue.expected]}, not ${kindWords[issue.actual]}.`
    case 'condition_not_object': return 'An object is built when a source object is present: this names a value.'
    case 'condition_not_chosen': return 'Choose the source object it’s built when present.'
    case 'malformed_copy': return 'A copy needs the exact path of what it copies.'
    case 'copy_in_expression': return 'A whole value can only be copied as a property’s whole value, not inside an operation or a list.'
    case 'copy_into_value': return 'This property is a value: only a whole value of a referenced Definition can be copied.'
    case 'copy_into_local_object': return 'This property is a local object: build it property by property (copying a whole local object isn’t available).'
    case 'copy_from_local_object': return 'That is a local object: it has no Definition of its own, so it can’t be copied whole.'
    case 'copy_from_value': return 'That is a single value, not a whole value of a Definition.'
    case 'copy_identity_mismatch': return issue.expected.id === issue.actual.id
      ? `That is version ${issue.actual.version} of this Definition, and this property needs version ${issue.expected.version}. Only the exact version can be copied: build it instead.`
      : 'That is a different Definition. Only exactly the same Definition and version can be copied, whatever it contains: build it instead.'
    case 'unresolved_output': return 'The Definition this object should be can’t be found here.'
  }
}

/** Where a problem is, in words: the output property's path, then the steps into its source ("fullName › trim › 1"). */
export function locationWords(at: MappingProblemLocation): string {
  const steps = [...at.output.map((n) => n || '(no name)'), ...at.expression.map((s) => (typeof s === 'number' ? String(s + 1) : s))]
  return steps.join(' › ')
}
