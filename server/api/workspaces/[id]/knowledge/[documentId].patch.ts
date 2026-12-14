/**
 * Sets a Knowledge document's appearance: exactly `{ appearance }`, an `{ icon, color }` from Orbit's
 * sets or null (the neutral book). Presentation only: no revision is made, and its content and history
 * stay exactly as they were. The owner and stewards may. Answers the document, with `changed`: false
 * when it already looked like that.
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['appearance'])
  const result = await setKnowledgeAppearance(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'documentId')!, body)
  if (!result.ok) throw knowledgeFailure(result, 'Document not found')
  return { changed: result.changed, document: result.document }
})
