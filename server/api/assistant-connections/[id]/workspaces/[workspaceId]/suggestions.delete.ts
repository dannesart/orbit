/**
 * Revocation from a Personal settings page loaded before suggestions became part of workspace access (its
 * "Suggest Test cases" switch, turned off): honoured, as revocation always is. The suggestion consent records
 * of that access end, the Knowledge one included; the access stays, for reading only, and suggestions already waiting stay the person's
 * to review (endSuggestions). Today's page doesn't send it: it offers turning the workspace off, and Update
 * access to include suggestions again. Takes no body. Answers with their workspace access as it now stands.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  await requireNoBody(event)
  const result = await endSuggestions(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workspaceId')!, runtime.settings.issuer)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer)
})
