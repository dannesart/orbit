// Running Test cases from a page (Mission 9.3.3): the whole suite, or one Test case at its saved revision,
// once at a time, with the answer said as it is (words.ts, runFailureOf). The answer is only ever shown to
// whoever started it, here (runAuthority, as a manual run's is): a change of account or workspace, or
// leaving the page, ends that for good. A run is recorded whole or not at all, so after any answer,
// including none, what Orbit recorded is read again by the page.
import type { TestRunView } from '~~/server/utils/testRuns'
import { runAuthority } from '~/executions/shown'
import { executionsKey } from '~/executions/words'
import { type RunFailure, runFailureOf } from './words'

export type RunAnswer = { kind: 'ran'; run: TestRunView } | RunFailure

export function useTestRunner(workspaceId: Ref<string>, workflowId: Ref<string>) {
  const account = useAccount()
  const authority = runAuthority()
  onBeforeUnmount(() => authority.end())
  watch([() => account.value?.email, workspaceId], () => authority.end())
  const running = ref(false)
  const answer = shallowRef<RunAnswer | null>(null)

  /** Runs the whole suite, or only `testCaseId`; null when nothing may be said here (or it was already running). */
  async function run(testCaseId?: string): Promise<RunAnswer | null> {
    if (running.value || !account.value) return null
    const started = { account: account.value.email, workspace: workspaceId.value }
    const mayPresent = authority.begin(started)
    running.value = true
    answer.value = null
    let said: RunAnswer
    try {
      const path = `/api/workspaces/${started.workspace}/workflows/${workflowId.value}/tests/${testCaseId ? `${testCaseId}/runs` : 'runs'}`
      said = { kind: 'ran', run: await $fetch<TestRunView>(path, { method: 'POST' }) }
    } catch (e) {
      said = runFailureOf(e)
    } finally {
      running.value = false
    }
    // Its Executions (one for each Input the boundary accepted) are listed afresh wherever they're shown.
    clearNuxtData(executionsKey(started.workspace))
    if (!mayPresent({ account: account.value?.email, workspace: workspaceId.value })) return null
    if (said.kind === 'signed_out') account.value = null
    answer.value = said
    return said
  }
  function forget() { answer.value = null }
  return { running, answer, run, forget }
}
