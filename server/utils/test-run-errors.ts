import type { RunTestsResult } from './testRuns'

type Failure = Exclude<RunTestsResult, { ok: true }>

/**
 * How the Test run endpoints answer when nothing can be challenged, as test-case-errors.ts does for Test
 * cases. Each error carries `data.reason`, the domain's own word. Nothing is recorded for any of them.
 */
export function testRunFailure(failure: Failure, notFound: 'Workflow not found' | 'Test case not found') {
  switch (failure.reason) {
    case 'not_found':
      return createError({ statusCode: 404, statusMessage: notFound, data: { reason: failure.reason } })
    case 'not_runnable':
      return createError({ statusCode: 422, statusMessage: failure.problems[0]!, data: { reason: failure.reason, problems: failure.problems } })
    case 'empty_suite':
      return createError({ statusCode: 422, statusMessage: 'This Workflow has no Test cases to run yet.', data: { reason: failure.reason } })
    case 'too_many':
      return createError({
        statusCode: 422,
        statusMessage: `This suite has ${failure.testCases} Test cases, and one run takes at most ${failure.limit}. Nothing ran.`,
        data: { reason: failure.reason, testCases: failure.testCases, limit: failure.limit },
      })
  }
}
