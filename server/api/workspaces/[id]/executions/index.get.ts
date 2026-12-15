/**
 * This workspace's Workflow runs, newest first, for any member: what ran, how it ended, who started it
 * and when. Never the information a run used or made (none is kept). `?workflow=<id>`: only that
 * Workflow's runs (its overview's history); an id that isn't one is refused (400).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const { workflow } = getQuery(event)
  if (workflow !== undefined && (typeof workflow !== 'string' || !isOrbitId(workflow))) {
    throw createError({ statusCode: 400, statusMessage: 'Say which Workflow by its id.' })
  }
  const result = await listExecutions(useDb(), account.id, getRouterParam(event, 'id')!, workflow)
  if (!result) throw createError({ statusCode: 404, statusMessage: 'Workspace not found' })
  return result
})
