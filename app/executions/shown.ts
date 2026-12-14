// What a run showed and carried, for the person who ran it (what each Console showed, the Value it
// started with, and what it finally handed on): held in this tab's memory only (useState: never
// stored in the browser, never fetched again, gone on reload), and only for the account that ran it.
// It's tied to that account and forgotten as soon as the signed-in account changes or signs out
// (plugins/forget-shown.client.ts), so nobody else using this browser sees it.

export interface ShownStep { stepId: string; data: Record<string, unknown> }
/** A Value, with the exact Definition version it is. */
export interface ShownValue { definition: { id: string; version: number }; data: Record<string, unknown> }
/** What entered the Workflow, and what came out of it (only when it succeeded with one). */
export interface ShownValues { input: ShownValue; output: ShownValue | null }
export interface KeptShown { readonly account: string; readonly shown: readonly ShownStep[]; readonly values?: ShownValues }

const PREFIX = 'execution-shown:'
export const shownKey = (executionId: string) => `${PREFIX}${executionId}`
export const isShownKey = (key: string) => key.startsWith(PREFIX)

/** What a run entered with and handed on, only for the account that ran it; nothing for anyone else (or no one). */
export function valuesFor(kept: KeptShown | null | undefined, account: string | null | undefined): ShownValues | null {
  return kept && account && kept.account === account ? kept.values ?? null : null
}

/** What it showed, only for the account that ran it; nothing for anyone else (or no one). */
export function shownFor(kept: KeptShown | null | undefined, account: string | null | undefined): readonly ShownStep[] | null {
  return kept && account && kept.account === account ? kept.shown : null
}

/**
 * Who started a run, and in which workspace. Its answer (what a Console showed, the way to its record,
 * why it was refused) belongs to that context only: a late answer, arriving after the account changed
 * or signed out, or after the page moved to another workspace, is never shown, kept or followed.
 */
export interface RunContext { readonly account: string; readonly workspace: string }
export function stillCurrent(started: RunContext | null, now: { account: string | null | undefined; workspace: string }): boolean {
  return !!started && !!now.account && started.account === now.account && started.workspace === now.workspace
}

/**
 * Whether a pending run may still present its answer. Matching identities alone can't tell a context
 * that ended and came back (signed out and in again, left the page and returned) from one that never
 * ended, so the page ends its authority whenever its context ends (end()): the account or workspace
 * changes, or the page is left. A run started before that may never present anything, even if the
 * same account and workspace are current again when its answer arrives.
 */
export function runAuthority() {
  let generation = 0
  return {
    end() { generation++ },
    begin(started: RunContext) {
      const at = generation
      return (now: { account: string | null | undefined; workspace: string }) => at === generation && stillCurrent(started, now)
    },
  }
}
