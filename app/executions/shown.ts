// What a Console showed, for the person who ran it: held in this tab's memory only (useState: never
// stored in the browser, never fetched again, gone on reload), and only for the account that ran it.
// It's tied to that account and forgotten as soon as the signed-in account changes or signs out
// (plugins/forget-shown.client.ts), so nobody else using this browser sees it.

export interface ShownStep { stepId: string; data: Record<string, unknown> }
export interface KeptShown { readonly account: string; readonly shown: readonly ShownStep[] }

const PREFIX = 'execution-shown:'
export const shownKey = (executionId: string) => `${PREFIX}${executionId}`
export const isShownKey = (key: string) => key.startsWith(PREFIX)

/** What it showed, only for the account that ran it; nothing for anyone else (or no one). */
export function shownFor(kept: KeptShown | null | undefined, account: string | null | undefined): readonly ShownStep[] | null {
  return kept && account && kept.account === account ? kept.shown : null
}
