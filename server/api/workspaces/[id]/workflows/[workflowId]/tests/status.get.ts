/**
 * How the Workflow's Test cases stand now, for any member of its workspace: each Test case's latest
 * result and whether it's still current, and whether the latest suite run covers the suite as it is now.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const status = await testStatus(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!)
  if (!status) throw createError({ statusCode: 404, statusMessage: 'Workflow not found', data: { reason: 'not_found' } })
  return status
})
