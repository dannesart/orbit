import type { CreateWorkflowResult, SaveDraftResult } from './workflows'

type Failure = Exclude<CreateWorkflowResult | SaveDraftResult, { ok: true }>

/**
 * How the Workflows endpoints answer when the domain says no, as definition-errors.ts does for
 * Definitions. Each error carries `data.reason`, the domain's own word, and `data.problems` (in plain
 * words) when the request itself can't be saved. A save from an earlier revision is a conflict (409,
 * with the `latest` revision). `notFound` names what wasn't found: the workspace, or the Workflow
 * (outsiders, other workspaces' Workflows and unknown ids alike: nothing is confirmed).
 */
export function workflowFailure(failure: Failure, notFound: 'Workspace not found' | 'Workflow not found') {
  switch (failure.reason) {
    case 'not_found':
      return createError({ statusCode: 404, statusMessage: notFound, data: { reason: failure.reason } })
    case 'forbidden':
      return createError({ statusCode: 403, statusMessage: 'Only its maker, the owner and stewards can change this Workflow.', data: { reason: failure.reason } })
    case 'invalid_workflow':
    case 'invalid_base':
      return createError({ statusCode: 422, statusMessage: failure.problems[0]!, data: { reason: failure.reason, problems: failure.problems } })
    case 'stale':
      return createError({ statusCode: 409, statusMessage: failure.problems[0]!, data: { reason: failure.reason, latest: failure.latest, problems: failure.problems } })
  }
}
