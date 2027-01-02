/**
 * Saves a Workflow's draft: exactly `{ basedOn, name, description, graph }`, all four, where `basedOn`
 * is the revision the draft started from, and optionally a `comment`, kept with it in its Save history. Answers the Workflow as saved, and `changed`: whether a new
 * revision was made (a draft exactly as saved makes none), and `appliedMeanwhile`: the Mapping versions
 * others applied since, which it keeps. A draft whose design was saved since is refused (409, with the
 * latest), as is one that would discard a Mapping someone else applied since, and nothing is saved. Its maker, the owner and stewards may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['basedOn', 'name', 'description', 'graph', 'comment'])
  const result = await saveWorkflowDraft(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, {
    basedOn: body.basedOn, name: body.name, description: body.description, graph: body.graph, comment: body.comment,
  })
  if (!result.ok) throw workflowFailure(result, 'Workflow not found')
  return { changed: result.changed, workflow: result.workflow, appliedMeanwhile: result.appliedMeanwhile }
})
