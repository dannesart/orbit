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
    ? `${c.name} can only take part in the workspaces you choose below, and only in what each of them allows assistants. With your permission, it can prepare private Test case suggestions; only you can add them to a Test suite. It can’t change anything in your workspaces.`
    : `${c.name} no longer has any access to your account.`
}

/** Connected ones first (as the server sends them), then ended ones. */
export const sortConnections = (list: AssistantConnection[]) =>
  [...list].sort((a, b) => Number(b.status === 'connected') - Number(a.status === 'connected'))

/** What GET /api/assistant-connections answers: the person's connections, where an assistant connects, which can, and where it may take part. */
export interface AssistantConnections {
  /** This deployment's MCP endpoint: what the person gives their assistant. */
  mcpUrl: string
  /** The web addresses of the assistants this deployment accepts (its configuration): the ones that can be connected here. */
  connectable: string[]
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

/** What letting it suggest Test cases in a workspace means (in the consent page's own words), and whether the workspace allows it yet. */
export function suggestionWords(name: string, row: WorkspaceAccessRow): string {
  const what = `With your permission, ${name} can prepare private Test case suggestions. Only you can add them to a Test suite.`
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
}

/** The catalogue, in order. Which of them can be connected is the deployment's choice (`connectable`). */
export const ASSISTANT_CATALOGUE: readonly CatalogueAssistant[] = [
  { key: 'claude', name: 'Claude', host: 'claude.ai' },
  { key: 'chatgpt', name: 'ChatGPT', host: 'chatgpt.com' },
]

export interface CatalogueRow extends CatalogueAssistant {
  /** Whether it can be connected to Orbit here: this deployment accepts it. */
  available: boolean
  /** The person's live connection to it, if they have one: only ever a real, persisted connection. */
  connection: AssistantConnection | null
}

/**
 * The catalogue as this person sees it: each assistant, whether this deployment accepts it, and its live
 * connection, if any. A live connection from an assistant the catalogue doesn't list still gets a row,
 * so it can be seen and disconnected. Nothing here is invented: no connection, no Connected.
 */
export function catalogueRows(connections: readonly AssistantConnection[], connectable: readonly string[]): CatalogueRow[] {
  const live = connections.filter((c) => c.status === 'connected')
  const rows: CatalogueRow[] = ASSISTANT_CATALOGUE.map((a) => ({ ...a, available: connectable.includes(a.host), connection: live.find((c) => c.website === a.host) ?? null }))
  for (const c of live) {
    if (!rows.some((r) => r.connection?.id === c.id)) rows.push({ key: c.website, name: c.name, host: c.website, available: true, connection: c })
  }
  return rows
}

/** Why an assistant can't be connected here, and which can: "ChatGPT can’t be connected to Orbit yet. For now, Claude is the assistant you can connect." */
export function unavailableWords(name: string, rows: readonly CatalogueRow[]): string {
  const can = rows.filter((r) => r.available).map((r) => r.name)
  const now = can.length === 1 ? ` For now, ${can[0]} is the assistant you can connect.` : can.length ? ` For now, you can connect ${can.slice(0, -1).join(', ')} and ${can.at(-1)}.` : ''
  return `${name} can’t be connected to Orbit yet.${now}`
}

/** A piece of an instruction: plain words, or the name of something on the assistant's own screen. */
export type GuidePart = string | { strong: string }

/** How to add Orbit from inside an assistant, in its own words for its own screens. */
export interface ConnectGuide {
  /** What the assistant calls what Orbit becomes there. */
  kind: string
  /** Where to start adding Orbit. */
  open: GuidePart[]
  /** What the assistant calls the field for Orbit's address. */
  addressField: string
  /** How to finish: the assistant then brings the person to Orbit to approve. */
  finish: GuidePart[]
}

/** The steps for each assistant Orbit knows; any other is guided in general words. */
export function connectGuide(key: string, name: string): ConnectGuide {
  if (key === 'chatgpt') {
    return {
      kind: 'custom MCP server',
      open: ['In ChatGPT, open ', { strong: 'Plugins' }, ', choose ', { strong: '+' }, ' and then ', { strong: 'Add custom MCP server' }, '.'],
      addressField: 'Server URL',
      finish: [
        'Keep ', { strong: 'OAuth' }, ' as its authentication, with the settings ChatGPT finds for Orbit, and create it. ',
        'ChatGPT brings you here to approve it, then takes you back.',
      ],
    }
  }
  if (key === 'claude') {
    return {
      kind: 'custom connector',
      open: ['In Claude, open ', { strong: 'Settings' }, ' → ', { strong: 'Connectors' }, ' and choose ', { strong: 'Add custom connector' }, '.'],
      addressField: 'URL',
      finish: ['Choose ', { strong: 'Connect' }, ' next to Orbit. Claude brings you here to approve it, then takes you back.'],
    }
  }
  return {
    kind: 'custom connector',
    open: [`In ${name}, add Orbit as a custom connector.`],
    addressField: 'URL',
    finish: [`Connect it. ${name} brings you here to approve it, then takes you back.`],
  }
}

/** Ended connections (disconnected or expired), newest first as the server sends them: the person's history. */
export const endedConnections = (connections: readonly AssistantConnection[]) => connections.filter((c) => c.status !== 'connected')
