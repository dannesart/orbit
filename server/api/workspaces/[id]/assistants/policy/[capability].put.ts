/**
 * The owner permits ({ enabled: true }) or stops permitting ({ enabled: false }) a capability to
 * assistants here. Permitting it authorizes nobody; stopping ends every authorization for it.
 * Answers with the workspace's assistants as they now stand.
 */
export default defineEventHandler(async (event) => {
  const runtime = requireAssistantRuntime()
  const account = await requireAccount(event)
  const { enabled } = await readStrictObject(event, ['enabled'] as const)
  if (typeof enabled !== 'boolean') throw createError({ statusCode: 422, statusMessage: 'Send enabled: true or false.', data: { reason: 'invalid_body', field: 'enabled' } })
  const workspaceId = getRouterParam(event, 'id')!
  const result = await setAssistantPolicy(useDb(), account.id, workspaceId, getRouterParam(event, 'capability'), enabled)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getWorkspaceAssistants(useDb(), account.id, workspaceId, runtime.settings.issuer)
})
