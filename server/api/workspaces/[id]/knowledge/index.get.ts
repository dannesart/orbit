/**
 * The workspace's Knowledge Library, for any of its members: every document as its current revision
 * has it, or with `?q=` only those whose current title, description or content contains it (ignoring
 * case), and whether the asking person may write Knowledge here (the owner and stewards).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const library = await listKnowledge(useDb(), account.id, getRouterParam(event, 'id')!, getQuery(event).q)
  // 404 rather than 403 so workspace ids aren't confirmed to non-members.
  if (!library) throw knowledgeFailure({ ok: false, reason: 'not_found' }, 'Workspace not found')
  return library
})
