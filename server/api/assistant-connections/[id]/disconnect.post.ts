// Personal settings → Connected assistants → Disconnect: ends one of the person's own connections.
// From then on every request with it is refused; its protocol records are deleted. Disconnecting an
// already ended connection changes nothing and answers with it as it is.
import { disconnect } from '../../../assistant/connections'
import { assistantRuntime } from '../../../assistant/runtime'

export default defineEventHandler(async (event) => {
  const runtime = assistantRuntime()
  if (!runtime) throw createError({ statusCode: 404, statusMessage: 'Not found' })
  const account = await requireAccount(event)
  await requireNoBody(event)
  const ended = await disconnect(useDb(), account.id, runtime.settings.issuer, getRouterParam(event, 'id') ?? '')
  if (!ended) throw createError({ statusCode: 404, statusMessage: 'That connection wasn’t found.' })
  return ended
})
