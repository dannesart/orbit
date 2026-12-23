import { assistantRuntime } from '../assistant/runtime'
import type { AssistantAuthorityFailure } from './assistant-authority'

/** What a grant from a page loaded before the terms offered now is told: nothing changed; refresh, then decide. */
export const TERMS_OUTDATED = 'What workspace access covers has changed since this page was opened. Nothing was changed. Refresh the page to see what it covers now, then decide again.'

/**
 * How the workspace assistant endpoints answer when the domain says no: the one mapping from domain
 * results to HTTP for them. Each error carries `data.reason`, the domain's own word. What is allowed
 * is decided in the domain (authority.ts, assistant-authority.ts); this only reports it.
 */
export function assistantAuthorityFailure(failure: AssistantAuthorityFailure) {
  switch (failure.reason) {
    case 'not_found':
      // Outsiders and unknown workspaces alike: nothing is confirmed.
      return createError({ statusCode: 404, statusMessage: 'Workspace not found', data: { reason: failure.reason } })
    case 'invalid_capability':
      return createError({ statusCode: 422, statusMessage: 'That isn’t something an assistant can be allowed to do here.', data: { reason: failure.reason } })
    case 'forbidden':
      return createError({ statusCode: 403, statusMessage: 'Only the workspace’s owner and stewards can change what assistants may do here.', data: { reason: failure.reason } })
    case 'connection_not_found':
      return createError({ statusCode: 404, statusMessage: 'That assistant isn’t connected to your account.', data: { reason: failure.reason } })
    case 'not_taking_part':
      return createError({ statusCode: 409, statusMessage: 'Let it take part in this workspace first.', data: { reason: failure.reason } })
    case 'terms_outdated':
      // A page loaded before the terms offered now (or naming none): nothing was granted, and it can't be until
      // the person sees what access covers now.
      return createError({ statusCode: 409, statusMessage: TERMS_OUTDATED, data: { reason: failure.reason } })
  }
}

/** The assistant runtime, or 404 while assistant connections are off in this deployment (as every assistant path). */
export function requireAssistantRuntime() {
  const runtime = assistantRuntime()
  if (!runtime) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  return runtime
}
