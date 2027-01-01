import { assistantIssuer } from '../../../../../../assistant/deployment'

/**
 * The signed-in person dismisses one of their own Knowledge suggestions: it's removed for good, and nothing in
 * Knowledge changes. Takes no body. One that isn't waiting any more, or not theirs, is 404.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  await requireNoBody(event)
  const issuer = assistantIssuer()
  const result = issuer && await dismissKnowledgeSuggestion(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'documentId')!, getRouterParam(event, 'suggestionId')!, issuer)
  if (!result || !result.ok) throw createError({ statusCode: 404, statusMessage: 'Suggestion not found', data: { reason: 'not_found' } })
  setResponseStatus(event, 204)
  return null
})
