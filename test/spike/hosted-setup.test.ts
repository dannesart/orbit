// EXPERIMENTAL (A1.2b spike, never merged): the hosted experiment's preparation, proven locally:
// setup-hosted-db.mjs (provisioning, refusals, the settings file a hosted runtime would get) and
// package-hosted.mjs (the deployment artifact and its checks). No hosted service is involved.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startEmptyDatabase } from '../../scripts/spike/isolated-db.mjs'
import { packageHosted } from '../../scripts/spike/package-hosted.mjs'
import { setupHostedDatabase } from '../../scripts/spike/setup-hosted-db.mjs'
import { migrate } from '../../server/db/migrate'
import { freePort, startOrbit } from './harness'

/** The settings file: KEY='literal value' lines. */
const readSettings = (file: string) => Object.fromEntries(readFileSync(file, 'utf8').trim().split('\n').map((line) => {
  const m = line.match(/^([A-Z_]+)='(.*)'$/)
  if (!m) throw new Error('malformed settings line')
  return [m[1], m[2]]
})) as Record<string, string>

describe('setup-hosted-db.mjs (against local disposable databases)', () => {
  let dir: string
  let empty: Awaited<ReturnType<typeof startEmptyDatabase>>
  let port: number
  const argv = (out: string, extra: string[] = []) => ['--local-test', '--approved-host', '127.0.0.1', '--confirm-disposable', '127.0.0.1', '--issuer', `http://127.0.0.1:${port}`, '--out', out, ...extra]

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'orbit-spike-setup-'))
    empty = await startEmptyDatabase()
    port = await freePort()
  }, 120_000)
  afterAll(async () => {
    await empty?.close()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('provisions a new, empty database and writes exactly the hosted runtime\'s settings, verified as the runtime would', async () => {
    const out = join(dir, 'spike-hosted.env')
    const result = await setupHostedDatabase(argv(out, ['--max-clients', '7']), { SPIKE_SETUP_DATABASE_URL: empty.url })
    expect(result.names.sort()).toEqual(['ORBIT_ASSISTANT_SPIKE', 'ORBIT_SPIKE_COOKIE_KEYS', 'ORBIT_SPIKE_DATABASE_ID', 'ORBIT_SPIKE_DATABASE_URL', 'ORBIT_SPIKE_ISSUER', 'ORBIT_SPIKE_JWKS', 'ORBIT_SPIKE_LOGIN_SHORTCUT', 'ORBIT_SPIKE_LOGIN_SHORTCUT_CODE', 'ORBIT_SPIKE_PROBE_TOOL'])
    const settings = readSettings(out)
    expect(new URL(settings.ORBIT_SPIKE_DATABASE_URL!).username).toBe('orbit_app') // the least-privileged runtime role
    expect(settings.ORBIT_SPIKE_DATABASE_URL).not.toContain(':postgres@') // never the owner's credentials
    expect(JSON.parse(settings.ORBIT_SPIKE_JWKS!).keys).toHaveLength(1)
    expect(settings.ORBIT_SPIKE_LOGIN_SHORTCUT_CODE!.length).toBeGreaterThanOrEqual(22)
    const sql = postgres(empty.url, { max: 1, onnotice: () => {} })
    try {
      const [limits] = await sql<{ max: number }[]>`SELECT max_clients AS max FROM orbit_spike.limits`
      expect(limits!.max).toBe(7)
      const id = (await sql<{ id: string }[]>`SELECT database_id::text AS id FROM orbit_spike.isolation`)[0]!.id
      expect(id).toBe(settings.ORBIT_SPIKE_DATABASE_ID)
    } finally {
      await sql.end({ timeout: 1 })
    }
    // A spike process given exactly these settings serves, as the configured issuer
    const p = await startOrbit('netlify', settings, port)
    try {
      const as = await (await fetch(`${p.base}/.well-known/oauth-authorization-server`)).json()
      expect(as.issuer).toBe(`http://127.0.0.1:${port}`)
    } finally {
      await p.stop()
    }
  }, 120_000)

  it('refuses a database that already holds the spike or Orbit (as Orbit\'s shared database always does)', async () => {
    await expect(setupHostedDatabase(argv(join(dir, 'again.env')), { SPIKE_SETUP_DATABASE_URL: empty.url })).rejects.toThrow(/already has the schema\(s\) orbit, orbit_spike/)
    const prodLike = await startEmptyDatabase()
    const sql = postgres(prodLike.url, { max: 1, onnotice: () => {} })
    try {
      await migrate(sql) // a database with Orbit in it
      await expect(setupHostedDatabase(argv(join(dir, 'prod.env')), { SPIKE_SETUP_DATABASE_URL: prodLike.url })).rejects.toThrow(/already has the schema\(s\) orbit\./)
      expect((await sql`SELECT 1 FROM pg_namespace WHERE nspname = 'orbit_spike'`).length).toBe(0) // untouched
    } finally {
      await sql.end({ timeout: 1 })
      await prodLike.close()
    }
    expect(existsSync(join(dir, 'again.env')) || existsSync(join(dir, 'prod.env'))).toBe(false)
  }, 120_000)

  it('refuses unsafe arguments before connecting to anything', async () => {
    const env = { SPIKE_SETUP_DATABASE_URL: 'postgres://u:p@db.example.test:5432/postgres' }
    const base = ['--approved-host', 'db.example.test', '--confirm-disposable', 'db.example.test', '--issuer', 'https://spike-test.netlify.app', '--out', join(dir, 'x.env')]
    const without = (name: string) => { const a = [...base]; a.splice(a.indexOf(name), 2); return a }
    await expect(setupHostedDatabase(without('--confirm-disposable'), env)).rejects.toThrow(/--confirm-disposable/)
    await expect(setupHostedDatabase([...without('--confirm-disposable'), '--confirm-disposable', 'other.example.test'], env)).rejects.toThrow(/--confirm-disposable/)
    await expect(setupHostedDatabase([...without('--issuer'), '--issuer', 'http://spike-test.netlify.app'], env)).rejects.toThrow(/https origin/)
    await expect(setupHostedDatabase([...without('--out'), '--out', join(process.cwd(), 'spike.env')], env)).rejects.toThrow(/outside this repository/)
    await expect(setupHostedDatabase(base, { SPIKE_SETUP_DATABASE_URL: 'postgres://u:p@other.example.test:5432/postgres' })).rejects.toThrow(/not the approved host/)
    await expect(setupHostedDatabase(base, { SPIKE_SETUP_DATABASE_URL: 'postgres://u:p@db.example.test:5432/postgres?sslmode=disable' })).rejects.toThrow(/must not carry connection options/)
    await expect(setupHostedDatabase(base, {})).rejects.toThrow(/SPIKE_SETUP_DATABASE_URL/)
  })
})

