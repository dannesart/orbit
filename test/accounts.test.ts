import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { migrate } from '../server/db/migrate'
import {
  SESSION_TTL_MS,
  createSession,
  deleteSession,
  EMAIL_MAX,
  parseEmail,
  parseName,
  resolveSession,
  setName,
  upsertAccount,
} from '../server/utils/accounts'
import { startTestDatabase } from './db'

let testDb: Awaited<ReturnType<typeof startTestDatabase>>
beforeAll(async () => { testDb = await startTestDatabase() })
afterAll(() => testDb.close())

describe('upsertAccount', () => {
  it('links one Orbit user to one Supabase identity', async () => {
    const first = await upsertAccount(testDb.sql, 'supabase-user-1', 'ada@example.com')
    const again = await upsertAccount(testDb.sql, 'supabase-user-1', 'ada@example.com')
    const other = await upsertAccount(testDb.sql, 'supabase-user-2', 'grace@example.com')

    expect(again.id).toBe(first.id)
    expect(other.id).not.toBe(first.id)
  })

  it('follows an email change on the identity without creating a new user', async () => {
    const before = await upsertAccount(testDb.sql, 'supabase-user-3', 'ada@old.example')
    const after = await upsertAccount(testDb.sql, 'supabase-user-3', 'ada@new.example')
    expect(after).toEqual({ id: before.id, email: 'ada@new.example', name: null })
  })
})

describe('sessions', () => {
  it('resolves to its account, in any number of browsers at once', async () => {
    const ada = await upsertAccount(testDb.sql, 'supabase-ada', 'ada@example.com')
    const laptop = await createSession(testDb.sql, ada.id)
    const phone = await createSession(testDb.sql, ada.id)

    expect(await resolveSession(testDb.sql, laptop)).toEqual(ada)
    expect(await resolveSession(testDb.sql, phone)).toEqual(ada)
  })

  it('stores only a hash of the token', async () => {
    const user = await upsertAccount(testDb.sql, 'supabase-hash', 'hash@example.com')
    const token = await createSession(testDb.sql, user.id)
    const rows = await testDb.sql<{ token_hash: string }[]>`SELECT token_hash FROM orbit.sessions WHERE user_id = ${user.id}`
    expect(rows).toHaveLength(1)
    expect(rows[0]!.token_hash).not.toContain(token)
  })

  it('rejects unknown, expired and signed-out sessions', async () => {
    const ada = await upsertAccount(testDb.sql, 'supabase-expiry', 'expiry@example.com')
    const token = await createSession(testDb.sql, ada.id)

    expect(await resolveSession(testDb.sql, 'not-a-token')).toBeNull()
    expect(await resolveSession(testDb.sql, token, Date.now() + SESSION_TTL_MS + 1)).toBeNull()

    await deleteSession(testDb.sql, token)
    expect(await resolveSession(testDb.sql, token)).toBeNull()
  })

  // Exactly at the boundary, from fixed instants rather than the wall clock (#46): a session is valid
  // strictly before its expiry, to the millisecond, so milliseconds survive the trip through the database.
  it('expires exactly at its expiry, to the millisecond', async () => {
    const ada = await upsertAccount(testDb.sql, 'subject-boundary', 'boundary@example.com')
    const createdAt = Date.UTC(2026, 10, 30, 10, 58, 12, 345) // an instant with milliseconds
    const token = await createSession(testDb.sql, ada.id, createdAt)
    const expiresAt = createdAt + SESSION_TTL_MS
    expect(await resolveSession(testDb.sql, token, expiresAt - 1)).toEqual(ada)
    expect(await resolveSession(testDb.sql, token, expiresAt)).toBeNull()
    expect(await resolveSession(testDb.sql, token, expiresAt + 1)).toBeNull()
  })
})

