/**
 * Makes a Test case for the Workflow with its first revision: `{ name, input: { definition, value },
 * expectation }`, read exactly (nothing ambiguous in its Value is read silently). The server issues the
 * identity, the revision (1) and the times. Whoever may change the Workflow's draft may; the Workflow
 * itself is never written.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readExactObject(event, ['name', 'input', 'expectation'], TEST_CASE_BODY_BOUNDS)
  const result = await createTestCase(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, body)
  if (!result.ok) throw testCaseFailure(result, 'Workflow not found')
  setResponseStatus(event, 201)
  return result.testCase
})
