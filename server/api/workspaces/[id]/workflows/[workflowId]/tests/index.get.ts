/** A Workflow's Test suite, for any member of its workspace: every Test case as its current revision has it. */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const suite = await listTestCases(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!)
  // Outsiders, other workspaces' Workflows and unknown ids alike: nothing is confirmed.
  if (!suite) throw testCaseFailure({ ok: false, reason: 'not_found' }, 'Workflow not found')
  return suite
})
