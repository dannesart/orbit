// Assistant connections (#49, #50): Orbit's authoritative record of which assistants a person has
// connected to their own account (orbit.assistant_connections, migration 013).
//
// - A person owns their connections; nobody else sees or ends them.
// - A connection grants nothing in any workspace: it establishes who the assistant acts for, not what
//   it may do. Workspace authority is separate, explicit and per workspace and capability
//   (server/utils/assistant-authority.ts); ending a connection ends all of it (migration 014).
// - Every assistant request is checked here (activeConnection): an ended or expired connection is
//   refused immediately, whatever state the protocol's records are in.
// - A connection exists from when the assistant redeems its authorization code (establishConnection),
//   not from consent: Personal settings never shows an authorization that wasn't completed.
// - Connections are per deployment (issuer): a deploy preview's never answer for production's.
import type { TransactionSql } from 'postgres'
import type { Queryable } from '../utils/db'
import { LIFETIMES, identityForHost } from './config'
import { hashId } from './hash'

export type EndedReason = 'disconnected' | 'replaced' | 'assistant' | 'reuse'

export interface AssistantConnectionView {
  id: string
  /** Orbit's name for the assistant, or its web address. */
  name: string
  /** The verified web address it connects from. */
  website: string
  status: 'connected' | 'disconnected' | 'expired'
  connectedAt: string
  /** When it was disconnected, or when its consent ran out. */
  endedAt: string | null
  /** Who ended it, for a disconnected connection. */
  endedBy: 'you' | 'assistant' | 'orbit' | null
}

interface Row {
  id: string
  client_host: string
  created_at: Date
  consent_expires_at: Date
  ended_at: Date | null
  ended_reason: EndedReason | null
}

const ENDED_BY: Record<EndedReason, AssistantConnectionView['endedBy']> = { disconnected: 'you', replaced: 'you', assistant: 'assistant', reuse: 'orbit' }

export function toView(row: Row, now = new Date()): AssistantConnectionView {
  const { name, host } = identityForHost(row.client_host)
  // Expired if its consent ran out before anything else ended it (even if it was replaced later).
  const expired = row.consent_expires_at <= (row.ended_at ?? now)
  return {
    id: row.id,
    name,
    website: host,
    status: expired ? 'expired' : row.ended_at ? 'disconnected' : 'connected',
    connectedAt: row.created_at.toISOString(),
    endedAt: expired ? row.consent_expires_at.toISOString() : (row.ended_at?.toISOString() ?? null),
    endedBy: !expired && row.ended_reason ? ENDED_BY[row.ended_reason] : null,
  }
}

/** How many ended connections a person's list keeps showing. */
const ENDED_SHOWN = 10

/** A person's connections in this deployment: connected ones first (newest first), then recently ended ones. */
export async function listConnections(db: Queryable, userId: string, issuer: string): Promise<AssistantConnectionView[]> {
  const live = await db<Row[]>`
    SELECT id, client_host, created_at, consent_expires_at, ended_at, ended_reason FROM orbit.assistant_connections
     WHERE user_id = ${userId} AND issuer = ${issuer} AND ended_at IS NULL AND consent_expires_at > now()
     ORDER BY created_at DESC`
  const ended = await db<Row[]>`
    SELECT id, client_host, created_at, consent_expires_at, ended_at, ended_reason FROM orbit.assistant_connections
     WHERE user_id = ${userId} AND issuer = ${issuer} AND (ended_at IS NOT NULL OR consent_expires_at <= now())
     ORDER BY coalesce(ended_at, consent_expires_at) DESC
     LIMIT ${ENDED_SHOWN}`
  return [...live, ...ended].map((r) => toView(r))
}

/**
 * Records a new connection. Connecting the same assistant again replaces the live one (one live
 * connection per person, assistant and deployment); the replaced one's protocol records are deleted
 * with it. Runs in the caller's transaction. Called once an assistant has redeemed its authorization
 * code (establishConnection), never on consent alone.
 */
export async function createConnection(tx: Queryable, input: { userId: string; issuer: string; clientId: string; clientHost: string; grantId: string; scope: string; consentExpiresAt?: Date }) {
  const replaced = await tx<{ grant_id: string }[]>`
    UPDATE orbit.assistant_connections SET ended_at = now(), ended_reason = 'replaced'
     WHERE user_id = ${input.userId} AND issuer = ${input.issuer} AND client_id = ${input.clientId} AND ended_at IS NULL
     RETURNING grant_id`
  for (const { grant_id } of replaced) await deleteProtocolRecords(tx, input.issuer, grant_id)
  const [row] = await tx<{ id: string }[]>`
    INSERT INTO orbit.assistant_connections (user_id, issuer, client_id, client_host, grant_id, scope, consent_expires_at)
    VALUES (${input.userId}, ${input.issuer}, ${input.clientId}, ${input.clientHost}, ${input.grantId}, ${input.scope},
            coalesce(${input.consentExpiresAt ?? null}::timestamptz, now() + make_interval(secs => ${LIFETIMES.consent})))
    RETURNING id`
  return row!.id
}

