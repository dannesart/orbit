// Personal assistants (Personal settings → Assistants): how a connection is described to the person. Plain words
// only: no protocol terms, ids or scopes.
import type { AssistantConnectionView } from '~~/server/assistant/connections'
import type { PersonalWorkspaceAccess } from '~~/server/utils/assistant-authority'

export type AssistantConnection = AssistantConnectionView

/**
 * A date in Orbit's English, the same wherever it's formatted (e.g. "10 Dec 2026"): a fixed locale
 * and time zone (UTC), so the server-rendered page and the browser that hydrates it always agree.
 */
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const connectionDate = (iso: string) => DATE.format(new Date(iso))

/** The short status shown next to the assistant's name. */
export function connectionStatus(c: AssistantConnection): string {
  if (c.status === 'connected') return 'Connected'
  if (c.status === 'expired') return 'Expired'
  return 'Disconnected'
}

/** When it was connected and, if it has ended, when and how. */
export function connectionHistory(c: AssistantConnection): string {
  const connected = `Connected ${connectionDate(c.connectedAt)}`
  if (c.status === 'connected' || !c.endedAt) return connected
  const ended = connectionDate(c.endedAt)
  if (c.status === 'expired') return `${connected} · Ended ${ended}, after 90 days`
  if (c.endedBy === 'assistant') return `${connected} · Disconnected by ${c.name} ${ended}`
  if (c.endedBy === 'orbit') return `${connected} · Disconnected by Orbit ${ended} to keep your account safe`
  return `${connected} · Disconnected ${ended}`
}

/** What the assistant can do with the connection: only what each workspace you let it into allows, and suggestions only where you let it; change nothing. */
export function connectionAccess(c: AssistantConnection): string {
  return c.status === 'connected'
    ? `${c.name} can only take part in the workspaces you choose below, and only in what each of them allows assistants to read. Where you let it, it can also suggest Test cases for you to review. It can’t change anything in them.`
    : `${c.name} no longer has any access to your account.`
}

/** Connected ones first (as the server sends them), then ended ones. */
export const sortConnections = (list: AssistantConnection[]) =>
  [...list].sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected'))

/** What GET /api/assistant-connections answers: the person's connections, where an assistant connects, and where it may take part. */
export interface AssistantConnections {
  /** This deployment's MCP endpoint: what the person gives their assistant. */
  mcpUrl: string
  connections: AssistantConnection[]
  access: PersonalWorkspaceAccess
}

/** One workspace under a connected assistant: whether it may take part there, and what the workspace allows assistants now. */
export interface WorkspaceAccessRow {
  id: string
  name: string
  on: boolean
  /** What it allows, compactly: "Allows Read Definitions, Read Knowledge", or "Allows nothing yet". */
  allows: string
  /** Whether the person lets it suggest Test cases there too (only while it takes part). */
  suggests: boolean
  /** Whether the workspace permits suggestions now, within the person's own permissions. */
  allowsSuggestions: boolean
}

/** The person's workspaces as rows under one of their connections: in the server's order (by name). */
export function workspaceAccessRows(access: PersonalWorkspaceAccess, connectionId: string): WorkspaceAccessRow[] {
  return access.workspaces.map((w) => ({
    id: w.id,
    name: w.name,
    on: access.participations.some((p) => p.connectionId === connectionId && p.workspaceId === w.id),
    allows: w.allows.length ? `Allows ${w.allows.map((a) => a.label).join(', ')}` : 'Allows nothing yet',
    suggests: access.participations.some((p) => p.connectionId === connectionId && p.workspaceId === w.id && p.suggests),
    allowsSuggestions: w.allowsSuggestions,
  }))
}

/** What letting it suggest Test cases in a workspace means, and whether the workspace allows it yet. */
export function suggestionWords(name: string, row: WorkspaceAccessRow): string {
  const what = row.suggests
    ? `${name} may prepare Test cases for you to review. Only you see them, and none joins a suite until you add it.`
    : `Let ${name} prepare Test cases for you to review. Only you see them, and none joins a suite until you add it.`
  return row.allowsSuggestions ? what : `${what} This workspace doesn’t allow it yet.`
}

/** What turning a workspace on means, said once above the workspaces: current and future read-only capabilities, as each workspace permits, within the person's own. */
export const workspaceConsentWords = (name: string) =>
  `Allow ${name} to use current and future read-only capabilities permitted by each workspace, within your own permissions.`

/** An assistant Personal assistants always lists, connected or not. */
export interface CatalogueAssistant {
  key: string
  name: string
  /** The verified web address its connections come from (a connection's `website`). */
  host: string
  /** Whether it can be connected to Orbit today. */
  available: boolean
}

/** The catalogue, in order. Availability matches what the server accepts (NUXT_ASSISTANT_CLIENT_HOSTS). */
export const ASSISTANT_CATALOGUE: readonly CatalogueAssistant[] = [
  { key: 'claude', name: 'Claude', host: 'claude.ai', available: true },
  { key: 'chatgpt', name: 'ChatGPT', host: 'chatgpt.com', available: false },
]

export interface CatalogueRow extends CatalogueAssistant {
  /** The person's live connection to it, if they have one: only ever a real, persisted connection. */
  connection: AssistantConnection | null
}

/**
 * The catalogue as this person sees it: each assistant with its live connection, if any. A live
 * connection from an assistant the catalogue doesn't list still gets a row, so it can be seen and
 * disconnected. Nothing here is invented: no connection, no Connected.
 */
export function catalogueRows(connections: readonly AssistantConnection[]): CatalogueRow[] {
  const live = connections.filter((c) => c.status === 'connected')
  const rows: CatalogueRow[] = ASSISTANT_CATALOGUE.map((a) => ({ ...a, connection: live.find((c) => c.website === a.host) ?? null }))
  for (const c of live) {
    if (!rows.some((r) => r.connection?.id === c.id)) rows.push({ key: c.website, name: c.name, host: c.website, available: true, connection: c })
  }
  return rows
}

/** Ended connections (disconnected or expired), newest first as the server sends them: the person's history. */
export const endedConnections = (connections: readonly AssistantConnection[]) => connections.filter((c) => c.status !== 'connected')
