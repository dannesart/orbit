// Migrations 013 (assistant connections), 014 (workspace assistant authority), 015 (workspace
// participation), 016 (Read Features) and 018 (Read Knowledge), each as it will meet a real database: one
// already at the migration before, with data. 013 and 014 must be additive (new tables; nothing that exists changes: no column, constraint,
// index, function, privilege or row; 014 adds only the two named triggers that record when authority
// ends). 015 adds one table and retires 014's authorizations: it supersedes those in force, keeps every
// ended one exactly, creates no participation from any, and changes nothing else that it doesn't name.
// 016, 018 and 025 each widen the policy's capability CHECK and change nothing else. 026 widens it too, adds
// two tables (the person's suggestion consents, and the suggestions waiting), and on existing tables only the
// trigger that ends a consent with its participation. 027 does the same for Knowledge suggestions (its own consents
// and the suggestions waiting), and gives a Knowledge revision an empty column for whose suggestion it came from.
// Each one's own constraints and privileges must hold.
import type postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createConnection } from '../server/assistant/connections'
import { assistantWorkspaceAuthority } from '../server/utils/assistant-authority'
import { migrate } from '../server/db/migrate'
import { createSession, setName, upsertAccount } from '../server/utils/accounts'
import { createWorkspace } from '../server/utils/workspaces'
import { startTestDatabase } from './db'

const NEW = ['assistant_connections', 'oauth_records']
const NEW_014 = ['assistant_workspace_authorizations', 'workspace_assistant_policies']
const ISSUER = 'https://orbi-t.netlify.app'
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'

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
    applied = await migrate(sql, { upTo: '014_workspace_assistant_authority.sql' })
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 014 alone, once', async () => {
    expect(applied).toEqual(['014_workspace_assistant_authority.sql'])
    expect(await migrate(sql, { upTo: '014_workspace_assistant_authority.sql' })).toEqual([])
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

