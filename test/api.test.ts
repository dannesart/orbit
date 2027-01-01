// Authorization boundaries and the email-code sign-in over real HTTP against a built Orbit server.
// PostgreSQL is an in-process PGlite with the real migrations (test/db.ts); Supabase Auth is a
// local fake (test/fake-supabase.ts). No test sends email or reaches the network.
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { fetch, setup, url } from '@nuxt/test-utils/e2e'
import { afterAll, describe, expect, it } from 'vitest'
import { SESSION_TTL_MS, createSession, setName, upsertAccount } from '../server/utils/accounts'
import { createKnowledgeDocument, getKnowledgeDocument } from '../server/utils/knowledge'
import { createWorkflow } from '../server/utils/workflows'
import { createWorkspace as createWorkspaceFor } from '../server/utils/workspaces'
import { attentionWorld } from './attention-world'
import { startTestDatabase } from './db'
import { EMAIL_CAP_REACHED, SEND_FAILS, startFakeSupabase } from './fake-supabase'
import { ownOrigin } from './own-origin'

const supabase = await startFakeSupabase()
const testDb = await startTestDatabase({ asApp: true }) // the server runs as orbit_app, as on Netlify
afterAll(async () => {
  supabase.close()
  await testDb.close()
})

process.env.NUXT_DATABASE_URL = testDb.url
process.env.NUXT_SUPABASE_URL = supabase.url
process.env.NUXT_SUPABASE_KEY = 'sb_publishable_test'

await setup({ rootDir: fileURLToPath(new URL('..', import.meta.url)), server: true, browser: false, ...(await ownOrigin()) })

const db = testDb.sql
const ada = await setName(db, (await upsertAccount(db, 'supabase-ada', 'ada@example.com')).id, 'Ada')
const grace = await setName(db, (await upsertAccount(db, 'supabase-grace', 'grace@example.com')).id, 'Grace')
const adaLaptop = `orbit_session=${await createSession(db, ada.id)}`
const adaPhone = `orbit_session=${await createSession(db, ada.id)}`
const graceLaptop = `orbit_session=${await createSession(db, grace.id)}`

const api = (path: string, cookie?: string, init: RequestInit = {}) =>
  fetch(path, {
    ...init,
    redirect: 'manual',
    headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...init.headers },
  })
const createWorkspace = (cookie: string | undefined, name: string) =>
  api('/api/workspaces', cookie, { method: 'POST', body: JSON.stringify({ name }) })

describe('signed-out visitors', () => {
  it('cannot create, list or read workspaces', async () => {
    expect((await createWorkspace(undefined, 'Sneaky')).status).toBe(401)
    expect((await api('/api/workspaces')).status).toBe(401)
    expect((await api('/api/workspaces/anything')).status).toBe(401)
    expect(await db`SELECT 1 FROM orbit.workspaces`).toHaveLength(0)
  })

  it('are sent to sign-in from any page, remembering where they were going', async () => {
    for (const [path, location] of [['/', '/sign-in'], ['/w/anything', '/sign-in?next=%2Fw%2Fanything']] as const) {
      const res = await api(path)
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe(location)
    }
    expect((await api('/sign-in')).status).toBe(200)
  })

  it('are rejected with a forged session', async () => {
    expect((await api('/api/workspaces', 'orbit_session=forged')).status).toBe(401)
  })

  // Expired well before this test reads its clock: the server judges it by its own clock, in another
  // process, and two processes' clocks needn't agree to the millisecond. #46: expired by only 1 ms, this
  // sometimes returned 200 on Windows, where Node processes on one machine were measured disagreeing by
  // up to about 15 ms (one system timer tick). The exact boundary is covered without any wall clock in
  // accounts.test.ts ("expires exactly at its expiry, to the millisecond"); a failure here still says
  // what was stored and when each side looked.
  it('are rejected with an expired session', async () => {
    const createdAt = Date.now() - SESSION_TTL_MS - 2_000
    const token = await createSession(db, ada.id, createdAt)
    const sent = Date.now()
    const res = await api('/api/workspaces', `orbit_session=${token}`)
    const received = Date.now()
    if (res.status !== 401) {
      const [row] = await db<{ ms: string }[]>`
        SELECT (extract(epoch FROM expires_at) * 1000)::bigint AS ms FROM orbit.sessions
        WHERE token_hash = ${createHash('sha256').update(token).digest('hex')}`
      expect.fail(`Expected 401 for an expired session, got ${res.status}. Stored expires_at: ${row?.ms} ms; `
        + `test clock: ${createdAt + SESSION_TTL_MS + 2_000} at creation, ${sent} when sent, ${received} when answered; `
        + `server Date header: ${res.headers.get('date')}`)
    }
    expect(res.status).toBe(401)
  })

  it('are accepted with a session that hasn’t expired (the control for both)', async () => {
    const valid = `orbit_session=${await createSession(db, ada.id, Date.now() - SESSION_TTL_MS + 60_000)}`
    expect((await api('/api/workspaces', valid)).status).toBe(200)
  })
})

describe('signed-in accounts', () => {
  it('make their creator the admin, linked to the authenticated account', async () => {
    const res = await createWorkspace(adaLaptop, 'Analytical Engines')
    expect(res.status).toBe(201)
    const workspace = await res.json()
    expect(workspace.role).toBe('admin')

    expect([...await db`SELECT user_id, role FROM orbit.memberships WHERE workspace_id = ${workspace.id}`])
      .toEqual([{ user_id: ada.id, role: 'admin' }])
  })

  it('reach the same workspace from another browser', async () => {
    const [mine] = await (await api('/api/workspaces', adaLaptop)).json()
    expect(await (await api('/api/workspaces', adaPhone)).json()).toEqual([mine])
    expect((await api(`/api/workspaces/${mine.id}`, adaPhone)).status).toBe(200)
  })

  it('cannot reach another account’s workspace by its URL', async () => {
    const [adas] = await (await api('/api/workspaces', adaLaptop)).json()
    expect((await api(`/api/workspaces/${adas.id}`, graceLaptop)).status).toBe(404)
    expect(await (await api('/api/workspaces', graceLaptop)).json()).toEqual([])
    const page = await api(`/w/${adas.id}`, graceLaptop, { headers: { accept: 'text/html' } })
    expect(page.status).toBe(404)
    const html = await page.text()
    expect(html).not.toContain('Analytical Engines')
    expect(html).toContain('This workspace is out of reach') // a confirmed 404 still says so
  })

  it('sign out one browser without affecting the other', async () => {
    const res = await api('/api/auth/sign-out', adaLaptop, { method: 'POST' })
    expect(res.status).toBe(204)
    expect(res.headers.get('set-cookie')).toMatch(/orbit_session=;/)
    expect((await api('/api/workspaces', adaLaptop)).status).toBe(401)
    expect((await api('/api/workspaces', adaPhone)).status).toBe(200)
  })
})

/** Minimal per-browser cookie jar: keeps the cookies a response sets. */
class Browser {
  readonly jar = new Map<string, string>()
  get cookie() {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') || undefined
  }

  async request(path: string, init: RequestInit = {}) {
    const res = await api(path, this.cookie, init)
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';')
      const [name, value] = [pair!.slice(0, pair!.indexOf('=')), pair!.slice(pair!.indexOf('=') + 1)]
      const expired = !value || attrs.some((a) => /max-age=0\b/i.test(a.trim()))
      expired ? this.jar.delete(name) : this.jar.set(name, value)
    }
    return res
  }

  requestCode(email: string) {
    return this.request('/api/auth/code', { method: 'POST', body: JSON.stringify({ email }) })
  }

  verify(email: string, code: string | undefined) {
    return this.request('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email, code }) })
  }
}

const statusMessage = async (res: Response) => (await res.json()).statusMessage as string

describe('the size of what anyone sends', () => {
  const hostile = (n: number) => `a@${'.'.repeat(n)} x`

  it('refuses a sign-in request larger than signing in takes, before reading an address from it', async () => {
    const started = performance.now()
    const res = await new Browser().requestCode(hostile(100_000))
    expect(res.status).toBe(413)
    expect((await res.json()).data.reason).toBe('request_too_large')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect((await new Browser().verify(hostile(100_000), '123456')).status).toBe(413)
    expect(performance.now() - started).toBeLessThan(2000)
    expect(supabase.codeFor(hostile(100_000).trim())).toBeUndefined()
  })

  it('measures what is sent in bytes, not characters', async () => {
    const text = JSON.stringify({ email: 'é'.repeat(5_000) }) // 5,013 characters, 10,012 bytes
    expect(text.length).toBeLessThan(8 * 1024)
    expect(Buffer.byteLength(text)).toBeGreaterThan(8 * 1024)
    expect((await new Browser().request('/api/auth/code', { method: 'POST', body: text })).status).toBe(413)
    const near = JSON.stringify({ email: 'nope', padding: 'x'.repeat(8 * 1024 - 40) }) // just under: read, and judged
    expect(Buffer.byteLength(near)).toBeLessThanOrEqual(8 * 1024)
    expect((await new Browser().request('/api/auth/code', { method: 'POST', body: near })).status).toBe(422)
  })

  it('judges an address it may read in time proportional to its size', async () => {
    const started = performance.now()
    const res = await new Browser().requestCode(hostile(7_000))
    expect(res.status).toBe(422)
    expect(performance.now() - started).toBeLessThan(2000)
  })

  it('refuses any API request larger than Orbit takes, counted as it arrives, and keeps nothing of it', async () => {
    const before = await db`SELECT count(*)::int AS n FROM orbit.workspaces`
    const big = JSON.stringify({ name: 'x'.repeat(2 * 1024 * 1024) })
    expect((await createWorkspace(graceLaptop, 'x'.repeat(2 * 1024 * 1024))).status).toBe(413)
    // Streamed, with no declared length: counted as it arrives.
    const chunks = [new TextEncoder().encode(big.slice(0, 600_000)), new TextEncoder().encode(big.slice(600_000))]
    const streamed = await globalThis.fetch(url('/api/workspaces'), {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', cookie: graceLaptop },
      body: new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(chunk); c.close() } }),
      duplex: 'half',
    } as RequestInit)
    expect(streamed.status).toBe(413)
    expect(await db`SELECT count(*)::int AS n FROM orbit.workspaces`).toEqual(before)
  })

  it('leaves a request within the limit to its endpoint, which judges it by its own rules', async () => {
    const res = await createWorkspace(graceLaptop, 'x'.repeat(900 * 1024)) // under the API's limit; too long a name
    expect(res.status).toBe(422)
  })
})