/** Thrown when a redeemed code's grant can't (or can no longer) become a connection. */
export class ConnectionRefused extends Error {}

/**
 * An assistant has redeemed its authorization code (the library has checked it, its PKCE verifier,
 * redirect and grant, and consumed it once only): this is when a connection exists. Consent alone is
 * not a connection: an approval the assistant never completes records nothing.
 *
 * - The grant's connection already exists and is live (the library issued another code for it):
 *   nothing changes.
 * - It exists and has ended (disconnected, revoked, reused, replaced): refused; an ended connection
 *   never comes back.
 * - Otherwise it's recorded, replacing the person's live connection to the same assistant.
 * Runs in the transaction that consumes the code (store.ts), serialised per person and assistant, so
 * concurrent redemptions can't leave two live connections.
 */
export async function establishConnection(tx: TransactionSql, input: { userId: string; issuer: string; clientId: string; clientHost: string; grantId: string; scope: string; consentExpiresAt: Date }) {
  if (!(input.consentExpiresAt.getTime() > Date.now())) throw new ConnectionRefused('consent has run out')
  await tx`SELECT pg_advisory_xact_lock(hashtext(${`orbit-assistant|${input.issuer}|${input.userId}|${input.clientId}`}))`
  const [existing] = await tx<{ ended_at: Date | null }[]>`
    SELECT ended_at FROM orbit.assistant_connections WHERE issuer = ${input.issuer} AND grant_id = ${input.grantId}`
  if (existing && existing.ended_at) throw new ConnectionRefused('the connection has ended')
  if (existing) return
  await createConnection(tx, input)
}

/** A grant's protocol records: its codes, tokens and interactions, and the grant itself. */
export const deleteProtocolRecords = (db: Queryable, issuer: string, grantId: string) =>
  db`DELETE FROM orbit.oauth_records
      WHERE issuer = ${issuer} AND (grant_id = ${grantId} OR (model = 'Grant' AND id_hash = ${hashId(grantId)}))`

/**
 * The person disconnects one of their own connections. The connection ends first (from then on every
 * request with it is refused), then its protocol records are deleted. Returns the ended connection,
 * or null if it isn't theirs or doesn't exist; disconnecting an ended one changes nothing.
 */
export async function disconnect(db: Queryable, userId: string, issuer: string, connectionId: string): Promise<AssistantConnectionView | null> {
  if (!/^[0-9a-f-]{36}$/i.test(connectionId)) return null
  const [ended] = await db<(Row & { grant_id: string })[]>`
    UPDATE orbit.assistant_connections SET ended_at = now(), ended_reason = 'disconnected'
     WHERE id = ${connectionId} AND user_id = ${userId} AND issuer = ${issuer} AND ended_at IS NULL
     RETURNING id, client_host, created_at, consent_expires_at, ended_at, ended_reason, grant_id`
  if (ended) {
    await deleteProtocolRecords(db, issuer, ended.grant_id)
    return toView(ended)
  }
  const [existing] = await db<Row[]>`
    SELECT id, client_host, created_at, consent_expires_at, ended_at, ended_reason FROM orbit.assistant_connections
     WHERE id = ${connectionId} AND user_id = ${userId} AND issuer = ${issuer}`
  return existing ? toView(existing) : null
}

/** Ends the connection behind a grant (the assistant revoked it, or a credential was reused). */
export async function endConnectionByGrant(db: Queryable, issuer: string, grantId: string, reason: 'assistant' | 'reuse') {
  await db`
    UPDATE orbit.assistant_connections SET ended_at = now(), ended_reason = ${reason}
     WHERE issuer = ${issuer} AND grant_id = ${grantId} AND ended_at IS NULL`
}

/**
 * The live connection behind an assistant's request, or null: it must belong to this deployment, to
 * the token's account, not have ended, and still be within its consent. Records when it was last
 * used (at most once a minute).
 */
export async function activeConnection(db: Queryable, issuer: string, grantId: string, userId: string): Promise<{ id: string } | null> {
  const [row] = await db<{ id: string }[]>`
    UPDATE orbit.assistant_connections
       SET last_used_at = CASE WHEN last_used_at IS NULL OR last_used_at < now() - interval '1 minute' THEN now() ELSE last_used_at END
     WHERE issuer = ${issuer} AND grant_id = ${grantId} AND user_id = ${userId} AND ended_at IS NULL AND consent_expires_at > now()
     RETURNING id`
  return row ?? null
}
