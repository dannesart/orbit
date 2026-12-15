/** One of the Workflow's Test cases, for any member of its workspace: its current revision, its Value included. */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const testCase = await getTestCase(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'testCaseId')!)
  // Outsiders, other workspaces' and other Workflows' Test cases, and unknown ids alike: nothing is confirmed.
  if (!testCase) throw testCaseFailure({ ok: false, reason: 'not_found' }, 'Test case not found')
  return testCase
})
