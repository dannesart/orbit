/**
 * Saves a Workflow's draft: exactly `{ basedOn, name, description, graph }`, all four, where `basedOn`
 * is the revision the draft started from. Answers the Workflow as saved, and `changed`: whether a new
 * revision was made (a draft exactly as saved makes none). A draft started from an earlier revision is
 * refused (409, with the latest) and nothing is saved. Its maker, the owner and stewards may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['basedOn', 'name', 'description', 'graph'])
  const result = await saveWorkflowDraft(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, {
    basedOn: body.basedOn, name: body.name, description: body.description, graph: body.graph,
  })
  if (!result.ok) throw workflowFailure(result, 'Workflow not found')
  return { changed: result.changed, workflow: result.workflow }
})
