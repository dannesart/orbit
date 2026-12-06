/**
 * The workspace's Definitions as building blocks, for any of its members: each with every version's
 * contract, so a reference can be chosen by exact version and shown as it was published. Only this
 * workspace's: another's are never offered, shown or resolved.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const catalogue = await listCatalogue(useDb(), account.id, getRouterParam(event, 'id')!)
  // 404 rather than 403 so workspace ids aren't confirmed to non-members.
  if (!catalogue) throw definitionFailure({ ok: false, reason: 'not_found' })
  return catalogue
})
