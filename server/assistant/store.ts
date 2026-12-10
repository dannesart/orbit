// Assistant connections: oidc-provider's storage, in orbit.oauth_records (migration 013).
//
// - Partitioned by issuer: a deploy preview sharing this database never finds production's records,
//   so a preview's codes, tokens and grants can't be used against another deployment.
// - No recoverable credentials at rest: a record's id (for codes and tokens, the credential itself) is
//   stored only as a SHA-256 hash, and `jti` (the same value) is removed from the payload; both are
//   given back only to a caller who presents the value. Interaction and session uids are hashed too.
// - Consumption is atomic: of two requests redeeming the same code or refresh token at once, exactly
//   one wins. The other is refused, and, as for any reuse, the grant and its connection are ended.
// - Ending a grant (the library's revocation: RFC 7009, or detected reuse) ends Orbit's connection.
// - An authorization code redeemed (consumed by its first, valid presenter) is when a connection is
//   established: `codeRedeemed` runs before the library issues any token, and if it refuses, none is.
// @ts-expect-error oidc-provider ships no type declarations
import { errors } from 'oidc-provider'
import type { Sql, TransactionSql } from 'postgres'
import type { Queryable } from '../utils/db'
import { deleteProtocolRecords, endConnectionByGrant } from './connections'
import { hashId } from './hash'

export { hashId }

/** Models whose records stand in for something a client presents (looked up by uid as well). */
const BY_UID = new Set(['Session', 'Interaction'])
/** Session payloads keep their id: a session is found by its uid and must come back whole. Its cookie is signed. */
const KEEPS_ID = new Set(['Session'])
/** Single-use credentials. */
const CONSUMABLE = new Set(['AuthorizationCode', 'RefreshToken'])

const epoch = (d: Date) => Math.floor(d.getTime() / 1000)

type Payload = Record<string, unknown>

export interface StoreHooks {
  /**
   * An authorization code was just redeemed: its stored payload (grantId, accountId, clientId, …), in
   * the consuming transaction. Throwing the library's InvalidGrant refuses the redemption (no token).
   */
  codeRedeemed?: (code: Payload, tx: TransactionSql) => Promise<void>
}

