/**
 * Runs a Workflow now, with a Value given by hand: exactly `{ workflowId, input: { definition: { id,
 * version }, value } }`, the Value being plain JSON for that exact Definition version (never form
 * state). Its saved draft runs, from its Input along its connections, each Transform step with the
 * Mapping version it has applied; the run is recorded (201). The answer is the record, and what each
 * Console showed (`shown`), and what entered the Workflow and came out of it (`values`: its input, and
 * its output only when it succeeded): all for the person who ran it, now, and none of it is kept.
 *
 * Nothing runs and nothing is recorded when: the Workflow has nothing to run (422 `not_runnable`); the
 * Value was supplied for another Definition version than its Input expects now (409 `stale_contract`,
 * with what it expects); or the boundary refuses the Value (422 `rejected`, with its structured
 * reason: paths and kinds, never the Value).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['workflowId', 'input'])
  const workflowId = typeof body.workflowId === 'string' ? body.workflowId : ''
  const supplied = parseSupplied(body.input)
  if (!supplied) throw createError({ statusCode: 400, statusMessage: 'Send the Value to start with, and the exact Definition version it’s for.' })
  const result = await startExecution(useDb(), account.id, getRouterParam(event, 'id')!, workflowId, { ...supplied, source: 'manual' })
  if (!result.ok) {
    if (result.reason === 'not_found') throw createError({ statusCode: 404, statusMessage: 'Workflow not found', data: { reason: result.reason } })
    if (result.reason === 'stale_contract') {
      throw createError({ statusCode: 409, statusMessage: `This Workflow now starts with ${result.label}.`, data: { reason: result.reason, expected: result.expected } })
    }
    if (result.reason === 'rejected') {
      throw createError({ statusCode: 422, statusMessage: 'That isn’t what its Input expects, so nothing ran.', data: { reason: result.reason, rejection: result.rejection } })
    }
    throw createError({ statusCode: 422, statusMessage: result.problems[0]!, data: { reason: result.reason, problems: result.problems } })
  }
  setResponseStatus(event, 201)
  return { execution: result.execution, shown: result.shown, values: result.values }
})
