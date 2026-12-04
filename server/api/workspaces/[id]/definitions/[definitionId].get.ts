/** One of the workspace's Definitions, with every version, for any of its members. */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const definition = await getDefinition(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'definitionId')!)
  // Outsiders, other workspaces' Definitions and unknown ids alike: nothing is confirmed.
  if (!definition) throw createError({ statusCode: 404, statusMessage: 'Definition not found', data: { reason: 'not_found' } })
  return definition
})
