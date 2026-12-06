/**
 * Changes a Definition's metadata: exactly `{ name, description, icon, color }`, all four. Metadata
 * only: no version is made, and nothing about any version, reference or dependency changes. Only the
 * owner and stewards may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['name', 'description', 'icon', 'color'])
  const result = await updateDefinitionMetadata(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'definitionId')!, {
    name: body.name, description: body.description, icon: body.icon, color: body.color,
  })
  if (!result.ok) {
    // Outsiders, other workspaces' Definitions and unknown ids alike: nothing is confirmed.
    if (result.reason === 'not_found') throw createError({ statusCode: 404, statusMessage: 'Definition not found', data: { reason: 'not_found' } })
    throw definitionFailure(result, 'Only the owner and stewards can change Definitions here.')
  }
  return result.definition
})