describe('package-hosted.mjs (the deployment artifact)', () => {
  const SERVER = join(process.cwd(), '.netlify', 'functions-internal', 'server')

  it('contains only the built function and robots.txt, with a manifest, and nothing credential-shaped', () => {
    const { out, manifest } = packageHosted({ allowDirty: true })
    const paths = manifest.files.map((f: { path: string }) => f.path)
    expect(paths.every((p: string) => p.startsWith('functions/server/') || p === 'publish/robots.txt')).toBe(true)
    expect(paths.some((p: string) => p.endsWith('.map'))).toBe(false)
    expect(paths.some((p: string) => /\.(woff2?|png|svg|ico|css)$/.test(p))).toBe(false) // no static assets
    expect(paths).toContain('functions/server/server.mjs')
    expect(readFileSync(join(out, 'publish', 'robots.txt'), 'utf8')).toBe('User-agent: *\nDisallow: /\n')
    expect(manifest.files.every((f: { sha256: string }) => /^[0-9a-f]{64}$/.test(f.sha256))).toBe(true)
    expect(manifest.commit).toMatch(/^[0-9a-f]{40}$/)
  }, 120_000)

  it('refuses a build that carries an .env file or credential-shaped content, and leaves no artifact', () => {
    for (const [name, content] of [['.env', 'X=1\n'], ['leak.mjs', 'export const u = "postgres://orbit_app:averylongpassword@db.example.test:6543/postgres"\n']] as const) {
      const planted = join(SERVER, name)
      writeFileSync(planted, content)
      try {
        expect(() => packageHosted({ allowDirty: true })).toThrow(name === '.env' ? /forbidden file: functions\/server\/\.env/ : /credential-shaped content \(1\) in functions\/server\/leak\.mjs/)
        expect(existsSync(join(process.cwd(), '.spike-artifact'))).toBe(false)
      } finally {
        rmSync(planted, { force: true })
      }
    }
  })

})
