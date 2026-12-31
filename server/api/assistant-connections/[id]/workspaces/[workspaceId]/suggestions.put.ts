/**
 * Personal settings → Assistants, Update access: the signed-in person explicitly extends their assistant's
 * access to one of their workspaces, given earlier for less, to include private suggestions there
 * (Test cases, and changes to Knowledge documents), as access given now includes them (wherever the workspace permits them, within their
 * own permissions). An assistant with no access there is refused (409 'not_taking_part').
 *
 * Body: { terms } naming the terms the person accepted (WORKSPACE_ACCESS_TERMS). Without them (a page loaded
 * before these terms: its suggestions switch sent no body) or with other terms, nothing is granted: 409
 * 'terms_outdated', asking for a refresh. Answers with their workspace access as it now stands.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  const { terms } = await readStrictObjectOrNothing(event, ['terms'] as const)
  const result = await allowSuggestions(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workspaceId')!, runtime.settings.issuer, terms)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer)
})
