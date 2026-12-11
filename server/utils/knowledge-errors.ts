import type { CreateKnowledgeResult, SaveKnowledgeResult } from './knowledge'

type Failure = Exclude<CreateKnowledgeResult | SaveKnowledgeResult, { ok: true }>

/**
 * How the Knowledge endpoints answer when the domain says no, as workflow-errors.ts does for Workflows.
 * Each error carries `data.reason`, the domain's own word, and `data.problems` (in plain words) when
 * the request itself can't be saved. A save from an earlier revision is a conflict (409, with the
 * `latest` revision). `notFound` names what wasn't found: the workspace, or the document (outsiders,
 * other workspaces' documents and unknown ids alike: nothing is confirmed).
 */
export function knowledgeFailure(failure: Failure, notFound: 'Workspace not found' | 'Document not found') {
  switch (failure.reason) {
    case 'not_found':
      return createError({ statusCode: 404, statusMessage: notFound, data: { reason: failure.reason } })
    case 'forbidden':
      return createError({ statusCode: 403, statusMessage: 'Only the owner and stewards can write Knowledge here.', data: { reason: failure.reason } })
    case 'invalid_document':
    case 'invalid_base':
      return createError({ statusCode: 422, statusMessage: failure.problems[0]!, data: { reason: failure.reason, problems: failure.problems } })
    case 'stale':
      return createError({ statusCode: 409, statusMessage: failure.problems[0]!, data: { reason: failure.reason, latest: failure.latest, problems: failure.problems } })
  }
}