describe('where a request comes from, and what it sends', () => {
  // Without configured origins (a local build), Orbit's own origin is the server's own address.
  const own = () => url('/').replace(/\/$/, '')
  const send = (path: string, init: { type?: string; body?: string; headers?: Record<string, string>; method?: string } = {}) =>
    fetch(path, { method: init.method ?? 'POST', redirect: 'manual', headers: { ...(init.type === undefined ? {} : { 'content-type': init.type }), ...init.headers }, ...(init.body === undefined ? {} : { body: init.body }) })
  const json = '{"email":"nope"}'

  it('refuses a sign-in posted by a page on another site, whatever it sends', async () => {
    const asForm = await send('/api/auth/verify', { type: 'application/x-www-form-urlencoded', body: 'email=mallory%40example.com&code=123456', headers: { 'sec-fetch-site': 'cross-site', origin: 'https://elsewhere.example' } })
    expect(asForm.status).toBe(403)
    expect((await asForm.json()).data.reason).toBe('cross_site_request')
    expect(asForm.headers.getSetCookie()).toEqual([])
    for (const headers of [{ 'sec-fetch-site': 'same-site' }, { origin: 'https://elsewhere.example' }, { origin: 'null' }, { 'sec-fetch-site': 'same-site', origin: own() }] as Record<string, string>[])
      expect((await send('/api/auth/code', { type: 'application/json', body: json, headers })).status, JSON.stringify(headers)).toBe(403)
  })

  it('compares complete origins: another scheme or port is another site', async () => {
    const at = new URL(own())
    for (const origin of [`https://${at.host}`, `${at.protocol}//${at.hostname}:1`, `${at.protocol}//${at.hostname}`])
      expect((await send('/api/auth/code', { type: 'application/json', body: json, headers: { origin } })).status, origin).toBe(403)
  })

  it('never trusts a forwarded host', async () => {
    const res = await send('/api/auth/code', { type: 'application/json', body: json, headers: { origin: 'http://evil.example', 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'http', forwarded: 'host=evil.example;proto=http' } })
    expect(res.status).toBe(403)
  })

  it('refuses a request that says nothing about where it comes from', async () => {
    const res = await send('/api/auth/code', { type: 'application/json', body: json })
    expect(res.status).toBe(403)
    expect((await send('/api/auth/sign-out', {})).status).toBe(403)
  })

  it('takes only bodies declared JSON, judged by what arrives', async () => {
    const from = { 'sec-fetch-site': 'same-origin', origin: own() }
    for (const type of ['application/x-www-form-urlencoded', 'text/plain', 'multipart/form-data; boundary=x', undefined]) {
      const res = await send('/api/auth/verify', { type, body: 'email=mallory%40example.com&code=123456', headers: from })
      expect(res.status, String(type)).toBe(415)
      expect((await res.json()).data.reason).toBe('unsupported_media_type')
    }
    expect((await send('/api/workspaces', { type: 'text/plain', body: JSON.stringify({ name: 'Sneaky' }), headers: { ...from, cookie: graceLaptop } })).status).toBe(415)
    // Streamed with no declared length: judged on what was received.
    const streamed = await globalThis.fetch(url('/api/workspaces'), {
      method: 'POST',
      headers: { ...from, 'content-type': 'text/plain', cookie: graceLaptop },
      body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"name":')); c.enqueue(new TextEncoder().encode('"Sneaky"}')); c.close() } }),
      duplex: 'half',
    } as RequestInit)
    expect(streamed.status).toBe(415)
  })

  it('serves Orbit’s own pages as ever: JSON, or nothing to send', async () => {
    const from = { 'sec-fetch-site': 'same-origin', origin: own() }
    expect((await send('/api/auth/code', { type: 'application/json; charset=utf-8', body: json, headers: from })).status).toBe(422) // read, and judged
    expect((await send('/api/auth/code', { type: 'application/json', body: json, headers: { origin: own() } })).status).toBe(422) // Origin alone, ours
    expect((await send('/api/auth/code', { type: 'application/json', body: json, headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(422) // the browser's word alone
    // Bodyless actions: no body, whatever is declared.
    expect((await send('/api/auth/sign-out', { headers: from })).status).toBeLessThan(300)
    expect((await send('/api/auth/sign-out', { type: 'text/plain', headers: from })).status).toBeLessThan(300)
    // Reading is never refused for where it comes from.
    expect((await fetch('/api/me', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(200)
  })
})

describe('requesting a code', () => {
  it('validates the email before contacting Supabase', async () => {
    const res = await new Browser().requestCode('nope')
    expect(res.status).toBe(422)
  })

  it('explains the resend cooldown and says how long to wait', async () => {
    const browser = new Browser()
    expect((await browser.requestCode('cooldown@example.com')).status).toBe(204)
    const again = await browser.requestCode('cooldown@example.com')
    expect(again.status).toBe(429)
    const body = await again.json()
    expect(body.statusMessage).toMatch(/^Please wait \d+ seconds before asking for another code\.$/)
    expect(body.data.retryAfter).toBeGreaterThan(0)
  })

  it('explains when Orbit has hit its email sending limit', async () => {
    const res = await new Browser().requestCode(EMAIL_CAP_REACHED)
    expect(res.status).toBe(429)
    expect(await statusMessage(res)).toMatch(/sent a lot of emails/)
  })

  it('reports a friendly error when sending fails', async () => {
    const res = await new Browser().requestCode(SEND_FAILS)
    expect(res.status).toBe(502)
    expect(await statusMessage(res)).toMatch(/couldn’t send a code/)
  })

  it('signs no one in by itself', async () => {
    const browser = new Browser()
    await browser.requestCode('lurker@example.com')
    expect(browser.cookie).toBeUndefined()
  })
})

describe('verifying a code', () => {
  it('signs a new person up, then lets them return from another browser', async () => {
    const laptop = new Browser()
    await laptop.requestCode('linus@example.com')
    const verified = await laptop.verify('Linus@Example.com ', supabase.codeFor('linus@example.com'))
    expect(verified.status).toBe(200)
    expect(await verified.json()).toEqual({ email: 'linus@example.com', name: null })
    expect(laptop.cookie).toMatch(/^orbit_session=/)
    expect(await (await laptop.request('/api/workspaces')).json()).toEqual([]) // → create workspace

    const created = await (await laptop.request('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name: 'Kernel' }),
    })).json()
    expect(created.role).toBe('admin')

    supabase.skipCooldown('linus@example.com')
    const desktop = new Browser()
    await desktop.requestCode('linus@example.com')
    await desktop.verify('linus@example.com', supabase.codeFor('linus@example.com'))
    expect(await (await desktop.request('/api/workspaces')).json()).toEqual([created])
    expect(await db`SELECT 1 FROM orbit.users WHERE email = 'linus@example.com'`).toHaveLength(1)
  })

  it('accepts a code only once', async () => {
    const browser = new Browser()
    await browser.requestCode('once@example.com')
    const code = supabase.codeFor('once@example.com')
    expect((await browser.verify('once@example.com', code)).status).toBe(200)
    const reused = await new Browser().verify('once@example.com', code)
    expect(reused.status).toBe(400)
  })

  it('rejects a wrong code without signing in, and accepts the right one afterwards', async () => {
    const browser = new Browser()
    await browser.requestCode('typo@example.com')
    const right = supabase.codeFor('typo@example.com')!
    const wrong = right === '000000' ? '111111' : '000000'

    const res = await browser.verify('typo@example.com', wrong)
    expect(res.status).toBe(400)
    expect(await statusMessage(res)).toBe('That code is incorrect or has expired. Check it, or send a new one.')
    expect(browser.cookie).toBeUndefined()

    expect((await browser.verify('typo@example.com', right)).status).toBe(200)
  })

  it('does not accept a code for a different address', async () => {
    const browser = new Browser()
    await browser.requestCode('owner@example.com')
    const res = await browser.verify('intruder@example.com', supabase.codeFor('owner@example.com'))
    expect(res.status).toBe(400)
    expect(browser.cookie).toBeUndefined()
  })

  it('validates the shape of the code before contacting Supabase', async () => {
    for (const code of ['', 'abc', '123', '12345678901']) {
      expect((await new Browser().verify('ada@example.com', code)).status).toBe(422)
    }
  })
})

describe('what should we call you?', () => {
  const putName = (browser: Browser, name: unknown) =>
    browser.request('/api/me', { method: 'PUT', body: JSON.stringify({ name }) })
  const signIn = async (email: string) => {
    const browser = new Browser()
    await browser.requestCode(email)
    await browser.verify(email, supabase.codeFor(email))
    return browser
  }
  const location = async (browser: Browser, path: string) => {
    const res = await browser.request(path)
    return res.status === 302 ? res.headers.get('location') : res.status
  }

  it('is asked once, right after the first sign-in, before any workspace', async () => {
    const browser = await signIn('newcomer@example.com')
    expect(await (await browser.request('/api/me')).json()).toEqual({ email: 'newcomer@example.com', name: null })
    expect(await location(browser, '/')).toBe('/welcome')
    expect(await location(browser, '/w/anything')).toBe('/welcome?back=%2Fw%2Fanything')
    expect(await location(browser, '/welcome')).toBe(200)

    const saved = await putName(browser, '  Linnea  ')
    expect(saved.status).toBe(200)
    expect(await saved.json()).toEqual({ email: 'newcomer@example.com', name: 'Linnea' })

    expect(await location(browser, '/welcome')).toBe('/') // never asked again
    expect(await location(browser, '/')).toBe(200) // → create workspace
    const home = await (await browser.request('/')).text()
    expect(home).toContain('Create your workspace') // a confirmed-empty list still offers it
    expect(home).not.toContain('We couldn’t reach your workspaces')
  })

  it('is skipped by returning people who already answered, in any browser', async () => {
    await putName(await signIn('regular@example.com'), 'Signe')
    supabase.skipCooldown('regular@example.com')
    const otherBrowser = await signIn('regular@example.com')
    expect(await (await otherBrowser.request('/api/me')).json()).toEqual({ email: 'regular@example.com', name: 'Signe' })
    expect(await location(otherBrowser, '/')).toBe(200)
  })

  it('is asked of existing people without a name, keeping their workspace and role', async () => {
    const veteran = await upsertAccount(db, 'supabase-veteran', 'veteran@example.com')
    const workspace = await createWorkspaceFor(db, veteran.id, 'Before Names')
    const browser = new Browser()
    browser.jar.set('orbit_session', await createSession(db, veteran.id))

    expect(await location(browser, `/w/${workspace.id}`)).toBe(`/welcome?back=%2Fw%2F${workspace.id}`)
    await putName(browser, 'Veteran')
    expect(await location(browser, `/w/${workspace.id}`)).toBe(200)
    expect(await (await browser.request(`/api/workspaces/${workspace.id}`)).json())
      .toEqual({ ...workspace, members: [{ id: expect.any(String), name: 'Veteran', you: true, role: 'admin', owner: true, actions: [], transferable: false }], invitationRoles: ['member', 'admin'] })
  })

  it('only ever changes the signed-in person’s own name', async () => {
    const browser = await signIn('own@example.com')
    await putName(browser, 'Own')
    expect((await db`SELECT display_name FROM orbit.users WHERE id = ${grace.id}`)[0]!.display_name).toBe('Grace')
  })

  it('requires a session and a usable name', async () => {
    expect((await api('/api/me', undefined, { method: 'PUT', body: JSON.stringify({ name: 'Nobody' }) })).status).toBe(401)

    const browser = await signIn('picky@example.com')
    for (const name of ['', '   ', 'a'.repeat(81), 42]) {
      const res = await putName(browser, name)
      expect(res.status).toBe(422)
    }
    expect(await (await browser.request('/api/me')).json()).toEqual({ email: 'picky@example.com', name: null })
  })
})

// The sign-in page and the name question navigate to the remembered destination in the browser;
// here, the server-rendered middleware is checked to carry and honour it the same way.
describe('returning after sign-in', () => {
  const html = { headers: { accept: 'text/html' } }
  const location = async (browser: Browser | undefined, path: string) => {
    const res = browser ? await browser.request(path, html) : await api(path, undefined, html)
    return res.status === 302 ? res.headers.get('location') : res.status
  }
  const signIn = async (email: string) => {
    const browser = new Browser()
    await browser.requestCode(email)
    await browser.verify(email, supabase.codeFor(email))
    return browser
  }
  const giveName = (browser: Browser, name: string) => browser.request('/api/me', { method: 'PUT', body: JSON.stringify({ name }) })
  const named = async (email: string, name: string) => {
    const browser = await signIn(email)
    await giveName(browser, name)
    return browser
  }

  it('brings a returning person back to the page they opened, path and query intact', async () => {
    const person = await named('returner@example.com', 'Rhea')
    const [user] = await db<{ id: string }[]>`SELECT id FROM orbit.users WHERE email = 'returner@example.com'`
    const ws = await createWorkspaceFor(db, user!.id, 'Return Trip')
    const destination = `/w/${ws.id}/people?tab=stewards&q=caf%C3%A9`

    const signInAt = await location(undefined, destination)
    expect(signInAt).toBe(`/sign-in?next=${encodeURIComponent(destination)}`)
    expect(new URL(signInAt as string, 'http://orbit.test').searchParams.get('next')).toBe(destination)

    expect(await location(person, signInAt as string)).toBe(destination)
    expect(await location(person, destination)).toBe(200) // and nothing else in the way
  })

  it('opens Personal settings for any signed-in, named account, with or without a workspace', async () => {
    expect(await location(undefined, '/settings')).toBe('/sign-in?next=%2Fsettings') // refused when signed out

    const loner = await named('no-workspace@example.com', 'Lone Wanderer') // belongs to no workspace
    const page = await loner.request('/settings', html)
    expect(page.status).toBe(200)
    const text = await page.text()
    expect(text).toContain('Personal settings')
    expect(text).toMatch(/<input[^>]*id="profile-name"[^>]*value="Lone Wanderer"/)
    expect(text).toMatch(/data-profile-email[^>]*>no-workspace@example\.com</) // shown, never an input
    expect(text).not.toMatch(/<input[^>]*type="email"/)
    expect(text).not.toContain('aria-label="Workspace"') // no workspace navigation on an account page
    // The personal area: Orbit's place navigation, without a workspace; Profile is where you are.
    expect(text).toMatch(/<nav[^>]*aria-label="Personal settings"/)
    expect(text).toMatch(/<a[^>]*aria-current="page"[^>]*data-nav-place="profile"/)
    // The way back: the rail's first item from lg up; below lg, the page's top left (as on every page).
    const personalNav = [...text.matchAll(/<nav[^>]*aria-label="Personal settings"[^>]*>([\s\S]*?)<\/nav>/g)].map(([, inner]) => inner!)
    expect(personalNav).toHaveLength(2) // the rail and the pill
    expect(personalNav[0]!.indexOf('data-nav-back')).toBeLessThan(personalNav[0]!.indexOf('aria-current="page"'))
    expect(personalNav[0]).toMatch(/<a[^>]*href="\/"[^>]*data-nav-back[^>]*>[\s\S]*?<span class="sr-only">Back<\/span>/) // nowhere to return to: Orbit's arrival
    expect(personalNav[1]).not.toContain('data-nav-back') // never beside the pill
    const outside = text.replace(/<nav[\s\S]*?<\/nav>/g, '')
    expect(outside).not.toContain('data-nav-back')
    const pageBack = outside.match(/<a[^>]*data-page-back[^>]*>/g) ?? []
    expect(pageBack).toHaveLength(1)
    expect(pageBack[0]).toContain('href="/"')
    expect(pageBack[0]).toContain('lg:hidden')
    // Assistant connections are off here: no Assistants anywhere in the first HTML, so none to flash
    // away, and its address is not found.
    expect(text).not.toContain('data-assistants')
    expect(text).not.toContain('data-nav-place="assistants"')
    expect((await loner.request('/settings/assistants', html)).status).toBe(404)
    // The way back survives moving between the personal area's places.
    const kept = await (await loner.request('/settings?back=%2Fw%2Fsomewhere', html)).text()
    expect(kept).toMatch(/<a[^>]*href="\/settings\?back=(?:%2F|\/)w(?:%2F|\/)somewhere"[^>]*data-nav-place="profile"/)
    // A way back that leads into the personal area itself (one nested in another) is followed out to
    // where Personal settings was first opened from: the back link and the places never nest it.
    const nested = await (await loner.request(`/settings?back=${encodeURIComponent('/settings/assistants?back=/w/somewhere')}`, html)).text()
    expect(nested).toMatch(/<a[^>]*href="\/w\/somewhere"[^>]*data-nav-back/)
    expect(nested).toMatch(/<a[^>]*href="\/w\/somewhere"[^>]*data-page-back/)
    expect(nested).toMatch(/<a[^>]*href="\/settings\?back=(?:%2F|\/)w(?:%2F|\/)somewhere"[^>]*data-nav-place="profile"/)
    expect(nested).not.toMatch(/href="[^"]*back=(?:%2F|\/)settings/i) // no link leads back into the personal area
    expect(await location(loner, '/settings?back=%2Fw%2Fsomewhere')).toBe(200) // a way back changes nothing about access

    const newcomer = await signIn('settings-first@example.com')
    expect(await location(newcomer, '/settings')).toBe('/welcome?back=%2Fsettings') // the first question still comes first
  })

  it('keeps it through the name question for someone new, then returns there, which still has to let them in', async () => {
    const host = await upsertAccount(db, 'supabase-return-host', 'return-host@example.com')
    const ws = await createWorkspaceFor(db, host.id, 'Somewhere Else')
    const destination = `/w/${ws.id}?from=link`
    const signInAt = await location(undefined, destination)

    const newcomer = await signIn('first-timer@example.com')
    const welcomeAt = await location(newcomer, signInAt as string)
    expect(welcomeAt).toBe(`/welcome?back=${encodeURIComponent(destination)}`)
    expect(await location(newcomer, destination)).toBe(welcomeAt) // the same from the page itself
    expect(await location(newcomer, welcomeAt as string)).toBe(200)

    await giveName(newcomer, 'Fia')
    expect(await location(newcomer, welcomeAt as string)).toBe(destination)

    // Arriving is not belonging: the destination is authorized on its own, as always
    expect(await location(newcomer, destination)).toBe(404)
    expect((await newcomer.request(`/api/workspaces/${ws.id}`)).status).toBe(404)
  })

  it('leaves signing in directly as it was, and takes changing a name to Personal settings', async () => {
    expect(await location(undefined, '/sign-in')).toBe(200)
    expect(await location(undefined, '/')).toBe('/sign-in')
    expect(await location(undefined, '/welcome?back=%2Fw%2Fx')).toBe('/sign-in')

    const person = await named('direct@example.com', 'Dara')
    expect(await location(person, '/sign-in')).toBe('/')
    expect(await location(person, '/welcome')).toBe('/')
    // Changing a name lives in Personal settings: an old "change" link arrives there, keeping its way back
    expect(await location(person, '/welcome?change=1&back=%2Fw%2Fx')).toBe('/settings?back=/w/x')

    const newcomer = await signIn('direct-new@example.com')
    expect(await location(newcomer, '/sign-in')).toBe('/welcome')
    expect(await location(newcomer, '/')).toBe('/welcome')
  })

  it('never sends anyone outside Orbit, whatever the link says', async () => {
    const person = await named('careful@example.com', 'Cato')
    const newcomer = await signIn('careful-new@example.com')
    const attempts = [
      'https://evil.example', '//evil.example', '/\\evil.example', '\\\\evil.example', '/%2F%2Fevil.example',
      '/%5Cevil.example', 'javascript:alert(1)', '/w/%zz', ' /w/x', '/w/x\r\nSet-Cookie: a=b',
    ]
    for (const attempt of attempts) {
      const q = encodeURIComponent(attempt)
      expect(await location(undefined, `/sign-in?next=${q}`), attempt).toBe(200) // the page works; it just won't follow it
      expect(await location(person, `/sign-in?next=${q}`), attempt).toBe('/')
      expect(await location(person, `/welcome?back=${q}`), attempt).toBe('/')
      expect(await location(newcomer, `/sign-in?next=${q}`), attempt).toBe('/welcome')
    }
    expect(await location(person, '/sign-in?next=%2Fnew&next=%2Fw%2Fx'), 'two destinations').toBe('/')
  })

  it('never loops through sign-in or the name question', async () => {
    const person = await named('loop@example.com', 'Lo')
    const newcomer = await signIn('loop-new@example.com')
    for (const step of ['/sign-in', '/sign-in?next=%2Fw%2Fx', '/welcome', '/welcome?back=%2Fsign-in', '/SIGN-IN/', '/w/../sign-in']) {
      const q = encodeURIComponent(step)
      expect(await location(undefined, `/sign-in?next=${q}`), step).toBe(200)
      expect(await location(person, `/sign-in?next=${q}`), step).toBe('/')
      expect(await location(person, `/welcome?back=${q}`), step).toBe('/')
      expect(await location(newcomer, `/sign-in?next=${q}`), step).toBe('/welcome')
      expect(await location(newcomer, `/welcome?back=${q}`), step).toBe(200)
    }
  })
})

describe('workspace arrival', () => {
  it('shows who is actually here, by name only, to members only', async () => {
    const owner = await setName(db, (await upsertAccount(db, 'supabase-host', 'host@example.com')).id, 'Host')
    const guest = await setName(db, (await upsertAccount(db, 'supabase-guest', 'guest@example.com')).id, 'Guest')
    const outsider = await setName(db, (await upsertAccount(db, 'supabase-outsider', 'outsider@example.com')).id, 'Outsider')
    const ws = await createWorkspaceFor(db, owner.id, 'Observatory')
    const ownerCookie = `orbit_session=${await createSession(db, owner.id)}`

    const alone = await (await api(`/api/workspaces/${ws.id}`, ownerCookie)).json()
    expect(alone.members).toEqual([{ id: expect.any(String), name: 'Host', you: true, role: 'admin', owner: true, actions: [], transferable: false }])

    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${guest.id}, ${ws.id}, 'member')`
    const together = await (await api(`/api/workspaces/${ws.id}`, ownerCookie)).json()
    expect(together.members).toEqual([{ id: expect.any(String), name: 'Host', you: true, role: 'admin', owner: true, actions: [], transferable: false }, { id: expect.any(String), name: 'Guest', you: false, role: 'member', owner: false, actions: ['promote', 'remove'], transferable: true }])
    expect(JSON.stringify(together)).not.toContain('@') // no emails

    const outsiderCookie = `orbit_session=${await createSession(db, outsider.id)}`
    expect((await api(`/api/workspaces/${ws.id}`, outsiderCookie)).status).toBe(404)
  })

  it('lets the owner and stewards change the purpose in a dialog that stays closed, and members only read it', async () => {
    const owner = await setName(db, (await upsertAccount(db, 'supabase-purpose-owner', 'purpose-owner@example.com')).id, 'Pia')
    const steward = await setName(db, (await upsertAccount(db, 'supabase-purpose-steward', 'purpose-steward@example.com')).id, 'Sol')
    const member = await setName(db, (await upsertAccount(db, 'supabase-purpose-member', 'purpose-member@example.com')).id, 'Max')
    const ws = await createWorkspaceFor(db, owner.id, 'Purposeful')
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${member.id}, ${ws.id}, 'member'), (${steward.id}, ${ws.id}, 'admin')`
    const arrival = async (userId: string) =>
      (await api(`/w/${ws.id}`, `orbit_session=${await createSession(db, userId)}`, { headers: { accept: 'text/html' } })).text()
    const dialogs = (html: string) => [...html.matchAll(/<dialog([^>]*)>/g)].map(([, attrs]) => attrs!)

    // No purpose yet: the owner and stewards are invited to give one, members see nothing at all
    for (const editor of [owner, steward]) {
      const html = await arrival(editor.id)
      expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>\s*What’s this place for\?\s*<\/button>/)
      expect(dialogs(html)).toHaveLength(1)
      expect(dialogs(html)[0]).toContain('aria-labelledby="purpose-title"')
      expect(dialogs(html)[0]).not.toMatch(/\bopen\b/) // closed: Arrival renders exactly as before
    }
    let asMember = await arrival(member.id)
    expect(asMember).not.toContain('What’s this place for')
    expect(dialogs(asMember)).toHaveLength(0)

    // With a purpose: everyone reads it; only those who can change it get the pencil, dialog closed
    await db`UPDATE orbit.workspaces SET description = 'Planning the spring launch' WHERE id = ${ws.id}`
    const asOwner = await arrival(owner.id)
    expect(asOwner).toContain('Planning the spring launch')
    expect(asOwner).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*aria-label="Edit what this place is for"/)
    expect(dialogs(asOwner)).toHaveLength(1)
    expect(dialogs(asOwner)[0]).not.toMatch(/\bopen\b/)
    expect(asOwner).not.toContain('>Remove<') // clearing is saving it empty, not a separate action
    asMember = await arrival(member.id)
    expect(asMember).toContain('Planning the spring launch')
    expect(asMember).not.toContain('Edit what this place is for')
    expect(dialogs(asMember)).toHaveLength(0)
  })

  it('sends named people changing their name to Personal settings, and past the first-time question', async () => {
    const change = await api('/welcome?change=1', adaPhone) // adaLaptop was signed out above
    expect([change.status, change.headers.get('location')]).toEqual([302, '/settings'])
    const plain = await api('/welcome', adaPhone)
    expect(plain.status).toBe(302)
    expect(plain.headers.get('location')).toBe('/')
  })
})

describe('workspace settings', () => {
  const patch = (id: string, cookie: string | undefined, body: unknown) =>
    api(`/api/workspaces/${id}`, cookie, { method: 'PATCH', body: JSON.stringify(body) })

  it('lets the admin rename and describe, changing only what was sent', async () => {
    const admin = await setName(db, (await upsertAccount(db, 'supabase-settings-admin', 'sadmin@example.com')).id, 'Admin')
    const ws = await createWorkspaceFor(db, admin.id, 'Old name')
    const cookie = `orbit_session=${await createSession(db, admin.id)}`

    const described = await patch(ws.id, cookie, { description: '  A place for   planning ' })
    expect(described.status).toBe(200)
    expect(await described.json()).toMatchObject({ name: 'Old name', description: 'A place for planning' })

    const renamed = await (await patch(ws.id, cookie, { name: 'New name' })).json()
    expect(renamed).toMatchObject({ name: 'New name', description: 'A place for planning' })

    // Reflected wherever the workspace is read
    expect(await (await api(`/api/workspaces/${ws.id}`, cookie)).json()).toMatchObject({ name: 'New name', description: 'A place for planning' })
    expect((await (await api('/api/workspaces', cookie)).json())[0]).toMatchObject({ name: 'New name' })

    // Deliberate clearing, both ways, and what is actually stored is NULL, never ''
    const stored = async () => (await db`SELECT description FROM orbit.workspaces WHERE id = ${ws.id}`)[0]!.description
    expect(await (await patch(ws.id, cookie, { description: null })).json()).toMatchObject({ description: null })
    expect(await stored()).toBeNull()
    await patch(ws.id, cookie, { description: 'Back again' })
    expect(await stored()).toBe('Back again')
    expect(await (await patch(ws.id, cookie, { description: '' })).json()).toMatchObject({ description: null, name: 'New name' })
    expect(await stored()).toBeNull()
    expect((await patch(ws.id, cookie, { description: '   ' })).status).toBe(200)
    expect(await stored()).toBeNull()

    // And the database itself refuses an empty description, whatever the code does
    await expect(db`UPDATE orbit.workspaces SET description = '' WHERE id = ${ws.id}`).rejects.toMatchObject({ code: '23514' })
  })

  it('rejects unusable input without changing anything', async () => {
    const admin = await upsertAccount(db, 'supabase-settings-picky', 'picky-admin@example.com')
    const ws = await createWorkspaceFor(db, admin.id, 'Steady')
    const cookie = `orbit_session=${await createSession(db, admin.id)}`
    for (const body of [{ name: '' }, { name: 'a'.repeat(65) }, { description: 'a'.repeat(281) }, { description: 42 }, [], 'nope']) {
      expect((await patch(ws.id, cookie, body)).status).toBe(422)
    }
    expect(await (await api(`/api/workspaces/${ws.id}`, cookie)).json()).toMatchObject({ name: 'Steady', description: null })
  })

  it('is enforced on the server: members 403, outsiders 404, signed out 401', async () => {
    const admin = await upsertAccount(db, 'supabase-settings-owner', 'owner2@example.com')
    const member = await upsertAccount(db, 'supabase-settings-member', 'member2@example.com')
    const outsider = await upsertAccount(db, 'supabase-settings-outsider', 'outsider2@example.com')
    const ws = await createWorkspaceFor(db, admin.id, 'Guarded')
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${member.id}, ${ws.id}, 'member')`
    await db`UPDATE orbit.workspaces SET description = 'For the guards' WHERE id = ${ws.id}`
    const memberCookie = `orbit_session=${await createSession(db, member.id)}`

    expect((await patch(ws.id, memberCookie, { name: 'Taken' })).status).toBe(403)
    expect((await patch(ws.id, `orbit_session=${await createSession(db, outsider.id)}`, { name: 'Taken' })).status).toBe(404)
    expect((await patch(ws.id, undefined, { name: 'Taken' })).status).toBe(401)

    // Members can still see it all
    const seen = await (await api(`/api/workspaces/${ws.id}`, memberCookie)).json()
    expect(seen).toMatchObject({ name: 'Guarded', description: 'For the guards', role: 'member' })
  })
  it('names the page honestly: admins get settings, members get "About this workspace"', async () => {
    const admin = await setName(db, (await upsertAccount(db, 'supabase-about-admin', 'about-admin@example.com')).id, 'Ada')
    const member = await setName(db, (await upsertAccount(db, 'supabase-about-member', 'about-member@example.com')).id, 'Grace')
    const ws = await createWorkspaceFor(db, admin.id, 'Honest Words')
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${member.id}, ${ws.id}, 'member')`
    const html = async (userId: string) => {
      const res = await api(`/w/${ws.id}/settings`, `orbit_session=${await createSession(db, userId)}`, { headers: { accept: 'text/html' } })
      expect(res.status).toBe(200)
      return res.text()
    }

    const asAdmin = await html(admin.id)
    expect(asAdmin).toMatch(/<h1[^>]*>Workspace settings<\/h1>/)
    expect(asAdmin).toContain('<title>Settings · Honest Words · Orbit</title>')

    const asMember = await html(member.id)
    expect(asMember).toMatch(/<h1[^>]*>About this workspace<\/h1>/)
    expect(asMember).toContain('<title>About · Honest Words · Orbit</title>')
    expect(asMember).not.toContain('Workspace settings')
    // Without assistant connections in this deployment there's one section: no tabs, and asking for
    // Assistants opens General.
    for (const text of [asAdmin, asMember]) {
      expect(text).not.toContain('role="tablist"')
      expect(text).not.toContain('data-workspace-assistants')
    }
    const asked = await (await api(`/w/${ws.id}/settings?section=assistants`, `orbit_session=${await createSession(db, admin.id)}`, { headers: { accept: 'text/html' } })).text()
    expect(asked).toMatch(/<section[^>]*id="panel-general"/)
    expect(asked).not.toMatch(/<section[^>]*id="panel-general"[^>]*style="display:none/)
  })

  it('belongs to the owner as owner: with a member role, they still manage, on the server and on the page', async () => {
    const owner = await setName(db, (await upsertAccount(db, 'supabase-owner-as-member', 'owner-member@example.com')).id, 'Olu')
    const ws = await createWorkspaceFor(db, owner.id, 'Owned Outright')
    await db`UPDATE orbit.memberships SET role = 'member' WHERE user_id = ${owner.id} AND workspace_id = ${ws.id}`
    const cookie = `orbit_session=${await createSession(db, owner.id)}`

    expect(await (await api(`/api/workspaces/${ws.id}`, cookie)).json()).toMatchObject({ role: 'member', canManage: true })
    const saved = await patch(ws.id, cookie, { name: 'Still Owned' })
    expect(saved.status).toBe(200)
    expect(await saved.json()).toMatchObject({ name: 'Still Owned', role: 'member', canManage: true })

    const settings = await (await api(`/w/${ws.id}/settings`, cookie, { headers: { accept: 'text/html' } })).text()
    expect(settings).toMatch(/<h1[^>]*>Workspace settings<\/h1>/)
    expect(settings).toMatch(/<form[^>]*>/) // the editing form, not the read-only view
    expect(settings).not.toContain('Only the owner and stewards can change these')
  })
})

describe('moving between workspaces', () => {
  const html = { headers: { accept: 'text/html' } }
  /** A signed-in browser for a named person, with its own cookie jar. */
  async function browserFor(subject: string, name: string) {
    const person = await setName(db, (await upsertAccount(db, subject, `${subject}@example.com`)).id, name)
    const browser = new Browser()
    browser.jar.set('orbit_session', await createSession(db, person.id))
    return { person, browser }
  }
  const location = (res: Response) => [res.status, res.headers.get('location')]

  it('takes a person with one workspace straight to it', async () => {
    const { person, browser } = await browserFor('supabase-solo', 'Solo')
    const only = await createWorkspaceFor(db, person.id, 'Only One')
    expect(location(await browser.request('/', html))).toEqual([302, `/w/${only.id}`])
  })

  it('lets a person with a workspace create another, through the same journey and API', async () => {
    const { person, browser } = await browserFor('supabase-second', 'Second')
    const first = await createWorkspaceFor(db, person.id, 'First Place')

    const page = await browser.request('/new', html)
    expect(page.status).toBe(200) // not sent away, although they already have a workspace
    const markup = await page.text()
    expect(markup).toContain('Create another workspace')
    expect(markup).toContain('Workspace name')
    expect(markup).toContain('A new place for you and your people.')
    expect(markup).not.toContain('administrator') // no promise of a role Orbit hasn't modelled yet
    expect(markup).toMatch(/<a[^>]*href="\/"[^>]*data-page-back[^>]*>[\s\S]*?Back\s*<\/a>/) // the way back, at the top left
    expect(markup).not.toContain('Never mind')

    const created = await browser.request('/api/workspaces', { method: 'POST', body: JSON.stringify({ name: 'Second Place' }) })
    expect(created.status).toBe(201)
    const second = await created.json()
    expect(second.role).toBe('admin')

    const listed = await (await browser.request('/api/workspaces')).json()
    expect(listed.map((w: { id: string }) => w.id)).toEqual([second.id, first.id])
    expect([...await db`SELECT workspace_id, role FROM orbit.memberships WHERE user_id = ${person.id} ORDER BY created_at`])
      .toEqual([{ workspace_id: first.id, role: 'admin' }, { workspace_id: second.id, role: 'admin' }])
  })

  it('returns to the workspace last visited in this browser, and follows each switch', async () => {
    const { person, browser } = await browserFor('supabase-lin', 'Lin')
    const launch = await createWorkspaceFor(db, person.id, 'Launch')
    const garden = await createWorkspaceFor(db, person.id, 'Garden') // the most recent

    expect(location(await browser.request('/', html))).toEqual([302, `/w/${garden.id}`])

    // Switching is simply going there; the workspace page checks membership as always.
    expect((await browser.request(`/w/${launch.id}`, html)).status).toBe(200)
    expect(browser.jar.get('orbit_last_workspace')).toBe(launch.id)
    expect(location(await browser.request('/', html))).toEqual([302, `/w/${launch.id}`])

    expect((await browser.request(`/w/${garden.id}/settings`, html)).status).toBe(200)
    expect(location(await browser.request('/', html))).toEqual([302, `/w/${garden.id}`])

    // Per device: another of Lin's browsers keeps its own memory.
    const phone = new Browser()
    phone.jar.set('orbit_session', browser.jar.get('orbit_session')!)
    phone.jar.set('orbit_last_workspace', launch.id)
    expect(location(await phone.request('/', html))).toEqual([302, `/w/${launch.id}`])
  })

  it('falls back to a workspace you belong to when the remembered one is out of reach', async () => {
    const { person, browser } = await browserFor('supabase-moved', 'Moved')
    const { person: other } = await browserFor('supabase-elsewhere', 'Elsewhere')
    const theirs = await createWorkspaceFor(db, other.id, 'Not Yours')
    const left = await createWorkspaceFor(db, other.id, 'Left Behind') // someone else's, joined as a member
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${person.id}, ${left.id}, 'member')`
    const stays = await createWorkspaceFor(db, person.id, 'Still Here')
    const home = `/w/${stays.id}`

    // Lost membership: remembered, then removed. (An owner's own membership can't be removed.)
    await browser.request(`/w/${left.id}`, html)
    expect(browser.jar.get('orbit_last_workspace')).toBe(left.id)
    await db`DELETE FROM orbit.memberships WHERE user_id = ${person.id} AND workspace_id = ${left.id}`
    expect(location(await browser.request('/', html))).toEqual([302, home])
    expect((await browser.request(`/w/${left.id}`, html)).status).toBe(404)

    // A remembered workspace never grants a way in: someone else's, unknown or malformed.
    for (const remembered of [theirs.id, '00000000-0000-0000-0000-000000000000', 'not-a-uuid']) {
      browser.jar.set('orbit_last_workspace', remembered)
      expect(location(await browser.request('/', html)), remembered).toEqual([302, home])
    }
    expect((await browser.request(`/w/${theirs.id}`, html)).status).toBe(404)
  })

  it('offers someone with no workspace their first, whatever is remembered', async () => {
    const { person: other } = await browserFor('supabase-stranger', 'Stranger')
    const theirs = await createWorkspaceFor(db, other.id, 'Theirs')
    const { browser } = await browserFor('supabase-newcomer', 'Newcomer')
    browser.jar.set('orbit_last_workspace', theirs.id)

    const res = await browser.request('/', html)
    expect(res.status).toBe(200)
    const markup = await res.text()
    expect(markup).toContain('Create your workspace')
    expect(markup).toContain('A new place for you and your people. Nothing else to set up.')
    expect(markup).not.toContain('administrator')
  })

  it('sends signed-out visitors to sign in, remembered workspace or not', async () => {
    const [ws] = await db<{ id: string }[]>`SELECT id FROM orbit.workspaces LIMIT 1`
    for (const [path, signIn] of [['/', '/sign-in'], ['/new', '/sign-in?next=%2Fnew']] as const) {
      const res = await api(path, `orbit_last_workspace=${ws!.id}`, html)
      expect(location(res), path).toEqual([302, signIn])
    }
  })
})

describe('people', () => {
  const html = { headers: { accept: 'text/html' } }
  const person = async (subject: string, name: string | null) => {
    const account = await upsertAccount(db, subject, `${subject}@example.com`)
    return name ? setName(db, account.id, name) : account
  }
  const cookieFor = async (userId: string) => `orbit_session=${await createSession(db, userId)}`
  const page = async (path: string, cookie?: string) => {
    const res = await api(path, cookie, html)
    return { status: res.status, location: res.headers.get('location'), text: await res.text() }
  }

  it('shows everyone in the workspace with their place in it, to every member alike', async () => {
    const owner = await person('supabase-people-owner', 'Yusuf')
    const steward = await person('supabase-people-steward', 'Bea')
    const member = await person('supabase-people-member', 'Ada')
    const ws = await createWorkspaceFor(db, owner.id, 'Commons')
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${steward.id}, ${ws.id}, 'admin')`
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${member.id}, ${ws.id}, 'member')`

    for (const viewer of [owner, steward, member]) {
      const res = await page(`/w/${ws.id}/people`, await cookieFor(viewer.id))
      expect(res.status, viewer.name!).toBe(200)
      expect(res.text).toContain('<title>People · Commons · Orbit</title>')
      expect(res.text).toContain('3 people belong here.')
      // By name, never by responsibility, each with their standing beside it, and only the viewer as "you".
      // (Each row starts with its avatar's initial, which is hidden from assistive technology.)
      // (Only the People card's own list: the page also carries the workspace navigation.)
      const start = res.text.indexOf('aria-labelledby="people"')
      const card = res.text.slice(start, res.text.indexOf('</section>', start))
      const rows = [...card.matchAll(/<li(?:\s[^>]*)?>([\s\S]*?)<\/li>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
      expect(rows).toEqual([
        `A Ada ${viewer === member ? '(you) ' : ''}Member`,
        `B Bea ${viewer === steward ? '(you) ' : ''}Steward`,
        `Y Yusuf ${viewer === owner ? '(you) ' : ''}Owner`,
      ])
      // Other people's emails stay private (your own appears only in your account menu).
      for (const other of [owner, steward, member].filter((p) => p !== viewer)) expect(res.text).not.toContain(other.email)
    }
  })

  it('is honest when you’re the only one here, and when someone hasn’t chosen a name', async () => {
    const solo = await person('supabase-people-solo', 'Solo')
    const ws = await createWorkspaceFor(db, solo.id, 'Hermitage')
    const alone = await page(`/w/${ws.id}/people`, await cookieFor(solo.id))
    expect(alone.text).toContain('Just you, for now.')
    expect(alone.text).toMatch(/Solo\s*<\/span>\s*<span[^>]*>\(you\)/)

    const unnamed = await person('supabase-people-unnamed', null)
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${unnamed.id}, ${ws.id}, 'member')`
    expect((await page(`/w/${ws.id}/people`, await cookieFor(solo.id))).text).toContain('No name yet')
  })

  it('never shows people to anyone outside the workspace, nor people from another workspace', async () => {
    const insider = await person('supabase-people-insider', 'Insider')
    const outsider = await person('supabase-people-outsider', 'Outsider')
    const ws = await createWorkspaceFor(db, insider.id, 'Walled Garden')
    const theirs = await createWorkspaceFor(db, outsider.id, 'Next Door')

    const blocked = await page(`/w/${ws.id}/people`, await cookieFor(outsider.id))
    expect(blocked.status).toBe(404)
    expect(blocked.text).not.toContain('Insider')
    expect((await api(`/api/workspaces/${ws.id}`, await cookieFor(outsider.id))).status).toBe(404)

    const own = await page(`/w/${theirs.id}/people`, await cookieFor(outsider.id))
    expect(own.text).toContain('Outsider')
    expect(own.text).not.toContain('Insider')

    expect(await page(`/w/${ws.id}/people`)).toMatchObject({ status: 302, location: `/sign-in?next=%2Fw%2F${ws.id}%2Fpeople` })
  })

  it('is reached from the navigation; the arrival page keeps its identity and calm, without “Who’s here”', async () => {
    const host = await person('supabase-people-host', 'Host')
    const guest = await person('supabase-people-guest', 'Guest')
    const ws = await createWorkspaceFor(db, host.id, 'Front Door')
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${guest.id}, ${ws.id}, 'member')`
    await db`UPDATE orbit.workspaces SET description = 'Welcoming people' WHERE id = ${ws.id}`
    const arrival = (await page(`/w/${ws.id}`, await cookieFor(host.id))).text
    const main = arrival.slice(arrival.indexOf('<main'), arrival.indexOf('</main>'))
    expect(main).toMatch(/<h1[^>]*>\s*Front Door\s*<\/h1>/)
    expect(main).toContain('Welcoming people')
    expect(main).toContain('It’s calm in here — and that’s fine.')
    for (const gone of ['Who’s here', 'whos-here', 'See everyone', 'You and Guest', `href="/w/${ws.id}/people"`]) expect(main).not.toContain(gone)
    expect(arrival).toMatch(new RegExp(`<a[^>]*href="/w/${ws.id}/people"[^>]*data-nav-place="people"`)) // People: in the navigation
  })
})

describe('workspace navigation', () => {
  const html = { headers: { accept: 'text/html' } }
  const cookieFor = async (userId: string) => `orbit_session=${await createSession(db, userId)}`
  const page = async (path: string, cookie?: string) => {
    const res = await api(path, cookie, html)
    return { status: res.status, location: res.headers.get('location'), text: await res.text() }
  }
  /** What's hidden from assistive technology (the rail's tooltips): not part of a link's name. */
  const ariaHidden = /<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g
  /** Each workspace navigation on the page (the rail and the pill; CSS shows one), as its links, by accessible name. */
  const navs = (text: string) =>
    [...text.matchAll(/<nav[^>]*aria-label="Workspace"[^>]*>([\s\S]*?)<\/nav>/g)].map(([, inner]) =>
      [...inner!.matchAll(/<a([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, label]) => ({
        href: attrs!.match(/href="([^"]+)"/)?.[1],
        label: label!.replace(ariaHidden, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
        current: /aria-current="page"/.test(attrs!),
      })))
  /** The rail's tooltips (the first navigation, icon only), in order. */
  const railTooltips = (text: string) =>
    [...(text.match(/<nav[^>]*aria-label="Workspace"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? '').matchAll(/<span[^>]*data-nav-tooltip[^>]*>([\s\S]*?)<\/span>/g)].map(([, t]) => t!.trim())

  it('offers Home, Workflows, Executions, Definitions, Features, Knowledge, People and Settings on every page, marking where you are', async () => {
    const steward = await setName(db, (await upsertAccount(db, 'supabase-nav-steward', 'nav-steward@example.com')).id, 'Nia')
    const ws = await createWorkspaceFor(db, steward.id, 'Wayfinding')
    const cookie = await cookieFor(steward.id)
    for (const [path, here] of [[`/w/${ws.id}`, 'Home'], [`/w/${ws.id}/workflows`, 'Workflows'], [`/w/${ws.id}/workflows/new`, 'Workflows'], [`/w/${ws.id}/executions`, 'Executions'], [`/w/${ws.id}/executions/new`, 'Executions'], [`/w/${ws.id}/definitions`, 'Definitions'], [`/w/${ws.id}/definitions/new`, 'Definitions'], [`/w/${ws.id}/features`, 'Features'], [`/w/${ws.id}/features/orbit.console`, 'Features'], [`/w/${ws.id}/knowledge`, 'Knowledge'], [`/w/${ws.id}/knowledge/new`, 'Knowledge'], [`/w/${ws.id}/people`, 'People'], [`/w/${ws.id}/settings`, 'Settings']] as const) {
      const res = await page(path, cookie)
      expect(res.status, path).toBe(200)
      const found = navs(res.text)
      expect(found, path).toHaveLength(2) // the rail and the pill
      const places = [
        { href: `/w/${ws.id}`, label: 'Home', current: here === 'Home' },
        { href: `/w/${ws.id}/workflows`, label: 'Workflows', current: here === 'Workflows' },
        { href: `/w/${ws.id}/executions`, label: 'Executions', current: here === 'Executions' },
        { href: `/w/${ws.id}/definitions`, label: 'Definitions', current: here === 'Definitions' },
        { href: `/w/${ws.id}/features`, label: 'Features', current: here === 'Features' },
        { href: `/w/${ws.id}/knowledge`, label: 'Knowledge', current: here === 'Knowledge' },
        { href: `/w/${ws.id}/people`, label: 'People', current: here === 'People' },
        { href: `/w/${ws.id}/settings`, label: 'Settings', current: here === 'Settings' },
      ]
      // Below a place (a new Workflow or Definition, a Feature), the rail's first item leads back to its
      // Library; the pill has no room for it, so the page shows it at its top left, below lg only.
      const below = path.endsWith('/new') || path.includes('/features/')
      const back = below ? { href: `/w/${ws.id}/${here.toLowerCase()}`, label: `Back to ${here}`, current: false } : null
      expect(found[0], path).toEqual(back ? [back, ...places] : places)
      expect(found[1], path).toEqual(places)
      expect(res.text, path).not.toContain('Back to Wayfinding') // the navigation replaces the Back links
      // The rail is icon only: each place's name is its tooltip too, the same words, in the same order.
      expect(railTooltips(res.text), path).toEqual([...(back ? [back.label] : []), 'Home', 'Workflows', 'Executions', 'Definitions', 'Features', 'Knowledge', 'People', 'Settings'])
      const pageBack = res.text.replace(/<nav[\s\S]*?<\/nav>/g, '').match(/<a[^>]*data-page-back[^>]*>/g) ?? []
      expect(pageBack, path).toHaveLength(back ? 1 : 0)
      if (back) {
        expect(pageBack[0], path).toContain(`href="${back.href}"`)
        expect(pageBack[0], path).toContain('lg:hidden')
      }
      expect(res.text, path).not.toContain('class="back-link"') // no other way back in the page
    }
    // Arrival no longer lists who's here (#79): People is in the navigation.
    const arrival = (await page(`/w/${ws.id}`, cookie)).text
    expect(arrival).not.toContain('See everyone')
    expect(arrival).not.toContain('Who’s here')
  })

  it('gives a Workflow’s Designer the whole screen: no workspace header or navigation, and its own way back', async () => {
    const owner = await setName(db, (await upsertAccount(db, 'supabase-nav-designer', 'nav-designer@example.com')).id, 'Dee')
    const ws = await createWorkspaceFor(db, owner.id, 'Immersion')
    const made = await createWorkflow(db, owner.id, ws.id, { name: 'Welcome a new employee' })
    if (!made.ok) throw new Error('not made')
    const designer = `/w/${ws.id}/workflows/${made.workflow.id}/designer`
    const res = await page(designer, await cookieFor(owner.id))
    expect(res.status).toBe(200)
    expect(navs(res.text)).toHaveLength(0)
    expect(res.text).toMatch(new RegExp(`<a[^>]+href="/w/${ws.id}/workflows/${made.workflow.id}"[^>]*data-back-to-overview`)) // back to its overview
    // Still only for members: the workspace decides first.
    const stranger = await setName(db, (await upsertAccount(db, 'supabase-nav-stranger', 'nav-stranger@example.com')).id, 'Stan')
    expect((await page(designer, await cookieFor(stranger.id))).status).toBe(404)
  })

  it('opens a Workflow at its overview: in the workspace, its draft said as a draft, Open Designer and Run; an older Mapping address still reaches Mapping Studio', async () => {
    const owner = await setName(db, (await upsertAccount(db, 'supabase-nav-overview', 'nav-overview@example.com')).id, 'Ola')
    const ws = await createWorkspaceFor(db, owner.id, 'Overview')
    const made = await createWorkflow(db, owner.id, ws.id, { name: 'Greet a newcomer' })
    if (!made.ok) throw new Error('not made')
    const cookie = await cookieFor(owner.id)
    const overview = `/w/${ws.id}/workflows/${made.workflow.id}`
    const res = await page(overview, cookie)
    expect(res.status).toBe(200)
    expect(navs(res.text).length).toBeGreaterThan(0) // a place in the workspace, not immersive
    expect(navs(res.text)[0]!.find((l) => l.current)?.href).toBe(`/w/${ws.id}/workflows`)
    expect(res.text).toMatch(/<h1[^>]*data-overview-name[^>]*>Greet a newcomer<\/h1>/)
    expect(res.text).toMatch(/data-overview-saved[^>]*>\s*Draft revision 1, saved /)
    expect(res.text).toMatch(new RegExp(`<a[^>]+href="${overview}/designer"[^>]*data-overview-designer`))
    expect(res.text).not.toMatch(/data-overview-run(?![\w-])/) // Run is its Executions' (its latest run, data-overview-runs, stays)
    // Its Executions: the toolbar, with how many runs (none yet) and Run, opening New execution with it chosen.
    const runs = await page(`${overview}/executions`, cookie)
    expect(runs.status).toBe(200)
    expect(runs.text).toMatch(/data-executions-count[^>]*>(<!--[^>]*-->)*No Executions yet/)
    expect(runs.text).toMatch(new RegExp(`<a[^>]+href="/w/${ws.id}/executions/new\\?workflow=${made.workflow.id}"[^>]*data-workflow-run`))
    expect(res.text).toContain('data-overview-journey')
    expect(res.text).toMatch(new RegExp(`<a[^>]+href="${overview}/details"[^>]*data-workflow-edit`)) // its maker may edit its details, by themselves
    // An address from before the overview, with a step's Mapping open: still Mapping Studio, in the Designer.
    const step = made.workflow.draft.graph.steps[0]!.id
    const old = await page(`${overview}?mapping=${step}`, cookie)
    expect(old.status).toBe(302)
    expect(old.location).toBe(`${overview}/designer?mapping=${step}`)
  })

  it('names Settings for what members can do there: About', async () => {
    const owner = await upsertAccount(db, 'supabase-nav-owner', 'nav-owner@example.com')
    const member = await setName(db, (await upsertAccount(db, 'supabase-nav-member', 'nav-member@example.com')).id, 'Mo')
    const ws = await createWorkspaceFor(db, owner.id, 'Reading Room')
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${member.id}, ${ws.id}, 'member')`
    const res = await page(`/w/${ws.id}/settings`, await cookieFor(member.id))
    for (const links of navs(res.text)) {
      expect(links.map((l) => l.label)).toEqual(['Home', 'Workflows', 'Executions', 'Definitions', 'Features', 'Knowledge', 'People', 'About'])
      expect(links[7]).toMatchObject({ href: `/w/${ws.id}/settings`, current: true })
    }
    expect(res.text).toMatch(/<h1[^>]*>About this workspace<\/h1>/)
  })

  it('shows every member Orbit’s Features, read-only, and each version’s specification apart from what Orbit can do with it today', async () => {
    const owner = await upsertAccount(db, 'supabase-features-owner', 'features-owner@example.com')
    const member = await setName(db, (await upsertAccount(db, 'supabase-features-member', 'features-member@example.com')).id, 'Fen')
    const ws = await createWorkspaceFor(db, owner.id, 'Capabilities')
    await db`INSERT INTO orbit.memberships (user_id, workspace_id, role) VALUES (${member.id}, ${ws.id}, 'member')`
    const cookie = await cookieFor(member.id)
    const library = await page(`/w/${ws.id}/features`, cookie)
    expect(library.status).toBe(200)
    const cards = [...library.text.matchAll(/<a[^>]*href="([^"]+)"[^>]*data-feature="([^"]+)"/g)].map(([, href, id]) => [href, id])
    expect(cards).toEqual([[`/w/${ws.id}/features/orbit.console`, 'orbit.console'], [`/w/${ws.id}/features/orbit.transform`, 'orbit.transform']])
    const grid = library.text.match(/data-library-grid[\s\S]*?<\/ul>/)![0]
    expect(grid).not.toMatch(/>\s*orbit\./) // identities are the specification's, not the cards'
    expect(library.text).toContain('data-library-search')
    expect(library.text).not.toMatch(/New Feature|data-new-feature/) // nothing to make

    const spec = (await page(`/w/${ws.id}/features/orbit.transform?version=1`, cookie)).text
    expect(spec).toContain('data-feature-key>orbit.transform@1<')
    expect(spec.match(/role="tab"/g)).toHaveLength(4)
    for (const part of ['Overview', 'Contracts', 'Behaviour', 'Examples']) expect(spec).toMatch(new RegExp(`data-part="${part.toLowerCase()}"[^>]*>\\s*${part}`))
    // Every part is there from the first render, whichever tab is open: nothing authoritative is left out.
    for (const code of ['not_configured', 'contract_mismatch', 'invalid_mapping', 'invalid_output']) expect(spec).toContain(`>${code}<`)
    for (const op of ['trim', 'join', 'firstCharacter', 'uppercase', 'lowercase']) expect(spec).toContain(`>${op}<`)
    const today = spec.match(/data-feature-availability[\s\S]*?<\/section>/)![0]
    expect([...today.matchAll(/data-availability="(\w+)" data-state="(\w+)"/g)].map(([, k, v]) => `${k}:${v}`))
      .toEqual(['specified:yes', 'offered:yes', 'configuration:yes', 'execution:yes']) // configured in Mapping Studio; runs (M9.1)
    expect(today).toContain('Runs in Orbit.')
    expect((await page(`/w/${ws.id}/features/orbit.console`, cookie)).text).toMatch(/data-availability="configuration" data-state="none"/)
    expect((await page(`/w/${ws.id}/features/orbit.console?version=2`, cookie)).text).toContain('There’s no version 2')
    expect((await page(`/w/${ws.id}/features/orbit.email`, cookie)).text).toContain('This Feature isn’t here')
    // Still only for members: the workspace decides first.
    const stranger = await setName(db, (await upsertAccount(db, 'supabase-features-stranger', 'features-stranger@example.com')).id, 'Sol')
    expect((await page(`/w/${ws.id}/features`, await cookieFor(stranger.id))).status).toBe(404)
  })

  it('appears only inside a workspace you belong to', async () => {
    const insider = await upsertAccount(db, 'supabase-nav-insider', 'nav-insider@example.com')
    const outsider = await setName(db, (await upsertAccount(db, 'supabase-nav-outsider', 'nav-outsider@example.com')).id, 'Otto')
    const ws = await createWorkspaceFor(db, insider.id, 'Members Only')
    const blocked = await page(`/w/${ws.id}/people`, await cookieFor(outsider.id))
    expect(blocked.status).toBe(404)
    expect(navs(blocked.text)).toHaveLength(0)
    expect(await page(`/w/${ws.id}/settings`)).toMatchObject({ status: 302, location: `/sign-in?next=%2Fw%2F${ws.id}%2Fsettings` })
  })
})

