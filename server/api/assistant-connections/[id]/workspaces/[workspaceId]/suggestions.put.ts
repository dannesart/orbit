/**
 * Personal settings → Assistants, Update access: the signed-in person explicitly extends their assistant's
 * access to one of their workspaces, given earlier for reading only, to include private Test case
 * suggestions there, as access given now includes them (wherever the workspace permits them, within their
 * own permissions). Takes no body. Answers with their workspace access as it now stands; an assistant with
 * no access there is refused (409).
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  await requireNoBody(event)
  const result = await allowSuggestions(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workspaceId')!, runtime.settings.issuer)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer)
})
