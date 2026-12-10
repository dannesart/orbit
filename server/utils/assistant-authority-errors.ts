import { assistantRuntime } from '../assistant/runtime'
import type { AssistantAuthorityFailure } from './assistant-authority'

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
      return createError({ statusCode: 403, statusMessage: 'Only the workspace’s owner can change what assistants may do here.', data: { reason: failure.reason } })
    case 'not_permitted':
      return createError({ statusCode: 403, statusMessage: 'Your own access here doesn’t include this, so your assistant can’t have it.', data: { reason: failure.reason } })
    case 'connection_not_found':
      return createError({ statusCode: 404, statusMessage: 'That assistant isn’t connected to your account.', data: { reason: failure.reason } })
    case 'policy_disabled':
      return createError({ statusCode: 409, statusMessage: 'This workspace doesn’t allow assistants to do this.', data: { reason: failure.reason } })
  }
}

/** The assistant runtime, or 404 while assistant connections are off in this deployment (as every assistant path). */
export function requireAssistantRuntime() {
  const runtime = assistantRuntime()
  if (!runtime) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  return runtime
}
