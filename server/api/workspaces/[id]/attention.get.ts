/**
 * Attention: what's waiting for the signed-in person in this workspace, worked out afresh (readAttention):
 * their own Test case suggestions, by Workflow, newest first. Private to them; members only (404 otherwise,
 * as for the workspace itself). Never cached (/api/workspaces/** is no-store).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const view = await readAttention(useDb(), account.id, getRouterParam(event, 'id')!)
  if (!view) throw createError({ statusCode: 404, statusMessage: 'Workspace not found' })
  return view
})
