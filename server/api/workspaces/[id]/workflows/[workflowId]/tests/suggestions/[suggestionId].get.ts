/** One of the signed-in person's own Test case suggestions, with its Value, to review in the Test case editor. */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const suggestion = await getTestCaseSuggestion(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'suggestionId')!)
  if (!suggestion) throw createError({ statusCode: 404, statusMessage: 'Suggestion not found', data: { reason: 'not_found' } })
  return suggestion
})
