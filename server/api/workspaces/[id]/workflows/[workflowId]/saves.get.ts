/**
 * A Workflow's Save history, newest first (at most the newest 50; `more` says when there are earlier
 * ones), for any member of its workspace: when each was saved, by whom, what it changed, and their
 * comment. Read only. Outsiders, other workspaces' Workflows and unknown ids are not found.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const history = await listWorkflowSaves(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!)
  if (!history) throw createError({ statusCode: 404, statusMessage: 'Workflow not found', data: { reason: 'not_found' } })
  return history
})
