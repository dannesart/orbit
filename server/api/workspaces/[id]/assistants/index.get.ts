/**
 * Workspace Settings → Assistants: the workspace's assistant policy, and whether the signed-in person
 * may change it (server/utils/assistant-authority.ts). Where each person's assistants may take part is
 * theirs to decide, in Personal settings. Members only (404 otherwise); 404 while assistant
 * connections are off in this deployment.
 */
export default defineEventHandler(async (event) => {
  requireAssistantRuntime()
  const account = await requireAccount(event)
  const view = await getWorkspaceAssistants(useDb(), account.id, getRouterParam(event, 'id')!)
  if (!view) throw createError({ statusCode: 404, statusMessage: 'Workspace not found', data: { reason: 'not_found' } })
  return view
})
