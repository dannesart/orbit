/**
 * Makes a Definition and its version 1: exactly `{ name, fields }`, where fields are its first
 * version's properties in Orbit's model. The server issues the identity, the version number and the
 * times; nothing about them is taken from the request. Only the owner and stewards may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['name', 'fields'])
  const result = await createDefinition(useDb(), account.id, getRouterParam(event, 'id')!, body.name, body.fields)
  if (!result.ok) throw definitionFailure(result)
  setResponseStatus(event, 201)
  return result.definition
})
