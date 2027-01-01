/**
 * The terms a person accepts when they give one of their assistants access to a workspace, or update access given
 * earlier for reading only (Personal settings → Assistants): every ordinary read the workspace permits, now and
 * later, and two kinds of private suggestion wherever it permits them, within their own permissions: Test cases,
 * and changes to existing Knowledge documents
 * (docs/domain/assistant-authority.md). Shown to them in those words (app/utils/assistantConnections.ts).
 *
 * Every request that grants access names these terms ({ terms: WORKSPACE_ACCESS_TERMS }), and the server grants
 * only under the terms it offers now (server/utils/assistant-authority.ts). A request naming none was sent by a
 * page loaded before these terms (it promised reading only), and one naming others by a page loaded before they
 * changed: either is refused, granting nothing, and asked to refresh. Never read as consent to more than the
 * person was shown. Terms that change get a new value here, never the same one with new meaning.
 */
export const WORKSPACE_ACCESS_TERMS = 'reads-test-case-and-knowledge-suggestions' as const