describe('migration 015 (workspace participation) on a database at 014, with consent in every state', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  let sql: postgres.Sql
  let before: Awaited<ReturnType<typeof snapshot>>
  let afterMigration: Awaited<ReturnType<typeof snapshot>>
  let applied: string[]
  const OLD = 'assistant_workspace_authorizations'
  const PARTICIPATIONS = 'assistant_workspace_participations'
  const DROPPED_TRIGGERS = ['assistant_connections.assistant_connection_ended', 'memberships.assistant_membership_ended', 'workspace_assistant_policies.assistant_policy_disabled']
  const ADDED_TRIGGERS = ['assistant_connections.assistant_participation_connection_ended', 'memberships.assistant_participation_membership_ended']
  const ADDED_FUNCTIONS = ['assistant_participation_check', 'assistant_participation_end', 'assistant_participation_only_ends']
  const seed = { ada: '', ben: '', ws: '', ws2: '', adaConn: '', benConn: '', benGrant: 'g-ben', benMembership: '' }
  type Row = { id: string; ended_at: Date | null; ended_reason: string | null; [k: string]: unknown }
  let oldBefore: Row[] = []

  beforeAll(async () => {
    db = await startTestDatabase({ upTo: '014_workspace_assistant_authority.sql' })
    sql = db.sql
    seed.ada = (await upsertAccount(sql, 'auth-ada', 'ada@example.com')).id
    await setName(sql, seed.ada, 'Ada')
    seed.ben = (await upsertAccount(sql, 'auth-ben', 'ben@example.com')).id
    seed.ws = (await createWorkspace(sql, seed.ada, 'Existing')).id
    seed.ws2 = (await createWorkspace(sql, seed.ada, 'Second')).id
    const [m] = await sql<{ id: string }[]>`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${seed.ben}, ${seed.ws}, 'member') RETURNING id`
    seed.benMembership = m!.id
    await sql`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${seed.ben}, ${seed.ws2}, 'member')`
    const conn = (userId: string, grantId: string) => sql.begin((tx) => createConnection(tx, { userId, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))
    seed.adaConn = await conn(seed.ada, 'g-ada')
    seed.benConn = await conn(seed.ben, seed.benGrant)
    // As 014 had it: each workspace permits Read Definitions; Ben authorized in both, Ada in the first.
    for (const ws of [seed.ws, seed.ws2]) await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${ws}, 'read_definitions', ${seed.ada})`
    const authorize = async (userId: string, connectionId: string, ws: string) => sql`
      INSERT INTO orbit.assistant_workspace_authorizations (connection_id, user_id, workspace_id, membership_id, policy_id, capability)
      SELECT ${connectionId}, ${userId}, ${ws}, m.id, p.id, 'read_definitions'
        FROM orbit.memberships m JOIN orbit.workspace_assistant_policies p ON p.workspace_id = m.workspace_id AND p.disabled_at IS NULL
       WHERE m.user_id = ${userId} AND m.workspace_id = ${ws}`
    await authorize(seed.ben, seed.benConn, seed.ws) // in force: to be superseded
    await authorize(seed.ada, seed.adaConn, seed.ws)
    await sql`UPDATE orbit.assistant_workspace_authorizations SET ended_at = now(), ended_reason = 'revoked' WHERE connection_id = ${seed.adaConn}` // ended: revoked
    await authorize(seed.ben, seed.benConn, seed.ws2)
    await sql`UPDATE orbit.workspace_assistant_policies SET disabled_at = now(), disabled_by = ${seed.ada} WHERE workspace_id = ${seed.ws2}` // ended: policy_disabled
    oldBefore = await sql<Row[]>`SELECT * FROM orbit.assistant_workspace_authorizations ORDER BY authorized_at, id`
    expect(oldBefore.map((r) => r.ended_reason)).toEqual([null, 'revoked', 'policy_disabled'])
    before = await snapshot(sql)
    applied = await migrate(sql, { upTo: '015_workspace_participation.sql' })
    afterMigration = await snapshot(sql) // before any test changes anything
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 015 alone, once', async () => {
    expect(applied).toEqual(['015_workspace_participation.sql'])
    expect(await migrate(sql, { upTo: '015_workspace_participation.sql' })).toEqual([])
  })

  it('supersedes exactly the authorizations in force, keeps every ended one as it was, and creates no participation from any of them', async () => {
    const after = await sql<Row[]>`SELECT * FROM orbit.assistant_workspace_authorizations ORDER BY authorized_at, id`
    expect(after.map((r) => r.id)).toEqual(oldBefore.map((r) => r.id)) // nothing removed or added
    after.forEach((row, i) => {
      const was = oldBefore[i]!
      if (was.ended_at === null) {
        expect(row).toEqual({ ...was, ended_at: expect.any(Date), ended_reason: 'superseded' })
      } else {
        expect(row).toEqual(was) // history untouched, its reason and time included
      }
    })
    expect(await sql`SELECT 1 FROM orbit.${sql(PARTICIPATIONS)}`).toHaveLength(0)
    // Nothing old authorizes anything now, even where everything else still holds...
    expect(await assistantWorkspaceAuthority(sql, { issuer: ISSUER, grantId: seed.benGrant, userId: seed.ben, workspaceId: seed.ws, capability: 'read_definitions' })).toBeNull()
    // ...and enabling a capability again restores none of it.
    await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws2}, 'read_definitions', ${seed.ada})`
    expect(await assistantWorkspaceAuthority(sql, { issuer: ISSUER, grantId: seed.benGrant, userId: seed.ben, workspaceId: seed.ws2, capability: 'read_definitions' })).toBeNull()
    await sql`UPDATE orbit.workspace_assistant_policies SET disabled_at = now(), disabled_by = ${seed.ada} WHERE workspace_id = ${seed.ws2} AND disabled_at IS NULL`
  })

  it('changes nothing else: one new table, 014’s lifecycle triggers replaced, the old table read-only and its reasons widened', async () => {
    const after = afterMigration
    expect(after.tables.filter((t) => !before.tables.includes(t))).toEqual([PARTICIPATIONS])
    const triggers = (s: typeof before) => s.triggers.filter((t) => t.relname !== PARTICIPATIONS).map((t) => `${t.relname}.${t.tgname}`)
    expect(triggers(before).filter((t) => !triggers(after).includes(t)).sort()).toEqual(DROPPED_TRIGGERS)
    expect(triggers(after).filter((t) => !triggers(before).includes(t)).sort()).toEqual(ADDED_TRIGGERS)
    expect(before.functions.filter((f) => !after.functions.some((a) => a.proname === f.proname)).map((f) => f.proname)).toEqual(['assistant_authority_end'])
    expect(after.functions.filter((f) => !before.functions.some((b) => b.proname === f.proname)).map((f) => f.proname).sort()).toEqual(ADDED_FUNCTIONS)
    const reasons = after.constraints.find((c) => c.relname === OLD && c.conname === `${OLD}_ended_reason_check`)
    expect(reasons!.def).toMatch(/revoked.*policy_disabled.*membership_ended.*connection_ended.*superseded/)
    // Everything else, every row of every other table included, exactly as it was.
    const rest = (s: typeof before) => {
      const w = withoutNew(s, [PARTICIPATIONS], { triggers: [...DROPPED_TRIGGERS, ...ADDED_TRIGGERS], functions: ['assistant_authority_end', ...ADDED_FUNCTIONS] })
      const notOld = (name: unknown) => name !== OLD
      return {
        ...w,
        relations: w.relations.map((r) => (r.relname === OLD ? { ...r, acl: 'changed' } : r)),
        columns: w.columns.map((c) => (c.relname === OLD ? { ...c, acl: 'changed' } : c)),
        constraints: w.constraints.filter((c) => !(c.relname === OLD && c.conname === `${OLD}_ended_reason_check`)),
        rows: Object.fromEntries(Object.entries(w.rows).filter(([t]) => notOld(t))),
      }
    }
    expect(rest(after)).toEqual(rest(before))
    expect(Object.values(before.rows).flat().length).toBeGreaterThan(8) // the comparison saw real data
  })

  it('leaves the old authorizations readable by the app and writable by nobody, their history still guarded', async () => {
    const grants = await sql`
      SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
       WHERE table_schema = 'orbit' AND table_name IN (${OLD}, ${PARTICIPATIONS}) AND grantee <> 'postgres' ORDER BY 1, 2, 3`
    expect(grants.map((g) => `${g.table_name} ${g.grantee} ${g.privilege_type}`)).toEqual([
      `${OLD} orbit_app SELECT`,
      `${PARTICIPATIONS} orbit_app SELECT`,
    ])
    const columns = await sql`
      SELECT table_name, privilege_type, column_name FROM information_schema.column_privileges
       WHERE table_schema = 'orbit' AND table_name IN (${OLD}, ${PARTICIPATIONS}) AND grantee = 'orbit_app' AND privilege_type IN ('INSERT', 'UPDATE') ORDER BY 1, 2, 3`
    expect(columns.map((c) => `${c.table_name} ${c.privilege_type} ${c.column_name}`)).toEqual([
      `${PARTICIPATIONS} INSERT connection_id`,
      `${PARTICIPATIONS} INSERT membership_id`,
      `${PARTICIPATIONS} INSERT user_id`,
      `${PARTICIPATIONS} INSERT workspace_id`,
      `${PARTICIPATIONS} UPDATE ended_at`,
      `${PARTICIPATIONS} UPDATE ended_reason`,
    ])
    for (const role of ['anon', 'authenticated', 'public']) {
      const [p] = await sql<{ any: boolean }[]>`SELECT has_table_privilege(${role}, ${`orbit.${PARTICIPATIONS}`}, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') AS any`
      expect(p!.any, role).toBe(false)
    }
    await sql`SET ROLE orbit_app`
    try {
      expect((await sql`SELECT 1 FROM orbit.assistant_workspace_authorizations`).length).toBe(3)
      await expect(sql`UPDATE orbit.assistant_workspace_authorizations SET ended_reason = 'revoked' WHERE ended_reason = 'superseded'`).rejects.toThrow(/permission denied/)
      await expect(sql`INSERT INTO orbit.assistant_workspace_authorizations (connection_id, user_id, workspace_id, membership_id, policy_id, capability)
        SELECT connection_id, user_id, workspace_id, membership_id, policy_id, capability FROM orbit.assistant_workspace_authorizations LIMIT 1`).rejects.toThrow(/permission denied/)
    } finally {
      await sql`RESET ROLE`
    }
    // Even the owner of the schema can't rewrite an ended authorization: 014's guard still stands.
    await expect(sql`UPDATE orbit.assistant_workspace_authorizations SET ended_at = NULL, ended_reason = NULL WHERE ended_reason = 'superseded'`).rejects.toThrow(/has ended/)
  })

  it('keeps every lifecycle operation working as the app: a policy change ends nothing; leaving and disconnecting end participations, not old history', async () => {
    const history = async () => sql`SELECT to_jsonb(a)::text AS r FROM orbit.assistant_workspace_authorizations a ORDER BY 1`
    const kept = await history()
    await sql`SET ROLE orbit_app`
    try {
      const [p] = await sql<{ id: string }[]>`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
        VALUES (${seed.benConn}, ${seed.ben}, ${seed.ws}, ${seed.benMembership}) RETURNING id`
      const [m2] = await sql<{ id: string }[]>`SELECT id FROM orbit.memberships WHERE user_id = ${seed.ben} AND workspace_id = ${seed.ws2}`
      const [p2] = await sql<{ id: string }[]>`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
        VALUES (${seed.benConn}, ${seed.ben}, ${seed.ws2}, ${m2!.id}) RETURNING id`
      const reason = async (id: string) => (await sql<{ r: string | null }[]>`SELECT ended_reason AS r FROM orbit.assistant_workspace_participations WHERE id = ${id}`)[0]!.r
      await sql`UPDATE orbit.workspace_assistant_policies SET disabled_at = now(), disabled_by = ${seed.ada} WHERE workspace_id = ${seed.ws} AND disabled_at IS NULL`
      expect(await reason(p!.id)).toBeNull() // the policy ends no participation
      await sql`DELETE FROM orbit.memberships WHERE id = ${seed.benMembership}` // Ben leaves the first workspace
      expect(await reason(p!.id)).toBe('membership_ended')
      expect(await reason(p2!.id)).toBeNull()
      await sql`UPDATE orbit.assistant_connections SET ended_at = now(), ended_reason = 'disconnected' WHERE id = ${seed.benConn}`
      expect(await reason(p2!.id)).toBe('connection_ended')
      await sql`UPDATE orbit.assistant_connections SET ended_at = now(), ended_reason = 'disconnected' WHERE id = ${seed.adaConn}`
    } finally {
      await sql`RESET ROLE`
    }
    expect(await history()).toEqual(kept) // the old history, untouched by any of it
  })
})

