/**
 * The signed-in person authorizes their own connected assistant for a capability here. Needs their
 * membership, their own permission for it, and the workspace permitting it. Takes no body. Answers
 * with the workspace's assistants as they now stand.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  await requireNoBody(event)
  const workspaceId = getRouterParam(event, 'id')!
  const result = await authorizeAssistant(useDb(), account.id, workspaceId, getRouterParam(event, 'connectionId')!, getRouterParam(event, 'capability'), runtime.settings.issuer)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getWorkspaceAssistants(useDb(), account.id, workspaceId, runtime.settings.issuer)
})