describe('Knowledge suggestions over HTTP, where no assistant can connect', () => {
  it('answers members only, and everyone alike that none waits here', async () => {
    const w = await attentionWorld(db, 'Suggesting')
    const made = await createKnowledgeDocument(db, w.owner.id, w.ws, { title: 'Principles', description: '', content: 'Be kind.' })
    if (!made.ok) throw new Error(JSON.stringify(made))
    const url = `/api/workspaces/${w.ws}/knowledge/${made.document.id}/suggestions/${randomUUID()}`
    const ask = async (who: string | null, path = '', init: RequestInit = {}) => (await api(`${url}${path}`, who ? `orbit_session=${await createSession(db, who)}` : undefined, init)).status
    const body = JSON.stringify({ title: 'Principles', description: '', content: 'Be bold.' })
    for (const [path, init] of [['', {}], ['', { method: 'DELETE' }], ['/save', { method: 'POST', body }]] as const) {
      expect(await ask(null, path, init), `${path} signed out`).toBe(401)
      for (const who of [w.owner.id, w.member.id, w.outsider.id]) expect(await ask(who, path, init), path).toBe(404)
    }
    expect((await getKnowledgeDocument(db, w.owner.id, w.ws, made.document.id))!.revisions).toHaveLength(1)
  })
})

