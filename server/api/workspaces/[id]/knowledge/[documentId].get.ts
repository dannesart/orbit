/**
 * One of the workspace's Knowledge documents, for any of its members: its current revision, the one
 * asked for with `?revision=n` (`shown`, null when there's no such revision), and its whole history.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const asked = getQuery(event).revision
  const revision = typeof asked === 'string' && /^[1-9]\d{0,8}$/.test(asked) ? Number(asked) : null
  const document = await getKnowledgeDocument(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'documentId')!, revision)
  // Outsiders, other workspaces' documents and unknown ids alike: nothing is confirmed.
  if (!document) throw knowledgeFailure({ ok: false, reason: 'not_found' }, 'Document not found')
  return document
})
