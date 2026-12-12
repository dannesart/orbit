/**
 * Saves a Transform step's Mapping draft: exactly `{ basedOn, input, output, properties, aside }`.
 * `basedOn` is the draft revision it started from, or null for the step's first. `input` and `output`
 * are exact Definition versions of this workspace (`{ id, version }`), or null while not chosen. A draft
 * may be unfinished. Answers the configuration as saved, with `changed`: whether a new revision was made.
 * A save from an earlier revision is refused (409, with the latest). As for the Workflow's draft: its
 * maker, the owner and stewards may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['basedOn', 'input', 'output', 'properties', 'aside'])
  const result = await saveMappingDraft(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'workflowId')!, getRouterParam(event, 'stepId')!, body)
  if (!result.ok) throw mappingFailure(result)
  return { changed: result.changed, configuration: result.configuration }
})
