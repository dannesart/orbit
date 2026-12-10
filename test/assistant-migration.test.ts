// Migrations 013 (assistant connections) and 014 (workspace assistant authority), each as it will meet
// a real database: one already at the migration before, with data. Each must be additive (new tables;
// nothing that exists changes: no column, constraint, index, function, privilege or row; 014 adds only
// the two named triggers that record when authority ends), and its own constraints and privileges must hold.
import type postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createConnection } from '../server/assistant/connections'
import { migrate } from '../server/db/migrate'
import { createSession, setName, upsertAccount } from '../server/utils/accounts'
import { createWorkspace } from '../server/utils/workspaces'
import { startTestDatabase } from './db'

const NEW = ['assistant_connections', 'oauth_records']
const NEW_014 = ['assistant_workspace_authorizations', 'workspace_assistant_policies']

/** Everything about schema `orbit` that a migration could change, and every row of every table. */
async function snapshot(sql: postgres.Sql) {
  const tables = (await sql<{ name: string }[]>`
    SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'orbit' AND c.relkind IN ('r', 'p') ORDER BY 1`).map((t) => t.name)
  const rows: Record<string, unknown> = {}
  for (const t of tables.filter((t) => t !== 'schema_migrations')) {
    rows[t] = (await sql.unsafe(`SELECT to_jsonb(x)::text AS r FROM orbit.${t} x ORDER BY 1`)).map((r) => r.r)
  }
  return {
    tables,
    schemaAcl: await sql`SELECT nspacl::text AS acl FROM pg_namespace WHERE nspname = 'orbit'`,
    relations: await sql`
      SELECT c.relname, c.relkind, c.relacl::text AS acl FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'orbit' ORDER BY 1`,
    columns: await sql`
      SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull, pg_get_expr(d.adbin, d.adrelid) AS def, a.attacl::text AS acl
        FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
       WHERE n.nspname = 'orbit' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY 1, 2`,
    constraints: await sql`
      SELECT c.relname, k.conname, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k
        JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'orbit' ORDER BY 1, 2`,
    indexes: await sql`SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'orbit' ORDER BY 1, 2`,
    triggers: await sql`
      SELECT c.relname, t.tgname, pg_get_triggerdef(t.oid) AS def FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'orbit' AND NOT t.tgisinternal ORDER BY 1, 2`,
    functions: await sql`
      SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args, md5(p.prosrc) AS src, p.proacl::text AS acl
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'orbit' ORDER BY 1, 2`,
    roles: await sql`SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname IN ('orbit_app', 'anon', 'authenticated') ORDER BY 1`,
    rows,
  }
}

/** The snapshot without what a migration adds: its tables (`added`), and any triggers or functions it names. */
function withoutNew(
  s: Awaited<ReturnType<typeof snapshot>>, added: string[] = NEW,
  { triggers = [] as string[], functions = [] as string[] } = {},
) {
  const isNew = (name: unknown) => typeof name === 'string' && added.some((t) => name === t || name.startsWith(`${t}_`))
  return {
    ...s,
    tables: s.tables.filter((t) => !isNew(t)),
    relations: s.relations.filter((r) => !isNew(r.relname)),
    columns: s.columns.filter((c) => !isNew(c.relname)),
    constraints: s.constraints.filter((c) => !isNew(c.relname)),
    indexes: s.indexes.filter((i) => !isNew(i.tablename)),
    triggers: s.triggers.filter((t) => !isNew(t.relname) && !triggers.includes(`${t.relname}.${t.tgname}`)),
    functions: s.functions.filter((f) => !functions.includes(f.proname)),
    rows: Object.fromEntries(Object.entries(s.rows).filter(([t]) => !isNew(t))),
  }
}