describe('Attention: its route, and the bell and Home as first shown', () => {
  const cookieFor = async (userId: string) => `orbit_session=${await createSession(db, userId)}`
  const get = async (path: string, cookie?: string, accept = 'application/json') => {
    const res = await fetch(path, { headers: { accept, ...(cookie ? { cookie } : {}) } })
    return { status: res.status, text: await res.text() }
  }
  const bell = (page: string) => page.match(/<button[^>]*data-attention-bell[^>]*>[\s\S]*?<\/button>/)?.[0] ?? ''

  it('answers each member with their own suggestions only; Home and its bell show what’s known from the first paint, other places never wait', async () => {
    const w = await attentionWorld(db, 'Attentive')
    const maker = await cookieFor(w.maker.id)
    const route = `/api/workspaces/${w.ws}/attention`
    expect((await get(route)).status).toBe(401)
    expect((await get(route, await cookieFor(w.outsider.id))).status).toBe(404) // as for the workspace itself

    // Nothing waits: Home is calm, and the bell says exactly that (no badge).
    expect(JSON.parse((await get(route, maker)).text)).toEqual({ workspaceId: w.ws, items: [], total: 0 })
    let home = (await get(`/w/${w.ws}`, maker, 'text/html')).text
    expect(home).toContain('It’s calm in here — and that’s fine.')
    expect(home).toMatch(/data-home-attention[^>]*data-attention-state="ready"/)
    expect(bell(home)).toContain('aria-label="Waiting for you: nothing"')
    expect(bell(home)).not.toContain('data-attention-badge')
    // The server doesn't know the person's hour: Nova's place is kept, empty, so no wrong pose is ever shown first.
    expect(home).toMatch(/data-home-nova[^>]*>(<!--[^>]*-->)?<\/div>/)
    expect(home).not.toMatch(/<img[^>]*nova-/)

    // Eleven of theirs wait in Welcome, and one of someone else's: theirs only, capped at 9+ on the bell, exact in its name.
    for (let i = 1; i <= 11; i++) await w.suggest(w.maker, w.welcome, `Suggestion ${i}`)
    await w.suggest(w.steward, w.welcome, 'The steward’s')
    expect(JSON.parse((await get(route, maker)).text)).toEqual({
      workspaceId: w.ws, total: 11,
      items: [{ kind: 'test_case_suggestions', workflow: { id: w.welcome, name: 'Welcome' }, count: 11, latestAt: expect.any(String), canAdd: true }],
    })
    home = (await get(`/w/${w.ws}`, maker, 'text/html')).text
    expect(home).toContain('11 Test case suggestions to review.')
    expect(home).toMatch(/data-home-attention-open[^>]*>\s*See what’s waiting/)
    expect(home).not.toContain('Nothing here is waiting on you.')
    expect(home).not.toContain('Suggestion 1') // where and how many, never what they say
    expect(bell(home)).toContain('aria-label="Waiting for you: 11"')
    expect(bell(home)).toMatch(/data-attention-badge[^>]*>9\+</)
    // Every other workspace place has the bell too, but never waits for it: it shows at once, the bell checking
    // (never "nothing"), and the page asks once it's in the browser.
    const people = (await get(`/w/${w.ws}/people`, maker, 'text/html')).text
    expect(bell(people)).toContain('aria-label="Waiting for you: checking"')
    expect(bell(people)).toContain('aria-busy="true"')
    expect(bell(people)).not.toContain('data-attention-badge')
    // On the smallest phones the header keeps only Orbit's symbol, for the workspace's name (the word stays for screen readers).
    expect(people).toContain('<span class="max-[24rem]:sr-only">Orbit</span>')

    // Arriving from Attention, the suite has its suggestions opened; otherwise as before (its chip, closed).
    const chip = (page: string) => page.match(/<button[^>]*data-test-suggestions-chip[^>]*>/)?.[0] ?? ''
    expect(chip((await get(`/w/${w.ws}/workflows/${w.welcome}/tests?suggestions=open`, maker, 'text/html')).text)).toContain('aria-expanded="true"')
    expect(chip((await get(`/w/${w.ws}/workflows/${w.welcome}/tests`, maker, 'text/html')).text)).toContain('aria-expanded="false"')
  })
})
