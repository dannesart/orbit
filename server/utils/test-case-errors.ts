import { EXPECTATION_MAX_BYTES, TEST_VALUE_BOUNDS } from '#shared/features/testCases'
import type { CreateTestCaseResult, SaveTestCaseResult } from './testCases'

type Failure = Exclude<CreateTestCaseResult | SaveTestCaseResult, { ok: true }>

/**
 * How the Test case endpoints answer when the domain says no, as knowledge-errors.ts does for Knowledge.
 * Each error carries `data.reason`, the domain's own word, and `data.problems` (in plain words) when the
 * request itself can't be saved. A save from an earlier revision is a conflict (409, with the `latest`
 * revision). `notFound` names what wasn't found: the Workflow, or the Test case (outsiders, other
 * workspaces' and unknown ids alike: nothing is confirmed).
 */
export function testCaseFailure(failure: Failure, notFound: 'Workflow not found' | 'Test case not found') {
  switch (failure.reason) {
    case 'not_found':
      return createError({ statusCode: 404, statusMessage: notFound, data: { reason: failure.reason } })
    case 'forbidden':
      return createError({ statusCode: 403, statusMessage: 'Only those who may change this Workflow can write its Test cases.', data: { reason: failure.reason } })
    case 'invalid_test_case':
    case 'invalid_base':
      return createError({ statusCode: 422, statusMessage: failure.problems[0]!, data: { reason: failure.reason, problems: failure.problems } })
    case 'stale':
      return createError({ statusCode: 409, statusMessage: failure.problems[0]!, data: { reason: failure.reason, latest: failure.latest, problems: failure.problems } })
    case 'suggestion_gone':
      return createError({ statusCode: 409, statusMessage: failure.problems[0]!, data: { reason: failure.reason, problems: failure.problems } })
  }
}

/**
 * How much a Test case request may be, read exactly: its Value's bounds and its expectation's, with room
 * for everything around them (its name and Definition version) and two levels of nesting above them.
 */
export const TEST_CASE_BODY_BOUNDS = { maxBytes: TEST_VALUE_BOUNDS.maxBytes + EXPECTATION_MAX_BYTES + 64 * 1024, maxDepth: TEST_VALUE_BOUNDS.maxDepth + 2 } as const
