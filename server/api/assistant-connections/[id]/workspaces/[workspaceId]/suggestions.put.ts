/**
 * Personal settings → Assistants: the signed-in person lets their own assistant, already taking part in
 * one of their workspaces, also suggest Test cases there for them to review, as far as the workspace
 * permits it and their own permissions reach. Takes no body. Answers with their workspace access as it
 * now stands; an assistant that doesn't take part there is refused (409).
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  await requireNoBody(event)
  const result = await allowSuggestions(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workspaceId')!, runtime.settings.issuer)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer)
})
