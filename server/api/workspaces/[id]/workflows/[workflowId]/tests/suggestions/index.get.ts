/**
 * The signed-in person's own Test case suggestions waiting in a Workflow, oldest first: what each would
 * test, give and expect (never its Value: see one), which assistant suggested it and when, and whether the
 * Workflow's Input has changed since. Private: nobody else's are ever listed. Not Test cases: not in the
 * suite, never run.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const list = await listTestCaseSuggestions(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!)
  if (!list) throw createError({ statusCode: 404, statusMessage: 'Workflow not found' })
  return list
})
