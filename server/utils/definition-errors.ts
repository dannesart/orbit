import type { CreateDefinitionResult, CreateVersionResult, UpdateMetadataResult } from './definitions'

type Failure = Exclude<CreateDefinitionResult | CreateVersionResult | UpdateMetadataResult, { ok: true }>

/**
 * How the Definitions endpoints answer when the domain says no: the one mapping from domain results
 * to HTTP for them, as membership-errors.ts is for memberships. Each error carries `data.reason`,
 * the domain's own word, and `data.problems` (in plain words) when the request itself can't be made
 * into a version. A stale draft is a conflict (409, with the `latest` version); a draft exactly like
 * the latest version names it (`version`).
 */
export function definitionFailure(failure: Failure, forbidden = 'Only the owner and stewards can make Definitions here.') {
  switch (failure.reason) {
    case 'not_found':
      // Outsiders and unknown workspaces alike: nothing is confirmed.
      return createError({ statusCode: 404, statusMessage: 'Workspace not found', data: { reason: failure.reason } })
    case 'forbidden':
      return createError({ statusCode: 403, statusMessage: forbidden, data: { reason: failure.reason } })
    case 'invalid_name':
    case 'invalid_fields':
    case 'invalid_metadata':
    case 'invalid_base':
      return createError({ statusCode: 422, statusMessage: failure.problems[0]!, data: { reason: failure.reason, problems: failure.problems } })
    case 'unchanged':
      return createError({ statusCode: 422, statusMessage: failure.problems[0]!, data: { reason: failure.reason, version: failure.version, problems: failure.problems } })
    case 'stale':
      return createError({ statusCode: 409, statusMessage: failure.problems[0]!, data: { reason: failure.reason, latest: failure.latest, problems: failure.problems } })
  }
}
