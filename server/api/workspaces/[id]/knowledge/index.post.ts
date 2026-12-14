/**
 * Makes a Knowledge document with its first revision: `{ title }`, and optionally its `description`,
 * its `appearance` ({ icon, color } or null)
 * and Markdown `content`. The server issues the identity, the revision (1) and the times; nothing
 * about them is taken from the request. The owner and stewards may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['title', 'description', 'content', 'appearance'])
  const result = await createKnowledgeDocument(useDb(), account.id, getRouterParam(event, 'id')!, body)
  if (!result.ok) throw knowledgeFailure(result, 'Workspace not found')
  setResponseStatus(event, 201)
  return result.document
})
