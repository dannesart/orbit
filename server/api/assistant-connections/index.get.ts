// Personal settings → Personal assistants: the signed-in person's own connections in this deployment,
// and the address an assistant connects to (this deployment's MCP endpoint, from its configured issuer).
// 404 while assistant connections are off (also refused earlier by plugins/assistant-connections.ts).
import { listConnections } from '../../assistant/connections'
import { assistantRuntime } from '../../assistant/runtime'

export default defineEventHandler(async (event) => {
  const runtime = assistantRuntime()
  if (!runtime) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const account = await requireAccount(event)
  return {
    mcpUrl: runtime.settings.mcpUrl,
    connections: await listConnections(useDb(), account.id, runtime.settings.issuer),
  }
})
