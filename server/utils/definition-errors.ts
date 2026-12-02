import type { CreateDefinitionResult } from './definitions'

/**
 * How the Definitions endpoints answer when the domain says no: the one mapping from domain results
 * to HTTP for them, as membership-errors.ts is for memberships. Each error carries `data.reason`,
 * the domain's own word, and `data.problems` (in plain words) when the Definition itself isn't sound.
 */
export function definitionFailure(failure: Exclude<CreateDefinitionResult, { ok: true }>) {
  switch (failure.reason) {
    case 'not_found':
      // Outsiders and unknown workspaces alike: nothing is confirmed.
      return createError({ statusCode: 404, statusMessage: 'Workspace not found', data: { reason: failure.reason } })
    case 'forbidden':
      return createError({ statusCode: 403, statusMessage: 'Only the owner and stewards can make Definitions here.', data: { reason: failure.reason } })
    case 'invalid_name':
    case 'invalid_fields':
      return createError({ statusCode: 422, statusMessage: failure.problems[0]!, data: { reason: failure.reason, problems: failure.problems } })
  }
}
