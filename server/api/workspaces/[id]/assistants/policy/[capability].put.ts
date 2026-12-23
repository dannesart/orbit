/**
 * The owner or a steward permits ({ enabled: true }) or stops permitting ({ enabled: false }) a
 * capability to assistants here. Permitting it lets no assistant in by itself; stopping refuses it from
 * the next access. Neither ends anyone's workspace access. Answers with the workspace's policy as it now
 * stands.
 */
export default defineEventHandler(async (event) => {
  requireAssistantRuntime()
  const account = await requireAccount(event)
  const { enabled } = await readStrictObject(event, ['enabled'] as const)
  if (typeof enabled !== 'boolean') throw createError({ statusCode: 422, statusMessage: 'Send enabled: true or false.', data: { reason: 'invalid_body', field: 'enabled' } })
  const workspaceId = getRouterParam(event, 'id')!
  const result = await setAssistantPolicy(useDb(), account.id, workspaceId, getRouterParam(event, 'capability'), enabled)
  if (!result.ok) throw assistantAuthorityFailure(result)
  return getWorkspaceAssistants(useDb(), account.id, workspaceId)
})
