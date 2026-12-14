/**
 * One run, as recorded, for any member of its workspace: what ran (the frozen composition) and what
 * happened at each step (the evidence). Never the information it used or made: none is kept.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const execution = await getExecution(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'executionId')!)
  if (!execution) throw createError({ statusCode: 404, statusMessage: 'Execution not found' })
  return { execution }
})
