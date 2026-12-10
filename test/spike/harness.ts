// EXPERIMENTAL (A1.2b spike, never merged): starts built Orbit processes against the disposable
// database and drives the protocol like a client would, through the official MCP client SDK's
// OAuth helpers. Requires both builds first (npm run test:spike says how).
import { type ChildProcess, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { isolatedProcessEnv } from '../../scripts/spike/isolated-db.mjs'

export type Runtime = 'node' | 'netlify'

export async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number }
      s.close(() => resolve(port))
    })
  })
}

export interface OrbitProcess { base: string; logs: string[]; stop: () => Promise<void>; child: ChildProcess }

/** One Orbit process: the Node server build, or the Netlify function's handler (netlify-handler-host). */
export async function startOrbit(runtime: Runtime, env: Record<string, string>, port?: number): Promise<OrbitProcess> {
  const p = port ?? await freePort()
  const args = runtime === 'node' ? ['.output/server/index.mjs'] : ['scripts/spike/netlify-handler-host.mjs', String(p)]
  // The same minimal, loopback-bound environment the launcher gives: nothing else inherited from this shell.
  const child = spawn(process.execPath, args, { env: isolatedProcessEnv({ ...env, PORT: String(p) }), stdio: ['ignore', 'pipe', 'pipe'] })
  const logs: string[] = []
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Orbit (${runtime}) did not start:\n${logs.join('')}`)), 45_000)
    const onData = (d: Buffer) => {
      logs.push(d.toString())
      if (/listening/i.test(d.toString())) { clearTimeout(timer); resolve() }
    }
    child.stdout!.on('data', onData)
    child.stderr!.on('data', (d: Buffer) => logs.push(d.toString()))
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Orbit (${runtime}) exited ${code}:\n${logs.join('')}`)) })
  })
  await ready
  child.removeAllListeners('exit')
  return {
    base: `http://127.0.0.1:${p}`,
    logs,
    child,
    stop: () => new Promise((resolve) => { child.once('exit', () => resolve()); child.kill() }),
  }
}

/**
 * A load balancer on the issuer's origin, in front of two instances: every request goes to the
 * instance chosen (`target`), or alternates. Instances of one deployment share one public origin, so
 * this is how cross-instance behaviour is exercised without breaking issuer identity.
 */
export async function startBalancer(port: number, instances: Record<'a' | 'b', string>) {
  const { createServer: createHttp, request } = await import('node:http')
  const state = { target: 'a' as 'a' | 'b' | 'alternate', turn: 0, served: { a: 0, b: 0 } }
  const server = createHttp((req, res) => {
    const which = state.target === 'alternate' ? (state.turn++ % 2 ? 'b' : 'a') : state.target
    state.served[which]++
    const to = new URL(instances[which])
    const upstream = request({ host: to.hostname, port: to.port, method: req.method, path: req.url, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers)
      r.pipe(res)
    })
    upstream.on('error', () => { res.writeHead(502); res.end() })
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

/** A browser request that never follows redirects, so each hop can be checked. */
export async function hop(jar: Jar, url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, redirect: 'manual', headers: { ...(init.headers as Record<string, string>), cookie: jar.header() } })
  jar.take(res)
  return res
}

/**
 * The person's part of the authorization: from the authorization URL through Orbit's interaction
 * page and consent, back to the client's redirect. Returns the final redirect (code, state, iss)
 * and the hops it took.
 */
export async function consent(authorizationUrl: URL, jar: Jar, choose: 'approve' | 'deny' = 'approve') {
  const hops: { status: number; location: string | null }[] = []
  let res = await hop(jar, authorizationUrl.href)
  hops.push({ status: res.status, location: res.headers.get('location') })
  const toInteraction = res.headers.get('location')
  if (!toInteraction?.includes('/spike/interaction/')) return { final: res, hops }
  const interaction = new URL(toInteraction, authorizationUrl)
  res = await hop(jar, interaction.href)
  hops.push({ status: res.status, location: null })
  const page = await res.text()
  if (res.status !== 200) return { final: res, hops, page }
  res = await hop(jar, `${interaction.href}/${choose}`, { method: 'POST' })
  hops.push({ status: res.status, location: res.headers.get('location') })
  // Back through the authorization endpoint to the client's redirect
  let location = res.headers.get('location')
  while (location && new URL(location, authorizationUrl).origin === authorizationUrl.origin) {
    res = await hop(jar, new URL(location, authorizationUrl).href)
    hops.push({ status: res.status, location: res.headers.get('location') })
    location = res.headers.get('location')
  }
  return { final: res, hops, page, redirect: location ? new URL(location) : null }
}

export const mcpPost = (base: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