describe('migration 016 (Read Features) on a database at 015, with policies and participations', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  let sql: postgres.Sql
  let before: Awaited<ReturnType<typeof snapshot>>
  let after: Awaited<ReturnType<typeof snapshot>>
  let applied: string[]
  const POLICIES = 'workspace_assistant_policies'
  const CHECK = `${POLICIES}_capability_check`
  const seed = { ada: '', ben: '', ws: '', ws2: '', benConn: '', benGrant: 'g-ben' }

  beforeAll(async () => {
    db = await startTestDatabase({ upTo: '015_workspace_participation.sql' })
    sql = db.sql
    seed.ada = (await upsertAccount(sql, 'auth-ada', 'ada@example.com')).id
    seed.ben = (await upsertAccount(sql, 'auth-ben', 'ben@example.com')).id
    seed.ws = (await createWorkspace(sql, seed.ada, 'Existing')).id
    seed.ws2 = (await createWorkspace(sql, seed.ada, 'Second')).id
    for (const ws of [seed.ws, seed.ws2]) await sql`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${seed.ben}, ${ws}, 'member')`
    seed.benConn = await sql.begin((tx) => createConnection(tx, { userId: seed.ben, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId: seed.benGrant, scope: 'orbit:connect' }))
    // Read Definitions permitted in the first (in force) and once in the second (since disabled); Ben's assistant takes part in both.
    for (const ws of [seed.ws, seed.ws2]) await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${ws}, 'read_definitions', ${seed.ada})`
    await sql`UPDATE orbit.workspace_assistant_policies SET disabled_at = now(), disabled_by = ${seed.ada} WHERE workspace_id = ${seed.ws2}`
    for (const ws of [seed.ws, seed.ws2]) {
      await sql`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
        SELECT ${seed.benConn}, ${seed.ben}, ${ws}, m.id FROM orbit.memberships m WHERE m.user_id = ${seed.ben} AND m.workspace_id = ${ws}`
    }
    // Before 016, Read Features can't be permitted at all.
    await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'read_features', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
    before = await snapshot(sql)
    applied = await migrate(sql, { upTo: '016_read_features_capability.sql' })
    after = await snapshot(sql)
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 016 alone, once', async () => {
    expect(applied).toEqual(['016_read_features_capability.sql'])
    expect(await migrate(sql, { upTo: '016_read_features_capability.sql' })).toEqual([])
  })

  it('changes nothing but the policy’s capability CHECK, which now allows Read Features too', async () => {
    const def = (s: typeof before) => s.constraints.find((c) => c.relname === POLICIES && c.conname === CHECK)?.def
    expect(def(before)).toMatch(/'read_definitions'/)
    expect(def(before)).not.toMatch(/read_features/)
    expect(def(after)).toMatch(/'read_definitions'.*'read_features'/)
    const rest = (s: typeof before) => ({ ...s, constraints: s.constraints.filter((c) => !(c.relname === POLICIES && c.conname === CHECK)) })
    expect(rest(after)).toEqual(rest(before)) // every row, privilege, trigger and function included
    expect(Object.values(before.rows).flat().length).toBeGreaterThan(6) // the comparison saw real data
  })

  it('permits nothing by itself: Read Features is disabled everywhere until an owner enables it, and existing participations then cover it', async () => {
    const authority = (workspaceId: string, capability: 'read_definitions' | 'read_features') =>
      assistantWorkspaceAuthority(sql, { issuer: ISSUER, grantId: seed.benGrant, userId: seed.ben, workspaceId, capability })
    expect(await authority(seed.ws, 'read_features')).toBeNull()
    expect(await authority(seed.ws, 'read_definitions')).not.toBeNull() // what was permitted stays permitted
    await sql`SET ROLE orbit_app`
    try {
      await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws2}, 'read_features', ${seed.ada})`
      await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws2}, 'write_features', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
    } finally {
      await sql`RESET ROLE`
    }
    expect(await authority(seed.ws2, 'read_features')).not.toBeNull() // Ben's participation, given before 016, covers it
    expect(await authority(seed.ws2, 'read_definitions')).toBeNull() // independent: still disabled there
  })
})

