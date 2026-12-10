// Assistant connections under real concurrency (PostgreSQL 17, separate sessions as orbit_app): a code or
// refresh token redeemed by many requests at once is consumed exactly once, the losers are refused and
// the connection ends (reuse); a consent is answered once; a disconnect takes effect for every request
// that starts after it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { activeConnection, createConnection, disconnect } from '../../server/assistant/connections'
import { claimInteraction, createStore } from '../../server/assistant/store'
import { type Session, startPostgres } from './postgres'

const ISSUER = 'https://orbi-t.netlify.app'
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const RACERS = 12

let pg: Awaited<ReturnType<typeof startPostgres>>
let racers: Session[]
let user: string

beforeAll(async () => {
  pg = await startPostgres()
  const [row] = await pg.admin<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email, display_name) VALUES ('c', 'c@x.test', 'C') RETURNING id`
  user = row!.id
  racers = await Promise.all(Array.from({ length: RACERS }, (_, i) => pg.session(`racer ${i}`)))
}, 180_000)
afterAll(async () => { await pg?.stop() })

async function connected(grantId: string) {
  return pg.admin.begin((tx) => createConnection(tx, { userId: user, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId, scope: 'orbit:connect' }))
}

for (const model of ['AuthorizationCode', 'RefreshToken'] as const) {
  describe(`${model} redeemed by ${RACERS} sessions at once`, () => {
    it('is consumed exactly once; every other attempt is refused and the connection ends as reuse', async () => {
      const grantId = `grant-${model}`
      await connected(grantId)
      const value = `${model}-value-0123456789abcdef`
      await new (createStore(pg.admin, ISSUER))(model).upsert(value, { jti: value, grantId }, 600)
      const outcomes = await Promise.allSettled(racers.map((s) => new (createStore(s.sql, ISSUER))(model).consume(value)))
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
      const refused = outcomes.filter((o): o is PromiseRejectedResult => o.status === 'rejected')
      expect(refused).toHaveLength(RACERS - 1)
      for (const r of refused) expect(r.reason).toMatchObject({ error: 'invalid_grant' })
      const [c] = await pg.admin`SELECT ended_reason FROM orbit.assistant_connections WHERE grant_id = ${grantId}`
      expect(c!.ended_reason).toBe('reuse')
      expect(await activeConnection(pg.admin, ISSUER, grantId, user)).toBeNull()
    }, 60_000)
  })
}

describe('a consent answered from many requests at once', () => {
  it('is answered exactly once', async () => {
    await new (createStore(pg.admin, ISSUER))('Interaction').upsert('uid-race', { jti: 'uid-race', kind: 'Interaction' }, 600)
    const claims = await Promise.all(racers.map((s) => claimInteraction(s.sql, ISSUER, 'uid-race')))
    expect(claims.filter(Boolean)).toHaveLength(1)
  }, 60_000)
})

describe('disconnecting while requests arrive', () => {
  it('ends the connection once, and every check that starts after it refuses', async () => {
    const id = await connected('grant-disconnect')
    const [first, ...rest] = racers as [Session, ...Session[]]
    const ends = await Promise.all([first, ...rest.slice(0, 3)].map((s) => disconnect(s.sql, user, ISSUER, id)))
    expect(ends.every((e) => e?.status === 'disconnected')).toBe(true)
    expect(new Set(ends.map((e) => e?.endedAt)).size).toBe(1) // ended once: the others saw it ended
    const checks = await Promise.all(rest.map((s) => activeConnection(s.sql, ISSUER, 'grant-disconnect', user)))
    expect(checks.every((c) => c === null)).toBe(true)
  }, 60_000)

  it('keeps one live connection per person and assistant when two consents land at once', async () => {
    const both = await Promise.allSettled([racers[0]!, racers[1]!].map((s, i) =>
      s.sql.begin((tx) => createConnection(tx, { userId: user, issuer: ISSUER, clientId: CLAUDE, clientHost: 'claude.ai', grantId: `grant-twin-${i}`, scope: 'orbit:connect' }))))
    const [{ live }] = await pg.admin<{ live: number }[]>`SELECT count(*)::int AS live FROM orbit.assistant_connections WHERE user_id = ${user} AND issuer = ${ISSUER} AND ended_at IS NULL` as unknown as [{ live: number }]
    expect(live).toBe(1)
    expect(both.some((o) => o.status === 'fulfilled')).toBe(true) // the other either replaced it or was refused by the unique index
  }, 60_000)
})
