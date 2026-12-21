/**
 * Personal settings → Assistants: the signed-in person stops their assistant suggesting Test cases in one
 * of their workspaces. It keeps taking part there, and suggestions already waiting stay theirs to review.
 * Takes no body. Answers with their workspace access as it now stands.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  await requireNoBody(event)
  const result = await endSuggestions(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workspaceId')!, runtime.settings.issuer)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer)
})
