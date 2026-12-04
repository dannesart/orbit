/**
 * The workspace's Definitions Library, for any of its members: every Definition with its latest
 * version, and whether the asking person may make more (the owner and stewards).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const library = await listDefinitions(useDb(), account.id, getRouterParam(event, 'id')!)
  // 404 rather than 403 so workspace ids aren't confirmed to non-members.
  if (!library) throw definitionFailure({ ok: false, reason: 'not_found' })
  return library
})