describe('migration 018 (Read Knowledge) on a database at 017, with policies, participations and Knowledge', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  let sql: postgres.Sql
  let before: Awaited<ReturnType<typeof snapshot>>
  let after: Awaited<ReturnType<typeof snapshot>>
  let applied: string[]
  const POLICIES = 'workspace_assistant_policies'
  const CHECK = `${POLICIES}_capability_check`
  const seed = { ada: '', ben: '', ws: '', benGrant: 'g-ben' }

  beforeAll(async () => {
    db = await startTestDatabase({ upTo: '017_knowledge.sql' })
    sql = db.sql
    seed.ada = (await upsertAccount(sql, 'auth-ada', 'ada@example.com')).id
    seed.ben = (await upsertAccount(sql, 'auth-ben', 'ben@example.com')).id
    seed.ws = (await createWorkspace(sql, seed.ada, 'Existing')).id
    await sql`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${seed.ben}, ${seed.ws}, 'member')`
    const benConn = await sql.begin((tx) => createConnection(tx, { userId: seed.ben, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId: seed.benGrant, scope: 'orbit:connect' }))
    for (const c of ['read_definitions', 'read_features']) await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, ${c}, ${seed.ada})`
    await sql`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
      SELECT ${benConn}, ${seed.ben}, ${seed.ws}, m.id FROM orbit.memberships m WHERE m.user_id = ${seed.ben} AND m.workspace_id = ${seed.ws}`
    // A document as 017 has them, written directly: today's code reads columns later migrations add.
    await sql.begin(async (tx) => {
      const [doc] = await tx<{ id: string }[]>`INSERT INTO orbit.knowledge_documents (workspace_id, created_by) VALUES (${seed.ws}, ${seed.ada}) RETURNING id`
      await tx`INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, description, content, created_by) VALUES (${doc!.id}, ${seed.ws}, 1, 'Principles', '', 'Be kind.', ${seed.ada})`
    })
    // Before 018, Read Knowledge can't be permitted at all.
    await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'read_knowledge', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
    before = await snapshot(sql)
    applied = await migrate(sql, { upTo: '018_read_knowledge_capability.sql' })
    after = await snapshot(sql)
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 018 alone, once', async () => {
    expect(applied).toEqual(['018_read_knowledge_capability.sql'])
    expect(await migrate(sql, { upTo: '018_read_knowledge_capability.sql' })).toEqual([])
  })

  it('changes nothing but the policy’s capability CHECK, which now allows Read Knowledge too', async () => {
    const def = (s: typeof before) => s.constraints.find((c) => c.relname === POLICIES && c.conname === CHECK)?.def
    expect(def(before)).not.toMatch(/read_knowledge/)
    expect(def(after)).toMatch(/'read_definitions'.*'read_features'.*'read_knowledge'/)
    const rest = (s: typeof before) => ({ ...s, constraints: s.constraints.filter((c) => !(c.relname === POLICIES && c.conname === CHECK)) })
    expect(rest(after)).toEqual(rest(before)) // every row (Knowledge included), privilege, trigger and function
    expect(Object.values(before.rows).flat().length).toBeGreaterThan(6)
  })

  it('permits nothing by itself; once the owner enables it, the existing participation covers it, independently of the others', async () => {
    const authority = (capability: 'read_definitions' | 'read_features' | 'read_knowledge') =>
      assistantWorkspaceAuthority(sql, { issuer: ISSUER, grantId: seed.benGrant, userId: seed.ben, workspaceId: seed.ws, capability })
    expect(await authority('read_knowledge')).toBeNull()
    await sql`SET ROLE orbit_app`
    try {
      await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'read_knowledge', ${seed.ada})`
      await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'write_knowledge', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
    } finally {
      await sql`RESET ROLE`
    }
    for (const c of ['read_definitions', 'read_features', 'read_knowledge'] as const) expect(await authority(c), c).not.toBeNull()
  })
})

