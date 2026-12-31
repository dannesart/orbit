// Which deployment this is, for what assistants made here (Knowledge suggestions belong to the one they were made
// in): its issuer, or null while assistant connections are off or can't run. Decided once, from the same settings
// as the runtime (runtime.ts), without starting it: Attention asks on every page.
import { readAssistantSettings } from './config'

let issuer: string | null | undefined

export function assistantIssuer(): string | null {
  if (issuer !== undefined) return issuer
  const read = readAssistantSettings(useRuntimeConfig())
  return (issuer = read.ok ? read.settings.issuer : null)
}
