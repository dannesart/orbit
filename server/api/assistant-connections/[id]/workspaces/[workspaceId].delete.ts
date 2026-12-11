/**
 * Personal settings → Assistants: the signed-in person ends their assistant's participation in one of
 * their workspaces: all of its access there ends. The assistant stays connected, and other workspaces
 * are untouched. Takes no body. Answers with their workspace access as it now stands.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  await requireNoBody(event)
  const result = await endWorkspace(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workspaceId')!, runtime.settings.issuer)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer)
})
