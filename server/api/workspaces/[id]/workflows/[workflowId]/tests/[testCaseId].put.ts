/**
 * Saves a Test case's next revision: `{ basedOn, name, input, expectation }`, its whole content as
 * edited from revision `basedOn`, read exactly. A save from an earlier revision than the current one is
 * refused (409, with the latest): nothing is merged or written over. Exactly what's current already
 * makes no revision (`changed: false`).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readExactObject(event, ['basedOn', 'name', 'input', 'expectation'], TEST_CASE_BODY_BOUNDS)
  const result = await saveTestCase(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'testCaseId')!, body)
  if (!result.ok) throw testCaseFailure(result, 'Test case not found')
  return { changed: result.changed, testCase: result.testCase }
})
