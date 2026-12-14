/**
 * This workspace's Workflow runs, newest first, for any member: what ran, how it ended, who started it
 * and when. Never the information a run used or made (none is kept).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const result = await listExecutions(useDb(), account.id, getRouterParam(event, 'id')!)
  if (!result) throw createError({ statusCode: 404, statusMessage: 'Workspace not found' })
  return result
})
