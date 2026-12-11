/**
 * Saves a new revision of a Knowledge document: exactly `{ basedOn, title, description, content }`,
 * where `basedOn` is the revision it was edited from. Answers the document as saved, and `changed`:
 * whether a new revision was made (exactly what's current makes none). Edited from an earlier revision
 * than the current one, it's refused (409, with the latest) and nothing is saved. The owner and
 * stewards may.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['basedOn', 'title', 'description', 'content'])
  const result = await saveKnowledgeRevision(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'documentId')!, body)
  if (!result.ok) throw knowledgeFailure(result, 'Document not found')
  return { changed: result.changed, document: result.document }
})