describe('parseEmail', () => {
  it('normalizes and validates', () => {
    expect(parseEmail('  Ada@Example.COM ')).toBe('ada@example.com')
    for (const bad of ['', 'ada', 'ada@', '@example.com', 'a b@example.com', 42, null]) {
      expect(parseEmail(bad)).toBeNull()
    }
    for (const bad of ['a@b.', 'a@.b', 'a@@b.c', 'a@b@c.d', 'a@b\u00a0.c', 'a\t@b.c']) expect(parseEmail(bad), bad).toBeNull()
    for (const good of ['a@b.c', 'a@.b.c', 'a@b..c', 'first.last@sub.example.co']) expect(parseEmail(good), good).toBe(good)
    expect(parseEmail(`${'a'.repeat(EMAIL_MAX - 6)}@ex.se`)).toHaveLength(EMAIL_MAX)
    expect(parseEmail(`${'a'.repeat(EMAIL_MAX - 5)}@ex.se`)).toBeNull()
  })

  it('decides exactly as the rule it has always had, for any text', () => {
    // The rule as a pattern (one @, no spaces, a dot inside the domain), for comparison only: on short
    // texts, where it is quick.
    const rule = (input: unknown) => {
      const email = typeof input === 'string' ? input.trim().toLowerCase() : ''
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= EMAIL_MAX ? email : null
    }
    const letters = ['a', 'B', '.', '@', ' ', '\t', '\n', '\u00a0', '\u2028', '\u0130', '-', '+']
    let seed = 7
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    for (let i = 0; i < 20_000; i++) {
      let text = ''
      for (let n = Math.floor(next() * 14); n > 0; n--) text += letters[Math.floor(next() * letters.length)]
      expect(parseEmail(text), JSON.stringify(text)).toBe(rule(text))
    }
  })

  it('takes time in proportion to what it is given, however it is shaped', () => {
    const shapes = (n: number) => [
      `a@${'.'.repeat(n)} x`,
      `a@${'a.'.repeat(n / 2)}`,
      `${'a'.repeat(n)}@`,
      '@'.repeat(n),
      `${'a'.repeat(n)}@b.c`,
    ]
    const started = performance.now()
    for (const text of shapes(1_000_000)) expect(parseEmail(text)).toBeNull()
    expect(parseEmail(`${' '.repeat(1_000_000)}A@B.C${' '.repeat(1_000_000)}`)).toBe('a@b.c') // spaces around: trimmed, as ever
    // Several megabytes of hostile text, judged in well under a second (the old pattern: minutes).
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('parseName', () => {
  it('accepts the names people actually use, tidied', () => {
    for (const name of ['Ada', 'Daniel Mårtensson', 'Zoë', '李小龙', 'O’Brien', 'Jean-Luc', 'Prince']) {
      expect(parseName(name)).toEqual({ name })
    }
    expect(parseName('  Grace   Hopper ')).toEqual({ name: 'Grace Hopper' })
    expect(parseName('Mårtensson')).toEqual({ name: 'Mårtensson' }) // decomposed å → composed
  })

  it('rejects empty, overlong and control-character names', () => {
    for (const input of ['', '   ', undefined, null, 42]) expect(parseName(input)).toHaveProperty('error')
    expect(parseName('a'.repeat(80))).toEqual({ name: 'a'.repeat(80) })
    expect(parseName('a'.repeat(81))).toHaveProperty('error')
    expect(parseName('Ada\u0000')).toHaveProperty('error')
  })
})

describe('names', () => {
  it('start empty, are saved on the person, and come back with their session', async () => {
    const person = await upsertAccount(testDb.sql, 'supabase-named', 'named@example.com')
    expect(person.name).toBeNull()

    const named = await setName(testDb.sql, person.id, 'Linnea')
    expect(named).toEqual({ id: person.id, email: 'named@example.com', name: 'Linnea' })
    const token = await createSession(testDb.sql, person.id)
    expect(await resolveSession(testDb.sql, token)).toEqual(named)
  })

  it('survive signing in again, even when the email changes', async () => {
    const person = await upsertAccount(testDb.sql, 'supabase-returning', 'old@example.com')
    await setName(testDb.sql, person.id, 'Signe')
    expect(await upsertAccount(testDb.sql, 'supabase-returning', 'new@example.com'))
      .toEqual({ id: person.id, email: 'new@example.com', name: 'Signe' })
  })

  it('are length-checked by the database too', async () => {
    const person = await upsertAccount(testDb.sql, 'supabase-long', 'long@example.com')
    await expect(setName(testDb.sql, person.id, 'a'.repeat(81))).rejects.toThrow(/check constraint/)
  })
})

describe('migrations', () => {
  it('apply once; re-running changes nothing', async () => {
    expect(await migrate(testDb.sql)).toEqual([])
    const names = await testDb.sql`SELECT name FROM orbit.schema_migrations ORDER BY name`
    expect(names.map((r) => r.name)).toEqual(['001_orbit_schema.sql', '002_user_display_name.sql', '003_workspace_description.sql', '004_workspace_owner.sql', '005_workspace_owner_required.sql', '006_invitations.sql', '007_invitation_roles_and_membership_authority.sql', '008_ownership_transfer.sql', '009_definitions.sql', '010_definition_references.sql', '011_definition_metadata.sql', '012_workflows.sql', '013_assistant_connections.sql', '014_workspace_assistant_authority.sql', '015_workspace_participation.sql', '016_read_features_capability.sql', '017_knowledge.sql', '018_read_knowledge_capability.sql', '019_mappings.sql', '020_executions.sql', '021_knowledge_appearance.sql', '022_workflow_input.sql', '023_test_cases.sql'])
  })

  it('give orbit_app row access to Orbit tables only', async () => {
    const asRole = (role: string, query: string) =>
      testDb.sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL ROLE ${role}`)
        return tx.unsafe(query)
      })

    await expect(asRole('orbit_app', 'SELECT count(*) FROM orbit.users')).resolves.toBeDefined()
    await expect(asRole('orbit_app', 'SELECT * FROM orbit.schema_migrations')).rejects.toThrow(/permission denied/)
    await expect(asRole('orbit_app', 'CREATE TABLE orbit.sneaky (id int)')).rejects.toThrow(/permission denied/)
    await expect(asRole('orbit_app', 'DROP TABLE orbit.sessions')).rejects.toThrow(/must be owner|permission denied/)
  })

  it('give Supabase API roles no access at all', async () => {
    for (const role of ['anon', 'authenticated']) {
      const attempt = testDb.sql.begin(async (tx) => {
        await tx.unsafe(`SET LOCAL ROLE ${role}`)
        return tx.unsafe('SELECT * FROM orbit.users')
      })
      await expect(attempt).rejects.toThrow(/permission denied/)
    }
  })
})

describe('where a request comes from', () => {
  it('decides by Sec-Fetch-Site when a browser sends it, else by Origin, else leaves it to the endpoint', async () => {
    const { fromElsewhere, sendsNonJson } = await import('../server/utils/request-origin')
    const own = ['orbit.example']
    expect(fromElsewhere('same-origin', undefined, own)).toBe(false)
    for (const site of ['cross-site', 'same-site', 'none', '']) expect(fromElsewhere(site, undefined, own), site).toBe(true)
    expect(fromElsewhere('same-origin', 'https://elsewhere.example', own)).toBe(false) // the browser's own judgement wins
    expect(fromElsewhere(undefined, 'https://orbit.example', own)).toBe(false)
    expect(fromElsewhere(undefined, 'https://ORBIT.example', own)).toBe(false)
    for (const origin of ['https://elsewhere.example', 'https://orbit.example.evil', 'null', 'not a url']) expect(fromElsewhere(undefined, origin, own), origin).toBe(true)
    expect(fromElsewhere(undefined, undefined, own)).toBe(false)

    expect(sendsNonJson({})).toBe(false)
    expect(sendsNonJson({ 'content-length': '0', 'content-type': 'text/plain' })).toBe(false)
    expect(sendsNonJson({ 'content-length': '2', 'content-type': 'application/json' })).toBe(false)
    expect(sendsNonJson({ 'content-length': '2', 'content-type': 'Application/JSON; charset=utf-8' })).toBe(false)
    for (const type of [undefined, 'text/plain', 'application/x-www-form-urlencoded', 'application/json-patch+json', 'multipart/form-data']) {
      expect(sendsNonJson({ 'content-length': '2', 'content-type': type }), String(type)).toBe(true)
    }
    expect(sendsNonJson({ 'transfer-encoding': 'chunked', 'content-type': 'text/plain' })).toBe(true)
  })
})
