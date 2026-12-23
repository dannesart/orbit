// Personal settings → Personal assistants: the signed-in person's own connections in this deployment,
// the address an assistant connects to (this deployment's MCP endpoint, from its configured issuer),
// which assistants can connect here (the deployment's accepted web addresses, NUXT_ASSISTANT_CLIENT_HOSTS),
// and where their connected assistants may take part (their workspaces, what each allows, and the
// participations in force: server/utils/assistant-authority.ts).
// 404 while assistant connections are off (also refused earlier by plugins/assistant-connections.ts).
import { listConnections } from '../../assistant/connections'
import { assistantRuntime } from '../../assistant/runtime'

export default defineEventHandler(async (event) => {
  const runtime = assistantRuntime()
  if (!runtime) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const account = await requireAccount(event)
  return {
    mcpUrl: runtime.settings.mcpUrl,
    connectable: runtime.settings.clientHosts,
    connections: await listConnections(useDb(), account.id, runtime.settings.issuer),
    access: await getPersonalWorkspaceAccess(useDb(), account.id, runtime.settings.issuer),
  }
})
