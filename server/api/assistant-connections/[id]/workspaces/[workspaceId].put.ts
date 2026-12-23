/**
 * Personal settings → Assistants: the signed-in person gives their own connected assistant access to one
 * of their workspaces: every ordinary read the workspace permits, now and later, and private Test case
 * suggestions wherever it permits them, within their own permissions there (the access and its suggestion
 * consent record, made together). Access already in force stays as it was given. Takes no body. Answers
 * with their workspace access as it now stands.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  await requireNoBody(event)
  const result = await allowWorkspace(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workspaceId')!, runtime.settings.issuer)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer)
})
