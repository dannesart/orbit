// Attention's state on the page (docs/domain/attention.md): what's waiting for the person, per workspace, as
// the server last answered, and how it's asked again. Nuxt-free, so it can be tested on its own; the bell and
// Home share one of these through useAttention (app/composables/useAttention.ts).
import type { AttentionView } from '~~/server/utils/attention'

/**
 * What the page knows about one workspace. `loading`: nothing known yet. `ready`: the server's answer, `view`.
 * `failed`: the last question got no answer: unknown, never shown as nothing waiting.
 */
export type AttentionEntry =
  | { status: 'loading'; view: null }
  | { status: 'ready'; view: AttentionView }
  | { status: 'failed'; view: null }

/**
 * Why it's asked again:
 * - `arrive`: the workspace was entered;
 * - `open`: the panel was opened (from the bell or Home);
 * - `return`: the tab came back into view or focus (from an assistant, say);
 * - `resolved`: a suggestion was added to its suite or dismissed, or found already gone;
 * - `retry`: the person asked to try again.
 * Only `return` may be merged with a question asked a moment earlier (focus and visibility arrive together,
 * and that question already sees what's there now). Every other reason always asks again.
 */
export type AttentionReason = 'arrive' | 'open' | 'return' | 'resolved' | 'retry'

/** A `return` within this long after a question was asked is answered by that question. */
export const RETURN_MERGE_MS = 1500

const UNKNOWN: AttentionEntry = { status: 'loading', view: null }

export function createAttention({ state, fetch, now = Date.now }: {
  /** Per workspace: shared, and carried from the server render into the page (useState). */
  state: Record<string, AttentionEntry>
  fetch: (workspaceId: string) => Promise<AttentionView>
  now?: () => number
}) {
  let asked = 0
  const newest = new Map<string, { id: number; at: number }>() // per workspace: the newest question asked

  /** What's known about `workspaceId`: only ever its own answers. */
  const entry = (workspaceId: string): AttentionEntry => state[workspaceId] ?? UNKNOWN

  /**
   * Asks again for `workspaceId`. The newest question's answer decides: an older one arriving later is
   * dropped, so nothing asked before an important moment (opening, resolving) can stand in for it. An answer
   * about another workspace is never taken. A failure makes it unknown, not empty. Never throws.
   */
  async function refresh(workspaceId: string, reason: AttentionReason): Promise<void> {
    const last = newest.get(workspaceId)
    if (reason === 'return' && last && now() - last.at < RETURN_MERGE_MS) return
    const mine = { id: ++asked, at: now() }
    newest.set(workspaceId, mine)
    if (!state[workspaceId]) state[workspaceId] = { status: 'loading', view: null }
    let answer: AttentionEntry
    try {
      const view = await fetch(workspaceId)
      answer = view?.workspaceId === workspaceId ? { status: 'ready', view } : { status: 'failed', view: null }
    } catch {
      answer = { status: 'failed', view: null }
    }
    if (newest.get(workspaceId)?.id === mine.id) state[workspaceId] = answer
  }

  /**
   * No longer waits for what was asked about `workspaceId`: its answer, should it still come, is dropped, and
   * what's known stays as it is until it's asked again. For the server's render, which moves on without a slow
   * answer: what it has rendered is what it sends, and the page asks again itself.
   */
  function stopWaiting(workspaceId: string): void {
    const last = newest.get(workspaceId)
    if (last) newest.set(workspaceId, { id: ++asked, at: last.at })
  }

  return { entry, refresh, stopWaiting }
}

export type Attention = ReturnType<typeof createAttention>
