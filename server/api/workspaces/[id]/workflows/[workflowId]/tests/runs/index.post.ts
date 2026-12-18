/**
 * Runs the Workflow's whole Test suite now, for any member of its workspace: every Test case at its
 * current revision, against the Workflow as saved, through the real execution boundary, recorded whole
 * (201): the run, a result for each Test case, and the genuine Execution of each Input the boundary
 * accepted. A refused Input makes no Execution. Nothing is sent and nothing is kept but references,
 * verdicts and reasons. Nothing runs and nothing is recorded when there's nothing to challenge (422).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const result = await runTests(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!)
  if (!result.ok) throw testRunFailure(result, 'Workflow not found')
  setResponseStatus(event, 201)
  return result.run
})
