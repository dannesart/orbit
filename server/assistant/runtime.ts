// Assistant connections: this instance's runtime, decided once (per server process, or per serverless
// instance) from the deployment's settings. Null when the feature is off or can't run.
import { useDb } from '../utils/db'
import { type AssistantSettings, readAssistantSettings } from './config'
import { createAssistantMcp } from './mcp'
import { createAssistantProvider } from './provider'

export interface AssistantRuntime {
  settings: AssistantSettings
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  provider: any
  callback: (req: unknown, res: unknown) => Promise<void>
  mcp: (request: Request) => Promise<Response>
}

let runtime: AssistantRuntime | null | undefined

export function assistantRuntime(): AssistantRuntime | null {
  if (runtime !== undefined) return runtime
  const read = readAssistantSettings(useRuntimeConfig())
  if (!read.ok) {
    // One line, once: why it's off (never a key, URL or token). Silence when simply not enabled.
    if (read.reason !== 'not enabled') console.warn(`[assistant] assistant connections disabled: ${read.reason}`)
    return (runtime = null)
  }
  const db = useDb()
  const provider = createAssistantProvider(read.settings, db)
  return (runtime = { settings: read.settings, provider, callback: provider.callback(), mcp: createAssistantMcp(read.settings, db, provider) })
}
