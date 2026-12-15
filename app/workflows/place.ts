// A Workflow's own places (Overview, Test suite, a Test case, Executions) all start the same way: the
// Workflow as saved now, never one remembered from an earlier visit; signed out is said as signed out;
// a Workflow that isn't here is said so (WorkflowPlaceStates), as is a problem reaching it.
import type { WorkflowDetail } from '~~/server/utils/workflows'
import { statusOf } from '~/definitions/library'

export function useWorkflowPlace(title: (workflow: WorkflowDetail | null | undefined) => string) {
  const { workspace: ws } = useCurrentWorkspace()
  const route = useRoute()
  const account = useAccount()
  const id = computed(() => String(route.params.workflowId))
  const { data: workflow, pending, error, refresh } = useFetch<WorkflowDetail>(() => `/api/workspaces/${ws.value.id}/workflows/${id.value}`, {
    key: () => `workflow:${ws.value.id}:${id.value}`,
    getCachedData: () => undefined,
  })
  watch(error, (e) => {
    if (statusOf(e) === 401) {
      account.value = null
      showError({ statusCode: 401, statusMessage: 'Signed out', fatal: true })
    }
  })
  const notFound = computed(() => statusOf(error.value) === 404)
  useHead({ title: () => `${title(workflow.value)} · ${ws.value.name} · Orbit` })
  const retrying = ref(false)
  async function retry() {
    retrying.value = true
    await refresh()
    retrying.value = false
  }
  return { ws, id, workflow, pending, notFound, retrying, retry }
}