describe('migration 013 (assistant connections) on a database at 012, with data', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  let sql: postgres.Sql
  let before: Awaited<ReturnType<typeof snapshot>>
  let applied: string[]
  let user = ''

  beforeAll(async () => {
    db = await startTestDatabase({ upTo: '012_workflows.sql' })
    sql = db.sql
    user = (await upsertAccount(sql, 'auth-ada', 'ada@example.com')).id
    await setName(sql, user, 'Ada')
    await createSession(sql, user)
    await createWorkspace(sql, user, 'Existing')
    before = await snapshot(sql)
    expect(before.tables).not.toContain('assistant_connections')
    applied = await migrate(sql, { upTo: '013_assistant_connections.sql' })
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 013 alone, once', async () => {
    expect(applied).toEqual(['013_assistant_connections.sql'])
    expect(await migrate(sql, { upTo: '013_assistant_connections.sql' })).toEqual([])
  })

  it('is additive: two new tables, and nothing that existed changes (schema, privileges, rows)', async () => {
    const after = await snapshot(sql)
    expect(after.tables.filter((t) => !before.tables.includes(t))).toEqual(NEW)
    expect(withoutNew(after)).toEqual(before)
    expect(Object.values(before.rows).flat().length).toBeGreaterThan(3) // the comparison saw real data
  })

  it('grants orbit_app only what the app needs, and nothing to PUBLIC or Supabase\'s API roles', async () => {
    const grants = await sql`
      SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
       WHERE table_schema = 'orbit' AND table_name IN ('assistant_connections', 'oauth_records') AND grantee <> 'postgres' ORDER BY 1, 2, 3`
    expect(grants.map((g) => `${g.table_name} ${g.grantee} ${g.privilege_type}`)).toEqual([
      'assistant_connections orbit_app INSERT',
      'assistant_connections orbit_app SELECT',
      'oauth_records orbit_app DELETE',
      'oauth_records orbit_app INSERT',
      'oauth_records orbit_app SELECT',
      'oauth_records orbit_app UPDATE',
    ])
    const columns = await sql`
      SELECT column_name FROM information_schema.column_privileges
       WHERE table_schema = 'orbit' AND table_name = 'assistant_connections' AND grantee = 'orbit_app' AND privilege_type = 'UPDATE' ORDER BY 1`
    expect(columns.map((c) => c.column_name)).toEqual(['ended_at', 'ended_reason', 'last_used_at'])

    await sql`SET ROLE orbit_app`
    try {
      const [c] = await sql<{ id: string }[]>`INSERT INTO orbit.assistant_connections (user_id, issuer, client_id, client_host, grant_id, scope, consent_expires_at)
        VALUES (${user}, 'https://orbit.example', 'https://claude.ai/x', 'claude.ai', 'g-app', 'orbit:connect', now() + interval '90 days') RETURNING id`
      await sql`UPDATE orbit.assistant_connections SET last_used_at = now() WHERE id = ${c!.id}`
      await expect(sql`UPDATE orbit.assistant_connections SET consent_expires_at = now() + interval '1 year' WHERE id = ${c!.id}`).rejects.toThrow(/permission denied/)
      await expect(sql`UPDATE orbit.assistant_connections SET user_id = ${user} WHERE id = ${c!.id}`).rejects.toThrow(/permission denied/)
      await expect(sql`DELETE FROM orbit.assistant_connections WHERE id = ${c!.id}`).rejects.toThrow(/permission denied/)
    } finally {
      await sql`RESET ROLE`
    }
    for (const role of ['anon', 'authenticated']) {
      for (const table of NEW) {
        const [p] = await sql<{ any: boolean }[]>`SELECT has_table_privilege(${role}, ${`orbit.${table}`}, 'SELECT,INSERT,UPDATE,DELETE') AS any`
        expect(p!.any, `${role} on ${table}`).toBe(false)
      }
    }
  })

  it('enforces its constraints', async () => {
    const row = (over: Record<string, unknown> = {}) => ({
      user_id: user, issuer: 'https://orbit.example', client_id: 'https://claude.ai/meta', client_host: 'claude.ai',
      grant_id: `g-${Math.random()}`, scope: 'orbit:connect', consent_expires_at: new Date(Date.now() + 86_400_000), ...over,
    })
    const insert = (r: Record<string, unknown>) => sql`INSERT INTO orbit.assistant_connections ${sql(r)} RETURNING id`
    const live = await insert(row())
    await expect(insert(row())).rejects.toThrow(/assistant_connections_one_live/) // one live per person, assistant, deployment
    await expect(insert(row({ issuer: 'https://orbit.example/path' }))).rejects.toThrow(/check/i)
    await expect(insert(row({ client_id: 'http://claude.ai/meta', client_host: 'x' }))).rejects.toThrow(/check/i)
    await expect(insert(row({ client_host: '', client_id: 'https://a.example/1' }))).rejects.toThrow(/check/i)
    await expect(insert(row({ ended_at: new Date(), client_id: 'https://a.example/2' }))).rejects.toThrow(/check/i) // ended needs a reason
    await expect(insert(row({ ended_at: new Date(), ended_reason: 'other', client_id: 'https://a.example/3' }))).rejects.toThrow(/check/i)
    await expect(insert(row({ consent_expires_at: new Date(Date.now() - 1000), client_id: 'https://a.example/4' }))).rejects.toThrow(/check/i)
    await expect(insert(row({ user_id: '00000000-0000-4000-8000-000000000000', client_id: 'https://a.example/5' }))).rejects.toThrow(/foreign key/i)
    const [taken] = await sql<{ grant_id: string }[]>`SELECT grant_id FROM orbit.assistant_connections WHERE id = ${live[0]!.id}`
    await expect(insert(row({ grant_id: taken!.grant_id, client_id: 'https://a.example/6' }))).rejects.toThrow(/unique/i) // a grant is one connection
    await insert(row({ ended_at: new Date(), ended_reason: 'disconnected' })) // ended ones don't count as live

    // The account's connections go with the account, and only with it.
    const other = (await upsertAccount(sql, 'auth-gone', 'gone@example.com')).id
    await insert(row({ user_id: other }))
    await sql`DELETE FROM orbit.users WHERE id = ${other}`
    expect(await sql`SELECT 1 FROM orbit.assistant_connections WHERE user_id = ${other}`).toHaveLength(0)
    expect((await sql`SELECT 1 FROM orbit.assistant_connections WHERE user_id = ${user}`).length).toBeGreaterThan(0)
  })
})

