// Connected assistants (Personal settings): how a connection is described to the person. Plain words
// only: no protocol terms, ids or scopes.
import type { AssistantConnectionView } from '~~/server/assistant/connections'

export type AssistantConnection = AssistantConnectionView

/** A date as the person reads dates (e.g. "10 Dec 2026", by their locale). */
export const connectionDate = (iso: string, locale?: string) =>
  new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })

/** The short status shown next to the assistant's name. */
export function connectionStatus(c: AssistantConnection): string {
  if (c.status === 'connected') return 'Connected'
  if (c.status === 'expired') return 'Expired'
  return 'Disconnected'
}

/** When it was connected and, if it has ended, when and how. */
export function connectionHistory(c: AssistantConnection, locale?: string): string {
  const connected = `Connected ${connectionDate(c.connectedAt, locale)}`
  if (c.status === 'connected' || !c.endedAt) return connected
  const ended = connectionDate(c.endedAt, locale)
  if (c.status === 'expired') return `${connected} · Ended ${ended}, after 90 days`
  if (c.endedBy === 'assistant') return `${connected} · Disconnected by ${c.name} ${ended}`
  if (c.endedBy === 'orbit') return `${connected} · Disconnected by Orbit ${ended} to keep your account safe`
  return `${connected} · Disconnected ${ended}`
}

/** What the assistant can do with the connection, in this release: nothing in any workspace. */
export function connectionAccess(c: AssistantConnection): string {
  return c.status === 'connected'
    ? `${c.name} can see that it’s connected to your account. It can’t see or change anything in your workspaces.`
    : `${c.name} no longer has any access to your account.`
}

/** Connected ones first (as the server sends them), then ended ones. */
export const sortConnections = (list: AssistantConnection[]) =>
  [...list].sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected'))
