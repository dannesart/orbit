/**
 * How each Transform step in a Workflow's draft stands, for any member: `{ steps }`, each derived from
 * the step's saved Mapping draft, its Mappings and what it has applied (as the step's own Mapping
 * endpoint reads them), with the server's assessment state. For the Designer's canvas.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const result = await getWorkflowMappingSummaries(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!)
  if (!result.ok) throw mappingFailure(result)
  return { steps: result.steps }
})