describe('migration 025 (Read Workflows) on a database at 024, with every capability permitted and a participation in force', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  let sql: postgres.Sql
  let before: Awaited<ReturnType<typeof snapshot>>
  let after: Awaited<ReturnType<typeof snapshot>>
  let applied: string[]
  const POLICIES = 'workspace_assistant_policies'
  const CHECK = `${POLICIES}_capability_check`
  const seed = { ada: '', ben: '', ws: '', benGrant: 'g-ben-wf' }
  const authority = (capability: 'read_definitions' | 'read_features' | 'read_knowledge' | 'read_workflows') =>
    assistantWorkspaceAuthority(sql, { issuer: ISSUER, grantId: seed.benGrant, userId: seed.ben, workspaceId: seed.ws, capability })

  beforeAll(async () => {
    db = await startTestDatabase({ upTo: '024_test_runs.sql' })
    sql = db.sql
    seed.ada = (await upsertAccount(sql, 'auth-ada', 'ada@example.com')).id
    seed.ben = (await upsertAccount(sql, 'auth-ben', 'ben@example.com')).id
    seed.ws = (await createWorkspace(sql, seed.ada, 'Existing')).id
    await sql`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${seed.ben}, ${seed.ws}, 'member')`
    const benConn = await sql.begin((tx) => createConnection(tx, { userId: seed.ben, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId: seed.benGrant, scope: 'orbit:connect' }))
    // Every capability there is today permitted, and Ben's assistant already takes part: none of it may reach Read Workflows.
    for (const c of ['read_definitions', 'read_features', 'read_knowledge']) await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, ${c}, ${seed.ada})`
    await sql`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
      SELECT ${benConn}, ${seed.ben}, ${seed.ws}, m.id FROM orbit.memberships m WHERE m.user_id = ${seed.ben} AND m.workspace_id = ${seed.ws}`
    // Before 025, Read Workflows can't be permitted at all.
    await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'read_workflows', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
    before = await snapshot(sql)
    applied = await migrate(sql, { upTo: '025_read_workflows_capability.sql' })
    after = await snapshot(sql)
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 025 alone, once', async () => {
    expect(applied).toEqual(['025_read_workflows_capability.sql'])
    expect(await migrate(sql, { upTo: '025_read_workflows_capability.sql' })).toEqual([])
  })

  it('changes nothing but the policy’s capability CHECK, which now allows Read Workflows too', async () => {
    const def = (s: typeof before) => s.constraints.find((c) => c.relname === POLICIES && c.conname === CHECK)?.def
    expect(def(before)).not.toMatch(/read_workflows/)
    expect(def(after)).toMatch(/'read_definitions'.*'read_features'.*'read_knowledge'.*'read_workflows'/)
    const rest = (s: typeof before) => ({ ...s, constraints: s.constraints.filter((c) => !(c.relname === POLICIES && c.conname === CHECK)) })
    expect(rest(after)).toEqual(rest(before)) // every row, privilege, trigger and function
  })

  it('gives no existing connection anything: only the owner’s explicit permission lets the participation in force cover it', async () => {
    expect(await authority('read_workflows')).toBeNull() // every other capability permitted, a participation in force: still nothing
    for (const c of ['read_definitions', 'read_features', 'read_knowledge'] as const) expect(await authority(c), c).not.toBeNull()
    await sql`SET ROLE orbit_app`
    try {
      await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'read_workflows', ${seed.ada})`
      await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'write_workflows', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
    } finally {
      await sql`RESET ROLE`
    }
    expect(await authority('read_workflows')).not.toBeNull()
  })
})