describe('migration 014 (workspace assistant authority) on a database at 013, with data', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  let sql: postgres.Sql
  let before: Awaited<ReturnType<typeof snapshot>>
  let applied: string[]
  const ADDED_TRIGGERS = ['assistant_connections.assistant_connection_ended', 'memberships.assistant_membership_ended']
  const ADDED_FUNCTIONS = ['assistant_authority_end', 'assistant_authority_only_ends', 'assistant_authorization_check']

  beforeAll(async () => {
    db = await startTestDatabase({ upTo: '013_assistant_connections.sql' })
    sql = db.sql
    const user = (await upsertAccount(sql, 'auth-ada', 'ada@example.com')).id
    await setName(sql, user, 'Ada')
    await createSession(sql, user)
    const ws = await createWorkspace(sql, user, 'Existing')
    const other = (await upsertAccount(sql, 'auth-ben', 'ben@example.com')).id
    await sql`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${other}, ${ws.id}, 'member')`
    await sql.begin((tx) => createConnection(tx, { userId: user, issuer: 'https://orbi-t.netlify.app', clientId: 'https://claude.ai/oauth/mcp-oauth-client-metadata', clientHost: 'claude.ai', grantId: 'g', scope: 'orbit:connect' }))
    before = await snapshot(sql)
    expect(before.tables).not.toContain('workspace_assistant_policies')
    applied = await migrate(sql)
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 014 alone, once', async () => {
    expect(applied).toEqual(['014_workspace_assistant_authority.sql'])
    expect(await migrate(sql)).toEqual([])
  })

  it('is additive: two new tables, and on existing tables only the two triggers that record endings', async () => {
    const after = await snapshot(sql)
    expect(after.tables.filter((t) => !before.tables.includes(t))).toEqual(NEW_014)
    const addedTriggers = after.triggers
      .filter((t) => !NEW_014.includes(t.relname as string) && !before.triggers.some((b) => b.tgname === t.tgname))
      .map((t) => `${t.relname}.${t.tgname}`)
    expect(addedTriggers.sort()).toEqual(ADDED_TRIGGERS)
    expect(after.functions.filter((f) => !before.functions.some((b) => b.proname === f.proname)).map((f) => f.proname).sort()).toEqual(ADDED_FUNCTIONS)
    expect(withoutNew(after, NEW_014, { triggers: ADDED_TRIGGERS, functions: ADDED_FUNCTIONS })).toEqual(before)
    expect(Object.values(before.rows).flat().length).toBeGreaterThan(4) // the comparison saw real data, a connection included
  })

  it('grants orbit_app only what the app needs, and nothing to PUBLIC or Supabase\'s API roles', async () => {
    const grants = await sql`
      SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
       WHERE table_schema = 'orbit' AND table_name IN ('workspace_assistant_policies', 'assistant_workspace_authorizations') AND grantee <> 'postgres' ORDER BY 1, 2, 3`
    expect(grants.map((g) => `${g.table_name} ${g.grantee} ${g.privilege_type}`)).toEqual([
      'assistant_workspace_authorizations orbit_app SELECT',
      'workspace_assistant_policies orbit_app SELECT',
    ])
    const columns = await sql`
      SELECT table_name, privilege_type, column_name FROM information_schema.column_privileges
       WHERE table_schema = 'orbit' AND table_name IN ('workspace_assistant_policies', 'assistant_workspace_authorizations') AND grantee = 'orbit_app' AND privilege_type IN ('INSERT', 'UPDATE') ORDER BY 1, 2, 3`
    expect(columns.map((c) => `${c.table_name} ${c.privilege_type} ${c.column_name}`)).toEqual([
      'assistant_workspace_authorizations INSERT capability',
      'assistant_workspace_authorizations INSERT connection_id',
      'assistant_workspace_authorizations INSERT membership_id',
      'assistant_workspace_authorizations INSERT policy_id',
      'assistant_workspace_authorizations INSERT user_id',
      'assistant_workspace_authorizations INSERT workspace_id',
      'assistant_workspace_authorizations UPDATE ended_at',
      'assistant_workspace_authorizations UPDATE ended_reason',
      'workspace_assistant_policies INSERT capability',
      'workspace_assistant_policies INSERT enabled_by',
      'workspace_assistant_policies INSERT workspace_id',
      'workspace_assistant_policies UPDATE disabled_at',
      'workspace_assistant_policies UPDATE disabled_by',
    ])
    for (const role of ['anon', 'authenticated', 'public']) {
      for (const table of NEW_014) {
        const [p] = await sql<{ any: boolean }[]>`SELECT has_table_privilege(${role}, ${`orbit.${table}`}, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any`
        expect(p!.any, `${role} on ${table}`).toBe(false)
      }
    }
  })
})
