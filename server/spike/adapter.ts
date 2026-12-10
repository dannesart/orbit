// EXPERIMENTAL (A1.2b spike, never merged): an oidc-provider adapter over the isolated database, so
// protocol state (clients, interactions, sessions, grants, codes, tokens) survives across processes
// and serverless invocations. It mirrors the library's reference MemoryAdapter semantics; it is not
// Orbit's final persistence model.
// The schema itself is in schema.ts (created by the setup scripts, never by the runtime).
// @ts-expect-error oidc-provider ships no type declarations
import { errors } from 'oidc-provider'
import type { Sql } from 'postgres'
import { CLIENT_LIMIT_SQLSTATE } from './schema'

const epoch = (d: Date) => Math.floor(d.getTime() / 1000)

/** The database refused a new client (registration limit): rendered by the library as 429. */
class ClientLimitReached extends errors.OIDCProviderError {
  constructor() {
    super(429, 'temporarily_unavailable')
    Object.assign(this, { error_description: 'Client registration limit reached.' })
  }
}

export function createAdapterFactory(db: Sql) {
  return class SpikeAdapter {
    constructor(readonly model: string) {}

    async upsert(id: string, payload: Record<string, unknown>, expiresIn?: number) {
      const expiresAt = typeof expiresIn === 'number' ? new Date(Date.now() + expiresIn * 1000) : null
      try {
        await db`
          INSERT INTO orbit_spike.oidc (model, id, payload, grant_id, uid, user_code, expires_at)
          VALUES (${this.model}, ${id}, ${db.json(payload as never)}, ${(payload.grantId as string) ?? null}, ${(payload.uid as string) ?? null}, ${(payload.userCode as string) ?? null}, ${expiresAt})
          ON CONFLICT (model, id) DO UPDATE SET payload = excluded.payload, grant_id = excluded.grant_id, uid = excluded.uid,
            user_code = excluded.user_code, expires_at = excluded.expires_at, consumed_at = NULL
        `
      } catch (e) {
        if ((e as { code?: string }).code === CLIENT_LIMIT_SQLSTATE) {
          console.warn('[assistant-spike] client registration refused by the database: limit reached')
          throw new ClientLimitReached()
        }
        throw e
      }
    }

    private shape(rows: { payload: Record<string, unknown>; consumed_at: Date | null }[]) {
      const row = rows[0]
      if (!row) return undefined
      return row.consumed_at ? { ...row.payload, consumed: epoch(row.consumed_at) } : row.payload
    }

    // Three explicit queries (no composed fragments): one per lookup the library makes.
    async find(id: string) {
      return this.shape(await db`SELECT payload, consumed_at FROM orbit_spike.oidc WHERE model = ${this.model} AND id = ${id} AND (expires_at IS NULL OR expires_at > now())`)
    }
    async findByUid(uid: string) {
      return this.shape(await db`SELECT payload, consumed_at FROM orbit_spike.oidc WHERE model = ${this.model} AND uid = ${uid} AND (expires_at IS NULL OR expires_at > now())`)
    }
    async findByUserCode(userCode: string) {
      return this.shape(await db`SELECT payload, consumed_at FROM orbit_spike.oidc WHERE model = ${this.model} AND user_code = ${userCode} AND (expires_at IS NULL OR expires_at > now())`)
    }

    async consume(id: string) {
      await db`UPDATE orbit_spike.oidc SET consumed_at = now() WHERE model = ${this.model} AND id = ${id} AND consumed_at IS NULL`
    }

    async destroy(id: string) {
      await db`DELETE FROM orbit_spike.oidc WHERE model = ${this.model} AND id = ${id}`
    }

    async revokeByGrantId(grantId: string) {
      await db`DELETE FROM orbit_spike.oidc WHERE grant_id = ${grantId}`
    }
  }
}
