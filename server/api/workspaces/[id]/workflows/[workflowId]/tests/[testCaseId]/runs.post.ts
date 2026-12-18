/**
 * Runs one Test case now, at its current revision, for any member of its workspace, as a run of its own
 * with exactly one result (201): through the real execution boundary, against the Workflow as saved.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const result = await runTests(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'testCaseId')!)
  if (!result.ok) throw testRunFailure(result, 'Test case not found')
  setResponseStatus(event, 201)
  return result.run
})
