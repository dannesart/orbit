/**
 * Makes a Definition's next version: exactly `{ basedOn, fields }`, where `basedOn` is the version
 * the draft started from and `fields` the next version's properties in Orbit's model. The server
 * decides the number (the latest + 1), the name and the times; nothing about them is taken from the
 * request. Only the owner and stewards may. A draft from an older version than the latest is refused
 * (409, `stale`), never published onto it; one exactly like an existing version too (422, `unchanged`).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['basedOn', 'fields'])
  const result = await createDefinitionVersion(
    useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'definitionId')!, body.basedOn, body.fields,
  )
  if (!result.ok) {
    // Outsiders, other workspaces' Definitions and unknown ids alike: nothing is confirmed.
    if (result.reason === 'not_found') throw createError({ statusCode: 404, statusMessage: 'Definition not found', data: { reason: 'not_found' } })
    throw definitionFailure(result, 'Only the owner and stewards can make new versions here.')
  }
  setResponseStatus(event, 201)
  return result.definition
})
