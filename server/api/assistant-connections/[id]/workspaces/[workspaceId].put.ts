/**
 * Personal settings → Assistants: the signed-in person gives their own connected assistant access to one
 * of their workspaces: every ordinary read the workspace permits, now and later, and private suggestions
 * (Test cases, and changes to Knowledge documents) wherever it permits them, within their own permissions there
 * (the access and its suggestion consent records, made together). Access already in force stays as it was given.
 *
 * Body: { terms } naming the terms the person accepted (WORKSPACE_ACCESS_TERMS). Without them (a page loaded
 * before these terms sends no body: it promised reading only) or with other terms, nothing is granted: 409
 * 'terms_outdated', asking for a refresh. Answers with their workspace access as it now stands.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  const { terms } = await readStrictObjectOrNothing(event, ['terms'] as const)
  const result = await allowWorkspace(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workspaceId')!, runtime.settings.issuer, terms)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer)
})
