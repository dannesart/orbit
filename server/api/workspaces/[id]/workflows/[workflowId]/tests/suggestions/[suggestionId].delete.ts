/**
 * The signed-in person dismisses one of their own Test case suggestions: it's removed for good, and nothing
 * in the suite changes. Takes no body. One that isn't waiting any more (added, dismissed, or not theirs) is 404.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  await requireNoBody(event)
  const result = await dismissTestCaseSuggestion(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'suggestionId')!)
  if (!result.ok) throw createError({ statusCode: 404, statusMessage: 'Suggestion not found', data: { reason: 'not_found' } })
  setResponseStatus(event, 204)
  return null
})
