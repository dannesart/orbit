/** One Test case's results, newest first, each as recorded and with whether it's still current, for any member of its workspace. */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const results = await testCaseResults(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'testCaseId')!)
  if (!results) throw createError({ statusCode: 404, statusMessage: 'Test case not found', data: { reason: 'not_found' } })
  return results
})
