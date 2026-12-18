// Running Test cases from a page (Mission 9.3.3): the whole suite, or one Test case at its saved revision,
// once at a time, with the answer said as it is (words.ts, runFailureOf). The answer is only ever shown to
// whoever started it, here (runAuthority, as a manual run's is): a change of account or workspace, or
// leaving the page, ends that for good. A run is recorded whole or not at all, so after any answer,
// including none, what Orbit recorded is read again (readAgain), and the run is over for the person only
// once that's done: running holds from the click until the result is there to see, never a gap between.
import type { TestCaseResult, TestRunView } from '~~/server/utils/testRuns'
import { runAuthority } from '~/executions/shown'
import { executionsKey } from '~/executions/words'
import { type RunFailure, runFailureOf } from './words'

export type RunAnswer = { kind: 'ran'; run: TestRunView } | RunFailure

/**
 * One Test case's results, as its page read them (with the Test case itself, so the page opens whole):
 * newest first, or null when they couldn't be read (`failed`); `refresh` reads them again.
 */
export interface ResultsHistory { results: TestCaseResult[] | null; failed: boolean; refresh: () => Promise<void> }

export function useTestRunner(workspaceId: Ref<string>, workflowId: Ref<string>) {
  const account = useAccount()
  const authority = runAuthority()
  onBeforeUnmount(() => authority.end())
  watch([() => account.value?.email, workspaceId], () => authority.end())
  const running = ref(false)
  const answer = shallowRef<RunAnswer | null>(null)

  /**
   * Runs the whole suite, or only `testCaseId`, then reads what was recorded again (`readAgain`) before
   * it's over; null when nothing may be said here (or it was already running).
   */
  async function run(testCaseId: string | undefined, readAgain: () => Promise<unknown>): Promise<RunAnswer | null> {
    if (running.value || !account.value) return null
    const started = { account: account.value.email, workspace: workspaceId.value }
    const mayPresent = authority.begin(started)
    const present = () => mayPresent({ account: account.value?.email, workspace: workspaceId.value })
    running.value = true
    answer.value = null
    try {
      let said: RunAnswer
      try {
        const path = `/api/workspaces/${started.workspace}/workflows/${workflowId.value}/tests/${testCaseId ? `${testCaseId}/runs` : 'runs'}`
        said = { kind: 'ran', run: await $fetch<TestRunView>(path, { method: 'POST' }) }
      } catch (e) {
        said = runFailureOf(e)
      }
      // Its Executions (one for each Input the boundary accepted) are listed afresh wherever they're shown.
      clearNuxtData(executionsKey(started.workspace))
      if (!present()) return null
      if (said.kind === 'signed_out') {
        account.value = null
      } else {
        // What was recorded (or perhaps recorded) is read again before the run is over: the result and the
        // end of running arrive together.
        try {
          await readAgain()
        } catch {
          // The page says what it couldn't read (its own fetch's error); the run's answer still stands.
        }
        if (!present()) return null
      }
      answer.value = said
      return said
    } finally {
      running.value = false
    }
  }
  function forget() { answer.value = null }
  return { running, answer, run, forget }
}
