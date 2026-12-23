// Assistant connections, integration: starts BUILT Orbit processes (the Node server build, or the
// Netlify function's handler) against a disposable PGlite database, on loopback only, with a minimal
// environment and the CIMD fixture standing in for the internet. Requires both builds first.
import { type ChildProcess, spawn } from 'node:child_process'
import { WORKSPACE_ACCESS_TERMS } from '../../shared/features/assistantAccess'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer as createNet } from 'node:net'
import { fileURLToPath, pathToFileURL } from 'node:url'
import EmbeddedPostgres from 'embedded-postgres'
import { exportJWK, generateKeyPair } from 'jose'
import postgres from 'postgres'
import { migrate } from '../../server/db/migrate'

export type Runtime = 'node' | 'netlify'
export const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
export const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
const FIXTURE = pathToFileURL(fileURLToPath(new URL('./cimd-fixture.mjs', import.meta.url))).href
const HOST = fileURLToPath(new URL('./netlify-handler-host.mjs', import.meta.url))

export function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createNet().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => resolve(port))
    })
  })
}

/**
 * A disposable PostgreSQL 17 (embedded-postgres: a temporary local server on loopback), set up like
 * Supabase (an `extensions` schema, Orbit's real migrations). The servers connect as orbit_app, the
 * least-privileged role; `sql` is the owner, for the tests' own setup and inspection. Real concurrent
 * sessions: requests racing across instances race in the database for real.
 */
export async function startDatabase() {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-assistant-'))
  const port = 50_000 + Math.floor(Math.random() * 10_000)
  const password = randomBytes(12).toString('hex') // throwaway, for this local server only
  const server = new EmbeddedPostgres({ databaseDir: join(dir, 'data'), user: 'postgres', password, port, persistent: false, onLog: () => {}, onError: () => {} })
  await server.initialise()
  await server.start()
  const sql = postgres(`postgres://postgres:${password}@127.0.0.1:${port}/postgres`, { max: 1, onnotice: () => {} })
  await sql`CREATE SCHEMA extensions`
  await sql`CREATE ROLE anon NOLOGIN`
  await sql`CREATE ROLE authenticated NOLOGIN`
  await migrate(sql)
  const appPassword = randomBytes(12).toString('hex')
  await sql.unsafe(`ALTER ROLE orbit_app WITH LOGIN PASSWORD '${appPassword}'`)
  return {
    url: `postgres://orbit_app:${appPassword}@127.0.0.1:${port}/postgres`,
    sql,
    async close() {
      await sql.end({ timeout: 1 })
      await server.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

/** Fresh keys for one deployment (per deploy context in reality). */
export async function deploymentKeys() {
  const { privateKey } = await generateKeyPair('RS256', { extractable: true })
  const jwk = { ...(await exportJWK(privateKey)), use: 'sig', alg: 'RS256', kid: randomBytes(8).toString('hex') }
  return { NUXT_ASSISTANT_JWKS: JSON.stringify({ keys: [jwk] }), NUXT_ASSISTANT_COOKIE_KEYS: randomBytes(32).toString('base64url') }
}

/** A deployment's settings: Orbit's own (disposable database, no real Supabase) and the assistant's. */
export async function deploymentEnv(databaseUrl: string, issuer: string, extra: Record<string, string> = {}) {
  return {
    NUXT_DATABASE_URL: databaseUrl,
    NUXT_SUPABASE_URL: 'http://127.0.0.1:9',
    NUXT_SUPABASE_KEY: 'unused',
    NUXT_ASSISTANT_CONNECTIONS: 'on',
    NUXT_ASSISTANT_ISSUER: issuer,
    ...(await deploymentKeys()),
    ...extra,
  }
}

/** Nothing inherited beyond what Node needs; loopback only; the CIMD fixture instead of the internet. */
function processEnv(vars: Record<string, string>) {
  const env: Record<string, string> = {}
  for (const name of ['PATH', 'SystemRoot', 'TEMP', 'TMP']) if (process.env[name]) env[name] = process.env[name]!
  return { ...env, ...vars, NITRO_HOST: '127.0.0.1', HOST: '127.0.0.1', NODE_OPTIONS: `--import=${FIXTURE}` }
}

export interface OrbitProcess { base: string; logs: string[]; child: ChildProcess; stop: () => Promise<void> }

export async function startOrbit(runtime: Runtime, env: Record<string, string>, port?: number): Promise<OrbitProcess> {
  const p = port ?? await freePort()
  const args = runtime === 'node' ? ['.output/server/index.mjs'] : [HOST, String(p)]
  const child = spawn(process.execPath, args, { env: processEnv({ ...env, PORT: String(p) }), stdio: ['ignore', 'pipe', 'pipe'] })
  const logs: string[] = []
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Orbit (${runtime}) did not start:\n${logs.join('')}`)), 45_000)
    child.stdout!.on('data', (d: Buffer) => {
      logs.push(d.toString())
      if (/listening/i.test(d.toString())) { clearTimeout(timer); resolve() }
    })
    child.stderr!.on('data', (d: Buffer) => logs.push(d.toString()))
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Orbit (${runtime}) exited ${code}:\n${logs.join('')}`)) })
  })
  child.removeAllListeners('exit')
  return { base: `http://127.0.0.1:${p}`, logs, child, stop: () => new Promise((resolve) => { child.once('exit', () => resolve()); child.kill() }) }
}

/** One public origin in front of two instances of one deployment: requests go to `target`, or alternate. */
export async function startBalancer(port: number, instances: Record<'a' | 'b', string>) {
  const { createServer, request } = await import('node:http')
  const state = { target: 'a' as 'a' | 'b' | 'alternate', turn: 0 }
  const server = createServer((req, res) => {
    const which = state.target === 'alternate' ? (state.turn++ % 2 ? 'b' : 'a') : state.target
    const to = new URL(instances[which])
    const upstream = request({ host: to.hostname, port: to.port, method: req.method, path: req.url, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers)
      r.pipe(res)
    })
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end() })
    req.pipe(upstream)
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  return { state, close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

/** A minimal cookie jar for one browser. */
export class Jar {
  private cookies = new Map<string, string>()
  constructor(initial: Record<string, string> = {}) { for (const [k, v] of Object.entries(initial)) this.cookies.set(k, v) }
  header() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') }
  has(name: string) { return this.cookies.has(name) }
  get(name: string) { return this.cookies.get(name) }
  take(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';')
      const i = pair!.indexOf('=')
      const name = pair!.slice(0, i).trim()
      const value = pair!.slice(i + 1)
      if (/expires=Thu, 01 Jan 1970/i.test(c) || value === '') this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
  }
}

/** A browser request that never follows redirects. */
/** A grant of workspace access (or Update access) as Personal settings sends it: PUT, naming the terms it shows. */
export const accessRequest = (terms: unknown = WORKSPACE_ACCESS_TERMS): RequestInit => ({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ terms }) })

export async function hop(jar: Jar, url: string, init: RequestInit = {}) {
  // Orbit's own pages call Orbit's API: the browser says so (Sec-Fetch-Site) on everything that changes something.
  const method = (init.method ?? 'GET').toUpperCase()
  const ownPage: Record<string, string> = new URL(url).pathname.startsWith('/api/') && method !== 'GET' && method !== 'HEAD' ? { 'sec-fetch-site': 'same-origin' } : {}
  const res = await fetch(url, { ...init, redirect: 'manual', headers: { ...ownPage, ...(init.headers as Record<string, string>), cookie: jar.header() } })
  jar.take(res)
  return res
}

export const mcpPost = (base: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
