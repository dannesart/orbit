/**
 * What changed between two revisions of one of the workspace's Knowledge documents, for any of its members:
 * `?revision=5&compare=4`, in either order (compareKnowledgeRevisions). It only reads.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const query = getQuery(event)
  const asked = (value: unknown) => (typeof value === 'string' && /^[1-9]\d{0,8}$/.test(value) ? Number(value) : null)
  const revision = asked(query.revision)
  const compare = asked(query.compare)
  if (revision === null || compare === null || revision === compare) throw createError({ statusCode: 400, statusMessage: 'Name two different revisions to compare.' })
  const comparison = await compareKnowledgeRevisions(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'documentId')!, revision, compare)
  // Outsiders, other workspaces' documents, unknown ids and revisions that don't exist alike: nothing is confirmed.
  if (!comparison) throw knowledgeFailure({ ok: false, reason: 'not_found' }, 'Document not found')
  return comparison
})
