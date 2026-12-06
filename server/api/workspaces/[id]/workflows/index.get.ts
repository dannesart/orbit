/**
 * The workspace's Workflows Library, for any of its members: every Workflow as its draft has it, and
 * whether the asking person may make more (every member may).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const library = await listWorkflows(useDb(), account.id, getRouterParam(event, 'id')!)
  // 404 rather than 403 so workspace ids aren't confirmed to non-members.
  if (!library) throw workflowFailure({ ok: false, reason: 'not_found' }, 'Workspace not found')
  return library
})
