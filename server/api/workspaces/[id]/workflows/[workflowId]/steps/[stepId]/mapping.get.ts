/**
 * A Transform step's Mapping, for any member: its draft, its Mappings and their versions, what the step
 * has applied, and the server's assessment of the draft.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const result = await getTransformConfiguration(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'stepId')!)
  if (!result.ok) throw mappingFailure(result)
  return result.configuration
})