describe('migration 026 (Suggest Test cases) on a database at 025, with every capability permitted and a participation in force', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  let sql: postgres.Sql
  let before: Awaited<ReturnType<typeof snapshot>>
  let after: Awaited<ReturnType<typeof snapshot>>
  let applied: string[]
  const POLICIES = 'workspace_assistant_policies'
  const CHECK = `${POLICIES}_capability_check`
  const NEW_026 = ['assistant_suggestion_consents', 'test_case_suggestions']
  const FUNCTIONS_026 = ['assistant_suggestion_consent_check', 'assistant_suggestion_consent_only_ends', 'assistant_suggestion_consent_end', 'test_case_suggestions_check', 'test_case_suggestions_unchanged']
  const TRIGGER_026 = 'assistant_workspace_participations.assistant_suggestion_consent_participation_ended'
  const seed = { ada: '', ben: '', ws: '', benGrant: 'g-ben-sg', participation: '' }
  const authority = (capability: 'read_workflows' | 'suggest_test_cases') =>
    assistantWorkspaceAuthority(sql, { issuer: ISSUER, grantId: seed.benGrant, userId: seed.ben, workspaceId: seed.ws, capability })

  beforeAll(async () => {
    db = await startTestDatabase({ upTo: '025_read_workflows_capability.sql' })
    sql = db.sql
    seed.ada = (await upsertAccount(sql, 'auth-ada', 'ada@example.com')).id
    seed.ben = (await upsertAccount(sql, 'auth-ben', 'ben@example.com')).id
    seed.ws = (await createWorkspace(sql, seed.ada, 'Existing')).id
    await sql`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${seed.ben}, ${seed.ws}, 'admin')`
    const benConn = await sql.begin((tx) => createConnection(tx, { userId: seed.ben, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId: seed.benGrant, scope: 'orbit:connect' }))
    // Every capability there is today permitted, and Ben's assistant already takes part: none of it may reach suggestions.
    for (const c of ['read_definitions', 'read_features', 'read_knowledge', 'read_workflows']) await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, ${c}, ${seed.ada})`
    const [p] = await sql<{ id: string }[]>`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
      SELECT ${benConn}, ${seed.ben}, ${seed.ws}, m.id FROM orbit.memberships m WHERE m.user_id = ${seed.ben} AND m.workspace_id = ${seed.ws} RETURNING id`
    seed.participation = p!.id
    // Before 026, Suggest Test cases can't be permitted at all.
    await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'suggest_test_cases', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
    before = await snapshot(sql)
    applied = await migrate(sql, { upTo: '026_test_case_suggestions.sql' })
    after = await snapshot(sql)
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 026 alone, once', async () => {
    expect(applied).toEqual(['026_test_case_suggestions.sql'])
    expect(await migrate(sql, { upTo: '026_test_case_suggestions.sql' })).toEqual([])
  })

  it('is additive: the policy’s CHECK allows Suggest Test cases too, two new tables, and on existing tables only the trigger that ends a consent with its participation', async () => {
    const def = (s: typeof before) => s.constraints.find((c) => c.relname === POLICIES && c.conname === CHECK)?.def
    expect(def(before)).not.toMatch(/suggest_test_cases/)
    expect(def(after)).toMatch(/'read_definitions'.*'read_features'.*'read_knowledge'.*'read_workflows'.*'suggest_test_cases'/)
    expect(after.tables.filter((t) => !before.tables.includes(t))).toEqual(NEW_026)
    expect(after.triggers.filter((t) => !NEW_026.includes(t.relname) && !before.triggers.some((b) => b.tgname === t.tgname)).map((t) => `${t.relname}.${t.tgname}`)).toEqual([TRIGGER_026])
    const rest = (s: typeof before) => {
      const w = withoutNew(s, NEW_026, { triggers: [TRIGGER_026], functions: FUNCTIONS_026 })
      return { ...w, constraints: w.constraints.filter((c) => !(c.relname === POLICIES && c.conname === CHECK)) }
    }
    expect(rest(after)).toEqual(rest(before)) // every existing row, column, privilege, trigger and function
    expect(after.rows.assistant_suggestion_consents).toEqual([]) // no consent made from anything
    expect(after.rows.test_case_suggestions).toEqual([])
  })

  it('grants orbit_app only what the app needs: suggestions are read, made and deleted, never changed; consents only ever end', async () => {
    const can = async (table: string, privilege: string, role = 'orbit_app') =>
      (await sql<{ ok: boolean }[]>`SELECT has_table_privilege(${role}, ${`orbit.${table}`}, ${privilege}) AS ok`)[0]!.ok
    expect([await can('test_case_suggestions', 'SELECT'), await can('test_case_suggestions', 'DELETE'), await can('test_case_suggestions', 'UPDATE')]).toEqual([true, true, false])
    expect([await can('assistant_suggestion_consents', 'SELECT'), await can('assistant_suggestion_consents', 'DELETE')]).toEqual([true, false])
    for (const role of ['anon', 'authenticated']) for (const t of NEW_026) expect(await can(t, 'SELECT', role), `${role} ${t}`).toBe(false)
  })

  it('gives no existing connection anything: not the owner’s permission alone, only with the person’s own consent', async () => {
    expect(await authority('suggest_test_cases')).toBeNull() // every read permitted, a participation in force: nothing
    expect(await authority('read_workflows')).not.toBeNull()
    await sql`SET ROLE orbit_app`
    try {
      await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'suggest_test_cases', ${seed.ada})`
      await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'write_test_cases', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
      expect(await authority('suggest_test_cases')).toBeNull() // permitted now, but the person hasn't consented
      await sql`INSERT INTO orbit.assistant_suggestion_consents (participation_id) VALUES (${seed.participation})`
      expect(await authority('suggest_test_cases')).not.toBeNull()
    } finally {
      await sql`RESET ROLE`
    }
  })
})

