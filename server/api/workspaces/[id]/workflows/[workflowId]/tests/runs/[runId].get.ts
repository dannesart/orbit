/** One Test run of the Workflow, as recorded, for any member of its workspace: its results, in order. */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const run = await getTestRun(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'runId')!)
  // Outsiders, other workspaces' and other Workflows' runs, and unknown ids alike: nothing is confirmed.
  if (!run) throw createError({ statusCode: 404, statusMessage: 'Test run not found', data: { reason: 'not_found' } })
  return run
})
