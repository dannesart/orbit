/**
 * Applies a Transform step's Mapping draft: exactly `{ basedOn }`, the draft revision to apply. The
 * server assesses that revision itself and applies it only when it's applicable (409 with its
 * assessment otherwise; 409 with the latest when a newer revision was saved). Answers the configuration
 * as applied, with `changed`: false when it was exactly what's applied already (nothing is made).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['basedOn'])
  const result = await applyMapping(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'stepId')!, body)
  if (!result.ok) throw mappingFailure(result)
  return { changed: result.changed, configuration: result.configuration }
})
