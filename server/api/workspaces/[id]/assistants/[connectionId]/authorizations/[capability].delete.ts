/**
 * The signed-in person revokes their assistant's authorization for a capability here. Only that
 * ends: the assistant stays connected, and other workspaces are untouched. Takes no body. Answers
 * with the workspace's assistants as they now stand.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  await requireNoBody(event)
  const workspaceId = getRouterParam(event, 'id')!
  const result = await revokeAssistant(useDb(), account.id, workspaceId, getRouterParam(event, 'connectionId')!, getRouterParam(event, 'capability'))
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getWorkspaceAssistants(useDb(), account.id, workspaceId, runtime.settings.issuer)
})
