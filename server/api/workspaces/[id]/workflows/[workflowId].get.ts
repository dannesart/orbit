/** One of the workspace's Workflows, with its draft, for any of its members. */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const workflow = await getWorkflow(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!)
  // Outsiders, other workspaces' Workflows and unknown ids alike: nothing is confirmed.
  if (!workflow) throw workflowFailure({ ok: false, reason: 'not_found' }, 'Workflow not found')
  return workflow
})
