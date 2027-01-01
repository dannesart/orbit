import { assistantIssuer } from '../../../../../../assistant/deployment'

/**
 * One of the signed-in person's own Knowledge suggestions, to review, with the revision it was prepared from. One
 * that isn't waiting any more, was never theirs, or was made in another deployment is 404; to a member, with
 * `data.others`: which of their own do wait for this document (so a replaced one can lead to its replacement).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const issuer = assistantIssuer()
  const found = issuer && await getKnowledgeSuggestion(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'documentId')!, getRouterParam(event, 'suggestionId')!, issuer)
  if (!found) throw createError({ statusCode: 404, statusMessage: 'Document not found', data: { reason: 'not_found' } })
  if (!found.suggestion) throw createError({ statusCode: 404, statusMessage: 'Suggestion not found', data: { reason: 'suggestion_gone', others: found.others } })
  return found.suggestion
})
