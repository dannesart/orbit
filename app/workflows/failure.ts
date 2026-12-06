// What a refused or failed request about a Workflow is said as: the server's own words wherever it
// gave them, otherwise what happened in plain words. Always says that nothing was saved.
import { statusOf } from '../definitions/library'

export function failureWords(error: unknown, what: 'save' | 'create'): string[] {
  const data = (error as { data?: { data?: { problems?: unknown }; statusMessage?: string } } | null)?.data
  const problems = data?.data?.problems
  if (Array.isArray(problems) && problems.length && problems.every((p) => typeof p === 'string')) return problems
  const nothing = what === 'save' ? 'nothing was saved' : 'nothing was made'
  switch (statusOf(error)) {
    case 401: return [`You’ve been signed out, and ${nothing}. Sign in again, then try once more.`]
    case 403: return [data?.statusMessage || `You can’t change this Workflow, and ${nothing}.`]
    case 404: return [what === 'save' ? 'This Workflow can’t be found any more, and nothing was saved.' : 'This workspace can’t be found any more, and nothing was made.']
    default: return [`That didn’t work, and ${nothing}. Please try again.`]
  }
}
