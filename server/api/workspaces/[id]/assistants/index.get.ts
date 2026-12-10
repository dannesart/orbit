/**
 * Workspace Settings → Assistants: the workspace's assistant policy, and the signed-in person's own
 * connected assistants with what each may do here (server/utils/assistant-authority.ts). Members
 * only (404 otherwise); 404 while assistant connections are off in this deployment.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  const view = await getWorkspaceAssistants(useDb(), account.id, getRouterParam(event, 'id')!, runtime.settings.issuer)
  if (!view) throw createError({ statusCode: 404, statusMessage: 'Workspace not found', data: { reason: 'not_found' } })
  return view
})
