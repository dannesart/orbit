import { assistantIssuer } from '../../../../../../../assistant/deployment'

/**
 * The signed-in person saves the document's next revision from one of their own suggestions: exactly
 * `{ title, description, content }`, the whole text they ended up with. The revision is theirs, with the assistant
 * recorded, and the suggestion is removed with it (saveKnowledgeSuggestion). The owner and stewards may. Answers the
 * document as saved. Refused (409), with nothing saved, when the document has moved on (`stale`, with the `latest`)
 * or the suggestion isn't waiting any more (`suggestion_gone`, with the `others` that are).
 */
export default defineEventHandler(async (event) => {
  const account = await requireAccount(event)
  const body = await readStrictObject(event, ['title', 'description', 'content'])
  const issuer = assistantIssuer()
  if (!issuer) throw createError({ statusCode: 404, statusMessage: 'Document not found', data: { reason: 'not_found' } })
  const result = await saveKnowledgeSuggestion(useDb(), account.id, getRouterParam(event, 'id')!, getRouterParam(event, 'documentId')!, getRouterParam(event, 'suggestionId')!, issuer, body)
  if (result.ok) return { document: result.document }
  switch (result.reason) {
    case 'stale':
      throw createError({ statusCode: 409, statusMessage: 'This document has changed since the suggestion was made. Nothing was saved.', data: { reason: 'stale', latest: result.latest } })
    case 'suggestion_gone':
      throw createError({ statusCode: 409, statusMessage: 'This suggestion isn’t waiting any more. Nothing was saved.', data: { reason: 'suggestion_gone', others: result.others } })
    case 'unchanged': {
      const words = 'This is the same as the current revision, so there’s nothing to save.'
      throw createError({ statusCode: 422, statusMessage: words, data: { reason: 'unchanged', problems: [words] } })
    }
    default:
      throw knowledgeFailure(result, 'Document not found')
  }
})
