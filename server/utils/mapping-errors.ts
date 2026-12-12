import type { ApplyMappingResult, SaveMappingDraftResult } from './mappings'

type Failure = Exclude<SaveMappingDraftResult | ApplyMappingResult, { ok: true }> | { ok: false; reason: 'not_found' | 'step_not_found' | 'not_configurable' }

/**
 * How the Mapping endpoints answer when the domain says no, as workflow-errors.ts does for Workflows.
 * Each error carries `data.reason`, the domain's own word, and `data.problems` in plain words where the
 * request itself can't be kept. A stale save or Apply is a conflict (409, with the `latest` revision);
 * a draft the server assesses as not applicable is 409 too, with its whole assessment. Outsiders, other
 * workspaces' Workflows and unknown ids alike are 404: nothing is confirmed.
 */
export function mappingFailure(failure: Failure) {
  switch (failure.reason) {
    case 'not_found':
      return createError({ statusCode: 404, statusMessage: 'Workflow not found', data: { reason: failure.reason } })
    case 'step_not_found':
      return createError({ statusCode: 404, statusMessage: 'This step isn’t in the Workflow’s draft.', data: { reason: failure.reason } })
    case 'not_configurable':
      return createError({ statusCode: 422, statusMessage: 'This step’s Feature version isn’t configured by a Mapping.', data: { reason: failure.reason } })
    case 'forbidden':
      return createError({ statusCode: 403, statusMessage: 'Only the Workflow’s maker, the owner and stewards can change this step.', data: { reason: failure.reason } })
    case 'invalid_draft':
    case 'invalid_base':
      return createError({ statusCode: 422, statusMessage: failure.problems[0]!, data: { reason: failure.reason, problems: failure.problems } })
    case 'stale':
      return createError({ statusCode: 409, statusMessage: failure.problems[0]!, data: { reason: failure.reason, latest: failure.latest, problems: failure.problems } })
    case 'not_applicable':
      return createError({
        statusCode: 409,
        statusMessage: 'This Mapping can’t be applied yet.',
        data: { reason: failure.reason, state: failure.assessment.state, assessment: failure.assessment, problems: failure.problems },
      })
  }
}