export function createStore(db: Queryable, issuer: string, hooks: StoreHooks = {}) {
  let cleanups = 0

  async function endGrant(grantId: string, reason: 'assistant' | 'reuse') {
    await endConnectionByGrant(db, issuer, grantId, reason)
    await deleteProtocolRecords(db, issuer, grantId)
  }

  return class OrbitOAuthStore {
    constructor(readonly model: string) {}

    async upsert(id: string, payload: Payload, expiresIn?: number) {
      const stored: Payload = { ...payload }
      if (!KEEPS_ID.has(this.model)) delete stored.jti
      const uid = typeof payload.uid === 'string' && BY_UID.has(this.model) ? hashId(payload.uid) : null
      const expiresAt = typeof expiresIn === 'number' ? new Date(Date.now() + expiresIn * 1000) : null
      await db`
        INSERT INTO orbit.oauth_records (issuer, model, id_hash, payload, grant_id, uid_hash, expires_at)
        VALUES (${issuer}, ${this.model}, ${hashId(id)}, ${db.json(stored as never)}, ${(payload.grantId as string) ?? null}, ${uid}, ${expiresAt})
        ON CONFLICT (issuer, model, id_hash) DO UPDATE
          SET payload = excluded.payload, grant_id = excluded.grant_id, uid_hash = excluded.uid_hash, expires_at = excluded.expires_at`
      // Expired records are removed now and then (on new grants), a bounded batch at a time.
      if (this.model === 'Grant' && cleanups++ % 10 === 0) {
        await db`DELETE FROM orbit.oauth_records WHERE ctid IN (
          SELECT ctid FROM orbit.oauth_records WHERE expires_at < now() - interval '1 hour' LIMIT 500)`
      }
    }

    private shape(rows: { payload: Payload; consumed_at: Date | null }[], id?: string) {
      const row = rows[0]
      if (!row) return undefined
      return { ...row.payload, ...(id !== undefined && !KEEPS_ID.has(this.model) ? { jti: id } : {}), ...(row.consumed_at ? { consumed: epoch(row.consumed_at) } : {}) }
    }

    async find(id: string) {
      const rows = await db<{ payload: Payload; consumed_at: Date | null; grant_id: string | null }[]>`
        SELECT payload, consumed_at, grant_id FROM orbit.oauth_records
         WHERE issuer = ${issuer} AND model = ${this.model} AND id_hash = ${hashId(id)} AND (expires_at IS NULL OR expires_at > now())`
      // A used code or refresh token presented again is reuse: the library will revoke its grant;
      // Orbit's connection ends first, recording why.
      if (rows[0]?.consumed_at && rows[0].grant_id && CONSUMABLE.has(this.model)) await endConnectionByGrant(db, issuer, rows[0].grant_id, 'reuse')
      return this.shape(rows, id)
    }

    async findByUid(uid: string) {
      if (!BY_UID.has(this.model)) return undefined
      const rows = await db<{ payload: Payload; consumed_at: Date | null }[]>`
        SELECT payload, consumed_at FROM orbit.oauth_records
         WHERE issuer = ${issuer} AND model = ${this.model} AND uid_hash = ${hashId(uid)} AND (expires_at IS NULL OR expires_at > now())`
      return this.shape(rows) // a Session keeps its own jti
    }

    async findByUserCode() {
      return undefined // no device flow
    }

    /** Atomic: only the first consumer wins; a second one is reuse (concurrent or not). */
    async consume(id: string) {
      const consume = (q: Queryable) => q<{ grant_id: string | null; payload: Payload }[]>`
        UPDATE orbit.oauth_records SET consumed_at = now()
         WHERE issuer = ${issuer} AND model = ${this.model} AND id_hash = ${hashId(id)} AND consumed_at IS NULL
         RETURNING grant_id, payload`
      const { codeRedeemed } = hooks
      if (this.model === 'AuthorizationCode' && codeRedeemed) {
        // The connection is recorded in the same transaction as the code's consumption: a concurrent
        // presenter of the same code waits for it, then finds the code used and the connection there
        // to end (reuse). A refusal keeps the code consumed.
        const outcome = await (db as Sql).begin(async (tx) => {
          const [won] = await consume(tx)
          if (!won) return null
          try {
            await tx.savepoint((sp) => codeRedeemed(won.payload, sp))
            return { refused: null }
          } catch (e) {
            if (e instanceof errors.InvalidGrant) return { refused: e }
            throw e
          }
        })
        if (outcome?.refused) throw outcome.refused
        if (outcome) return
      } else {
        const [won] = await consume(db)
        if (won) return
      }
      const [record] = await db<{ grant_id: string | null }[]>`
        SELECT grant_id FROM orbit.oauth_records WHERE issuer = ${issuer} AND model = ${this.model} AND id_hash = ${hashId(id)}`
      if (record?.grant_id) await endGrant(record.grant_id, 'reuse')
      throw new errors.InvalidGrant(`${this.model === 'AuthorizationCode' ? 'authorization code' : 'grant'} already used`)
    }

    async destroy(id: string) {
      await db`DELETE FROM orbit.oauth_records WHERE issuer = ${issuer} AND model = ${this.model} AND id_hash = ${hashId(id)}`
    }

    /** The library ends a grant (the assistant revoked a token, or reuse was detected): so does Orbit. */
    async revokeByGrantId(grantId: string) {
      await endGrant(grantId, 'assistant')
    }
  }
}

/** Claims an interaction for answering: true once only (a second approve or decline is refused). */
export async function claimInteraction(db: Queryable, issuer: string, uid: string) {
  const [row] = await db`
    UPDATE orbit.oauth_records SET claimed_at = now()
     WHERE issuer = ${issuer} AND model = 'Interaction' AND id_hash = ${hashId(uid)} AND claimed_at IS NULL
       AND (expires_at IS NULL OR expires_at > now())
     RETURNING 1`
  return !!row
}
