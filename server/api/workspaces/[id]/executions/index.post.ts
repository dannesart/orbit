/**
 * Runs a Workflow now: exactly `{ workflowId }`. Its saved draft runs, from its Example data along its
 * connections, each Transform step with the Mapping version it has applied; the run is recorded
 * (201). The answer is the record, and what each Console showed (`shown`): that's for the person who
 * ran it, now, and isn't kept. 422 when the Workflow has nothing to run (nothing is recorded).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['workflowId'])
  const workflowId = typeof body.workflowId === 'string' ? body.workflowId : ''
  const result = await startExecution(useDb(), account.id, getRouterParam(event, 'id')!, workflowId)
  if (!result.ok) {
    if (result.reason === 'not_found') throw createError({ statusCode: 404, statusMessage: 'Workflow not found', data: { reason: result.reason } })
    throw createError({ statusCode: 422, statusMessage: result.problems[0]!, data: { reason: result.reason, problems: result.problems } })
  }
  setResponseStatus(event, 201)
  return { execution: result.execution, shown: result.shown }
})
