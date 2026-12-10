// Personal settings → Connected assistants: the signed-in person's own connections in this deployment.
// 404 while assistant connections are off (also refused earlier by plugins/assistant-connections.ts).
//
// TEMPORARY pilot restriction: an account outside the pilot never gets new connections (consent.ts),
// but still sees, and can disconnect, any it already has. With none, there is nothing for it here: 404,
// exactly as if the feature were off, so Personal settings shows no section at all.
import { pilotAllows } from '../../assistant/config'
import { listConnections } from '../../assistant/connections'
import { assistantRuntime } from '../../assistant/runtime'

export default defineEventHandler(async (event) => {
  const runtime = assistantRuntime()
  if (!runtime) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const account = await requireAccount(event)
  const connections = await listConnections(useDb(), account.id, runtime.settings.issuer)
  if (!connections.length && !pilotAllows(runtime.settings, account.id)) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  return connections
})