describe('migration 027 (Suggest Knowledge changes) on a database at 026, with everything permitted, access that includes Test case suggestions, and Knowledge', () => {
  let db: Awaited<ReturnType<typeof startTestDatabase>>
  let sql: postgres.Sql
  let before: Awaited<ReturnType<typeof snapshot>>
  let after: Awaited<ReturnType<typeof snapshot>>
  let applied: string[]
  const POLICIES = 'workspace_assistant_policies'
  const CHECK = `${POLICIES}_capability_check`
  const NEW_027 = ['assistant_knowledge_suggestion_consents', 'knowledge_suggestions']
  const FUNCTIONS_027 = ['assistant_knowledge_suggestion_consent_end', 'knowledge_suggestions_check', 'knowledge_suggestions_unchanged', 'knowledge_revisions_provenance']
  const TRIGGERS_027 = ['assistant_workspace_participations.assistant_knowledge_suggestion_consent_participation_ended', 'knowledge_revisions.knowledge_revisions_provenance']
  const seed = { ada: '', ben: '', ws: '', benGrant: 'g-ben-kn', participation: '', membership: '', document: '' }
  const authority = (capability: 'read_knowledge' | 'suggest_test_cases' | 'suggest_knowledge_changes') =>
    assistantWorkspaceAuthority(sql, { issuer: ISSUER, grantId: seed.benGrant, userId: seed.ben, workspaceId: seed.ws, capability })
  /** A revision as the application deployed before 027 writes it: it names its own columns, and knows no other. */
  const saveAsBefore = (revision: number, content: string) => sql`
    INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, description, content, created_by) VALUES (${seed.document}, ${seed.ws}, ${revision}, 'Principles', '', ${content}, ${seed.ben})`

  beforeAll(async () => {
    db = await startTestDatabase({ upTo: '026_test_case_suggestions.sql' })
    sql = db.sql
    seed.ada = (await upsertAccount(sql, 'auth-ada', 'ada@example.com')).id
    seed.ben = (await upsertAccount(sql, 'auth-ben', 'ben@example.com')).id
    seed.ws = (await createWorkspace(sql, seed.ada, 'Existing')).id
    seed.membership = (await sql<{ id: string }[]>`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${seed.ben}, ${seed.ws}, 'admin') RETURNING id`)[0]!.id
    const benConn = await sql.begin((tx) => createConnection(tx, { userId: seed.ben, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId: seed.benGrant, scope: 'orbit:connect' }))
    // Everything there is today permitted; Ben, a steward who may write Knowledge, has given his assistant all there is to give: none of it may reach Knowledge changes.
    for (const c of ['read_definitions', 'read_features', 'read_knowledge', 'read_workflows', 'suggest_test_cases']) await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, ${c}, ${seed.ada})`
    seed.participation = (await sql<{ id: string }[]>`INSERT INTO orbit.assistant_workspace_participations (connection_id, user_id, workspace_id, membership_id)
      VALUES (${benConn}, ${seed.ben}, ${seed.ws}, ${seed.membership}) RETURNING id`)[0]!.id
    await sql`INSERT INTO orbit.assistant_suggestion_consents (participation_id) VALUES (${seed.participation})`
    await sql.begin(async (tx) => {
      seed.document = (await tx<{ id: string }[]>`INSERT INTO orbit.knowledge_documents (workspace_id, created_by) VALUES (${seed.ws}, ${seed.ada}) RETURNING id`)[0]!.id
      await tx`INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, description, content, created_by) VALUES (${seed.document}, ${seed.ws}, 1, 'Principles', '', 'Be kind.', ${seed.ada})`
    })
    await expect(sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'suggest_knowledge_changes', ${seed.ada})`).rejects.toThrow(new RegExp(CHECK))
    before = await snapshot(sql)
    applied = await migrate(sql, { upTo: '027_knowledge_suggestions.sql' })
    after = await snapshot(sql)
  }, 60_000)
  afterAll(() => db?.close())

  it('applies 027 alone, once', async () => {
    expect(applied).toEqual(['027_knowledge_suggestions.sql'])
    expect(await migrate(sql, { upTo: '027_knowledge_suggestions.sql' })).toEqual([])
  })

  it('is additive: one more capability, two new tables, one empty column on revisions, and two triggers; nothing else, and no row changes', async () => {
    const def = (s: typeof before) => s.constraints.find((c) => c.relname === POLICIES && c.conname === CHECK)?.def
    expect(def(before)).not.toMatch(/suggest_knowledge_changes/)
    expect(def(after)).toMatch(/'read_definitions'.*'read_features'.*'read_knowledge'.*'read_workflows'.*'suggest_test_cases'.*'suggest_knowledge_changes'/)
    expect(after.tables.filter((t) => !before.tables.includes(t))).toEqual(NEW_027)
    expect(after.triggers.filter((t) => !NEW_027.includes(t.relname) && !before.triggers.some((b) => b.tgname === t.tgname)).map((t) => `${t.relname}.${t.tgname}`).sort()).toEqual(TRIGGERS_027)
    const added = after.columns.filter((c) => !NEW_027.some((t) => String(c.relname).startsWith(t)) && !before.columns.some((b) => b.relname === c.relname && b.attname === c.attname))
    expect(added.map((c) => `${c.relname}.${c.attname}`)).toEqual(['knowledge_revisions.suggested_by'])
    // Every revision saved before says nothing about an assistant, and is otherwise exactly as it was.
    const revisions = (s: typeof before) => (s.rows.knowledge_revisions as string[]).map((r) => JSON.parse(r) as Record<string, unknown>)
    expect(revisions(after)).toEqual(revisions(before).map((r) => ({ ...r, suggested_by: null })))
    const rest = (s: typeof before) => {
      const w = withoutNew(s, NEW_027, { triggers: TRIGGERS_027, functions: FUNCTIONS_027 })
      return {
        ...w,
        constraints: w.constraints.filter((c) => !(c.relname === POLICIES && c.conname === CHECK) && c.conname !== 'knowledge_revisions_suggested_by'),
        columns: w.columns.filter((c) => !(c.relname === 'knowledge_revisions' && c.attname === 'suggested_by')),
        rows: { ...w.rows, knowledge_revisions: null },
      }
    }
    expect(rest(after)).toEqual(rest(before)) // every other row, column, privilege, trigger and function
    expect(after.rows.assistant_knowledge_suggestion_consents).toEqual([]) // no consent made from anything
    expect(after.rows.knowledge_suggestions).toEqual([])
  })

  it('leaves the application deployed before it working: its saves are as they were, and what it reads is still there', async () => {
    await sql`SET ROLE orbit_app`
    try {
      await saveAsBefore(2, 'Be kind, and clear.')
      expect(await sql`SELECT revision, suggested_by FROM orbit.knowledge_revisions WHERE document_id = ${seed.document} ORDER BY revision`).toEqual([{ revision: 1, suggested_by: null }, { revision: 2, suggested_by: null }])
    } finally {
      await sql`RESET ROLE`
    }
  })

  it('grants orbit_app only what the app needs: suggestions are read, made and deleted, never changed, and never made to say who made them', async () => {
    const can = async (table: string, privilege: string, role = 'orbit_app') =>
      (await sql<{ ok: boolean }[]>`SELECT has_table_privilege(${role}, ${`orbit.${table}`}, ${privilege}) AS ok`)[0]!.ok
    const column = async (table: string, name: string, privilege: string) =>
      (await sql<{ ok: boolean }[]>`SELECT has_column_privilege('orbit_app', ${`orbit.${table}`}, ${name}, ${privilege}) AS ok`)[0]!.ok
    expect([await can('knowledge_suggestions', 'SELECT'), await can('knowledge_suggestions', 'DELETE'), await can('knowledge_suggestions', 'UPDATE')]).toEqual([true, true, false])
    for (const c of ['id', 'issuer', 'assistant', 'created_at']) expect(await column('knowledge_suggestions', c, 'INSERT'), c).toBe(false)
    expect([await can('assistant_knowledge_suggestion_consents', 'SELECT'), await can('assistant_knowledge_suggestion_consents', 'DELETE')]).toEqual([true, false])
    expect([await column('knowledge_revisions', 'suggested_by', 'INSERT'), await column('knowledge_revisions', 'suggested_by', 'UPDATE')]).toEqual([true, false])
    for (const role of ['anon', 'authenticated']) for (const t of NEW_027) expect(await can(t, 'SELECT', role), `${role} ${t}`).toBe(false)
  })

  it('gives no existing connection anything: not the owner’s permission, nor a consent to Test cases; only the person’s own consent to this', async () => {
    expect(await authority('suggest_knowledge_changes')).toBeNull()
    for (const c of ['read_knowledge', 'suggest_test_cases'] as const) expect(await authority(c), c).not.toBeNull() // what it had, it has
    await sql`SET ROLE orbit_app`
    try {
      await sql`INSERT INTO orbit.workspace_assistant_policies (workspace_id, capability, enabled_by) VALUES (${seed.ws}, 'suggest_knowledge_changes', ${seed.ada})`
      expect(await authority('suggest_knowledge_changes')).toBeNull() // permitted now, but the person hasn't consented
      await sql`INSERT INTO orbit.assistant_knowledge_suggestion_consents (participation_id) VALUES (${seed.participation})`
      expect(await authority('suggest_knowledge_changes')).not.toBeNull()
    } finally {
      await sql`RESET ROLE`
    }
  })

  it('holds its own rules, whatever code writes: who and where from the connection, one place, never changed, and provenance only from a suggestion that waits', async () => {
    const suggest = (over: Record<string, unknown> = {}) => sql`INSERT INTO orbit.knowledge_suggestions ${sql({
      workspace_id: seed.ws, document_id: seed.document, base_revision: 2, user_id: seed.ben, membership_id: seed.membership, participation_id: seed.participation,
      title: 'Principles', description: '', content: 'Be kind, clear and brave.', reason: 'You asked for courage.', ...over,
    } as unknown as Record<string, string>)} RETURNING issuer, assistant`
    const provenance = (revision: number, by: string, assistant: string) => sql`
      INSERT INTO orbit.knowledge_revisions (document_id, workspace_id, revision, title, description, content, created_by, suggested_by) VALUES (${seed.document}, ${seed.ws}, ${revision}, 'Principles', '', ${'r' + revision}, ${by}, ${assistant})`
    await expect(provenance(3, seed.ben, 'claude.ai')).rejects.toThrow(/isn't waiting/) // none waits
    await expect(suggest({ base_revision: 9 })).rejects.toThrow(/knowledge_suggestions_base/)
    await expect(suggest({ user_id: seed.ada })).rejects.toThrow(/membership/)
    await expect(suggest({ content: 'a\r\nb' })).rejects.toThrow(/knowledge_suggestions_content/)
    await expect(suggest({ reason: '' })).rejects.toThrow(/knowledge_suggestions_reason/)
    expect(await suggest({ issuer: 'https://elsewhere.example', assistant: 'elsewhere.example' })).toEqual([{ issuer: ISSUER, assistant: 'claude.ai' }]) // the connection's, even for the superuser
    await expect(suggest({ content: 'Another' })).rejects.toThrow(/knowledge_suggestions_one_waiting/)
    await expect(sql`UPDATE orbit.knowledge_suggestions SET content = 'Changed'`).rejects.toThrow(/can't be changed/)
    await expect(provenance(3, seed.ada, 'claude.ai')).rejects.toThrow(/isn't waiting/) // someone else's suggestion
    await expect(provenance(3, seed.ben, 'chatgpt.com')).rejects.toThrow(/isn't waiting/) // another assistant's
    await provenance(3, seed.ben, 'claude.ai')
    await expect(provenance(4, seed.ben, 'claude.ai')).rejects.toThrow(/isn't waiting/) // prepared from revision 2, not 3
    // Its person's access ending ends the consent with it, whatever ended it; what waits stays theirs, until they no longer belong.
    await sql`UPDATE orbit.assistant_workspace_participations SET ended_at = now(), ended_reason = 'revoked' WHERE id = ${seed.participation}`
    expect(await sql`SELECT ended_reason FROM orbit.assistant_knowledge_suggestion_consents`).toEqual([{ ended_reason: 'participation_ended' }])
    expect(await sql`SELECT ended_reason FROM orbit.assistant_suggestion_consents`).toEqual([{ ended_reason: 'participation_ended' }])
    expect(await sql`SELECT 1 FROM orbit.knowledge_suggestions`).toHaveLength(1)
    await sql`DELETE FROM orbit.memberships WHERE id = ${seed.membership}`
    expect(await sql`SELECT 1 FROM orbit.knowledge_suggestions`).toHaveLength(0)
    expect(await sql`SELECT suggested_by FROM orbit.knowledge_revisions WHERE document_id = ${seed.document} ORDER BY revision`).toEqual([{ suggested_by: null }, { suggested_by: null }, { suggested_by: 'claude.ai' }]) // the record stays
  })
})
