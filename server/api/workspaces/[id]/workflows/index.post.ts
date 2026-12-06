/**
 * Makes a Workflow and its draft: `{ name }`, and optionally its `description`. Its draft starts at
 * revision 1 with an empty graph. The server issues the identity, the revision and the times; nothing
 * about them is taken from the request. Any member may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['name', 'description'])
  const result = await createWorkflow(useDb(), account.id, getRouterParam(event, 'id')!, { name: body.name, description: body.description })
  if (!result.ok) throw workflowFailure(result, 'Workspace not found')
  setResponseStatus(event, 201)
  return result.workflow
})
