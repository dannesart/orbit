import postgres, { type Sql, type TransactionSql } from 'postgres'
import { databaseSsl } from '../db/tls'

export type Db = Sql
/** A connection or a transaction in progress: for helpers that also run inside db.begin(). */
export type Queryable = Sql | TransactionSql

let sql: Sql | undefined

/**
 * Orbit's PostgreSQL connection (server-only), as the least-privileged `orbit_app` role.
 * One small, reused connection per server instance: on Netlify that is one per function
 * instance, through Supabase's transaction pooler (which does not support prepared statements).
 */
export function useDb(): Sql {
  if (sql) return sql
  const { databaseUrl } = useRuntimeConfig()
  if (!databaseUrl) throw createError({ statusCode: 503, statusMessage: 'Orbit’s database isn’t configured yet.' })

  sql = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    ssl: databaseSsl(databaseUrl), // verified TLS (Supabase's CA, chain and hostname) unless local: server/db/tls.ts
    onnotice: () => {},
  })
  return sql
}
