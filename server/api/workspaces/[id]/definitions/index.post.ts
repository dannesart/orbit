/**
 * Makes a Definition and its version 1: `{ name, fields }`, and optionally its `description`, `icon`
 * and `color` (Orbit's own identifiers; left out, none and the default appearance). Fields are its
 * first version's properties in Orbit's model. The server issues the identity, the version number and
 * the times; nothing about them is taken from the request. Only the owner and stewards may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['name', 'fields', 'description', 'icon', 'color'])
  const result = await createDefinition(useDb(), account.id, getRouterParam(event, 'id')!, body.name, body.fields, {
    description: body.description, icon: body.icon, color: body.color,
  })
  if (!result.ok) throw definitionFailure(result)
  setResponseStatus(event, 201)
  return result.definition
})
