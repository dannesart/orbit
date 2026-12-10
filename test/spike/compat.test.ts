// EXPERIMENTAL (A1.2b spike, never merged): OAuth + MCP compatibility evidence on Orbit's real builds.
// Evidence level per describe: "Node server" (the built .output, two processes sharing one disposable
// database) and "Netlify handler" (the built Netlify function's exported handler, two processes).
// Neither is Netlify's hosted runtime, and neither is a real assistant.
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { connect } from 'node:net'
import { networkInterfaces } from 'node:os'
import { Client, StreamableHTTPClientTransport, discoverAuthorizationServerMetadata, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { isolatedProcessEnv, shortcutCode, spikeEnv, startIsolatedDatabase } from '../../scripts/spike/isolated-db.mjs'
import { Jar, type OrbitProcess, type Runtime, consent, freePort, hop, mcpPost, startBalancer, startOrbit } from './harness'

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
const SHORTCUT_CODE = shortcutCode()
const secretsSeen: string[] = [SHORTCUT_CODE] // every token, code and verifier the tests handle: none may appear in logs

/** A GET with headers fetch can't set (Host); returns the body, or one response header. */
const rawGet = (url: string, headers: Record<string, string>, header?: string) => new Promise<string>((resolve, reject) => {
  const req = httpRequest(url, { headers }, (res) => {
    const chunks: Buffer[] = []
    res.on('data', (c: Buffer) => chunks.push(c))
    res.on('end', () => resolve(header ? String(res.headers[header] ?? '') : Buffer.concat(chunks).toString('utf8')))
  })
  req.on('error', reject)
  req.end()
})

/** Whether a TCP connection to host:port succeeds. */
const reachable = (host: string, port: number) => new Promise<boolean>((resolve) => {
  const s = connect({ host, port, timeout: 2000 })
  s.once('connect', () => { s.destroy(); resolve(true) })
  s.once('error', () => resolve(false))
  s.once('timeout', () => { s.destroy(); resolve(false) })
})
/** This machine's own non-loopback IPv4 addresses (LAN, VPN, virtual adapters). */
const externalAddresses = () => Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i!.address)
const BIG = 'x'.repeat(70 * 1024) // over the spike's 64 KiB body cap

const contentTypes: string[] = []
async function connectedClient(mcp: string, token: string, mode: 'legacy' | 'auto' | { pin: string }) {
  const client = new Client({ name: 'spike-test', version: '0.0.0' }, { versionNegotiation: { mode } })
  const recording: typeof fetch = async (input, init) => { const r = await fetch(input, init); contentTypes.push(`${mode === 'legacy' ? 'legacy' : 'modern'} ${r.headers.get('content-type')}`); return r }
  const transport = new StreamableHTTPClientTransport(new URL(mcp), { fetch: recording, requestInit: { headers: { authorization: `Bearer ${token}` } } })
  await client.connect(transport)
  return client
}

type On = (which: 'a' | 'b' | 'alternate') => string
/** The whole journey a client takes: registration and authorization on one instance, the token exchange on another. */
async function authorizeFlow(on: On, registerOn: 'a' | 'b', exchangeOn: 'a' | 'b', session: string, mcp: string) {
  const register = on(registerOn)
  const metadata = await discoverAuthorizationServerMetadata(register)
  const client = await registerClient(register, { metadata, clientMetadata: { client_name: 'Spike test client', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] } })
  const { authorizationUrl, codeVerifier } = await startAuthorization(register, { metadata, clientInformation: client, redirectUrl: REDIRECT, scope: 'spike:read', state: 'state-1', resource: new URL(mcp) })
  const run = await consent(authorizationUrl, new Jar({ orbit_session: session }))
  const code = run.redirect?.searchParams.get('code') ?? ''
  const exchange = on(exchangeOn)
  const exchangeMetadata = await discoverAuthorizationServerMetadata(exchange)
  const tokens = await exchangeAuthorization(exchange, { metadata: exchangeMetadata, clientInformation: client, authorizationCode: code, iss: run.redirect?.searchParams.get('iss') ?? undefined, codeVerifier, redirectUri: REDIRECT, resource: new URL(mcp) })
  secretsSeen.push(code, codeVerifier, tokens.access_token, tokens.refresh_token ?? '')
  return { metadata, client, run, code, codeVerifier, tokens }
}

for (const runtime of ['node', 'netlify'] as Runtime[]) {
  describe(`compatibility on the ${runtime === 'node' ? 'Node server build' : 'Netlify function handler'} (two processes, one disposable database)`, () => {
    let db: Awaited<ReturnType<typeof startIsolatedDatabase>>
    let a: OrbitProcess
    let b: OrbitProcess
    let issuer: string
    let mcp: string
    let flow: Awaited<ReturnType<typeof authorizeFlow>>
    let balancer: Awaited<ReturnType<typeof startBalancer>>
    let env: Record<string, string>
    /** Route the next requests (through the issuer's origin) to instance a, b, or alternately. */
    const on: On = (which) => { balancer.state.target = which; return issuer }

    beforeAll(async () => {
      db = await startIsolatedDatabase()
      const port = await freePort()
      issuer = `http://127.0.0.1:${port}`
      mcp = `${issuer}/mcp`
      // Both processes share the issuer and keys (as instances of one deployment would), and the database.
      env = await spikeEnv({ databaseUrl: db.url, databaseId: db.databaseId, issuer })
      a = await startOrbit(runtime, env)
      // Another instance, with the probe, and the login shortcut behind this run's access code
      b = await startOrbit(runtime, { ...env, ORBIT_SPIKE_PROBE_TOOL: 'on', ORBIT_SPIKE_LOGIN_SHORTCUT: 'on', ORBIT_SPIKE_LOGIN_SHORTCUT_CODE: SHORTCUT_CODE })
      balancer = await startBalancer(port, { a: a.base, b: b.base })
    }, 120_000)
    afterAll(async () => {
      const logs = [...a.logs, ...b.logs].join('')
      console.log(`--- spike diagnostics (${runtime}) ---\n${logs.split('\n').filter((l) => l.includes('[assistant-spike]')).join('\n')}`)
      // Nothing secret ever reaches ordinary logs.
      for (const secret of [...secretsSeen, db.users.ada.session, db.users.ben.session].filter((s) => s.length > 8)) expect(logs).not.toContain(secret)
      expect(logs).not.toMatch(/failed to setup SSRF protection/)
      await balancer?.close()
      await Promise.all([a?.stop(), b?.stop()])
      await db?.close()
    })

    it('publishes protected resource and authorization server metadata, and challenges an unauthenticated call', async () => {
      const prm = await (await fetch(`${issuer}/.well-known/oauth-protected-resource/mcp`)).json()
      expect(prm).toMatchObject({ resource: mcp, authorization_servers: [issuer], scopes_supported: ['spike:read'] })
      expect((await fetch(`${issuer}/.well-known/oauth-protected-resource`)).status).toBe(200)

      const as = await (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json()
      expect(as.issuer).toBe(issuer)
      expect(as.code_challenge_methods_supported).toEqual(['S256'])
      expect(as.token_endpoint_auth_methods_supported).toEqual(['none'])
      expect(as.response_types_supported).toEqual(['code'])
      expect(as.registration_endpoint).toBe(`${issuer}/oauth/register`)
      expect(as.revocation_endpoint).toBe(`${issuer}/oauth/revoke`)
      expect(as.client_id_metadata_document_supported).toBe(true)
      expect(as.authorization_response_iss_parameter_supported).toBe(true)

      const res = await mcpPost(issuer, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toBe(`Bearer error="invalid_token", error_description="Missing Authorization header", scope="spike:read", resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp"`)
    })

    it('completes authorization code + PKCE with the resource indicator, consent on Orbit\'s page, and the code exchanged on another instance', async () => {
      flow = await authorizeFlow(on, 'a', 'b', db.users.ada.session, mcp)
      expect(flow.run.page).toContain('Connect an assistant to Orbit?')
      expect(flow.run.page).toContain('claude.ai') // the redirect host is shown
      expect(flow.run.redirect?.origin + flow.run.redirect!.pathname).toBe(REDIRECT)
      expect(flow.run.redirect?.searchParams.get('state')).toBe('state-1')
      expect(flow.run.redirect?.searchParams.get('iss')).toBe(issuer) // RFC 9207
      expect(flow.tokens.token_type.toLowerCase()).toBe('bearer')
      expect(flow.tokens.scope).toBe('spike:read')
      expect(flow.tokens.refresh_token).toBeTruthy()
      expect(flow.tokens.expires_in).toBeGreaterThan(0)
    })

    it('serves MCP statelessly: 2026-07-28 (server/discover) and 2025-era initialize, empty catalogue, either instance', async () => {
      for (const which of ['a', 'b'] as const) {
        const base = on(which)
        const modern = await connectedClient(`${base}/mcp`, flow.tokens.access_token, 'auto')
        expect(modern.getNegotiatedProtocolVersion?.() ?? 'n/a').toBe('2026-07-28')
        const legacy = await connectedClient(`${base}/mcp`, flow.tokens.access_token, 'legacy')
        expect(legacy.getNegotiatedProtocolVersion?.() ?? 'n/a').toBe('2025-11-25')
        for (const client of [modern, legacy]) {
          const { tools } = await client.listTools()
          if (which === 'a') expect(tools).toEqual([]) // empty catalogue accepted by the official client
          else expect(tools.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([['spike_diagnostic', true]])
          await client.close()
        }
      }
      // Modern exchanges are plain JSON; legacy ones SSE-framed
      expect(contentTypes.filter((c) => c.startsWith('modern')).every((c) => /application\/json/.test(c))).toBe(true)
      expect(contentTypes.some((c) => c.startsWith('modern'))).toBe(true)
      const probe = await connectedClient(`${on('b')}/mcp`, flow.tokens.access_token, 'auto')
      const result = await probe.callTool({ name: 'spike_diagnostic', arguments: {} })
      expect(result.content).toEqual([{ type: 'text', text: 'Orbit experimental connection: reachable and authorized.' }])
      await probe.close()
    })

    it('answers plain JSON, refuses GET, wrong media types, unknown protocol versions and foreign origins', async () => {
      const auth = { authorization: `Bearer ${flow.tokens.access_token}` }
      const legacyInit = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } }
      const ok = await mcpPost(on('a'), legacyInit, auth)
      expect(ok.status).toBe(200)
      // 2025-era replies come as one SSE event that ends with the request (the SDK's legacy leg has no JSON mode)
      expect(ok.headers.get('content-type')).toMatch(/^text\/event-stream/)
      expect(ok.headers.get('mcp-session-id')).toBeNull() // stateless: no session is minted
      expect((await fetch(`${on('a')}/mcp`, { headers: { ...auth, accept: 'text/event-stream' } })).status).toBe(405)
      expect((await mcpPost(on('a'), 'not json', auth)).status).toBe(400)
      expect((await fetch(`${on('a')}/mcp`, { method: 'POST', headers: { ...auth, 'content-type': 'text/plain', accept: 'application/json, text/event-stream' }, body: JSON.stringify(legacyInit) })).status).toBe(415)
      expect((await mcpPost(on('a'), { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, { ...auth, 'mcp-protocol-version': '1999-01-01' })).status).toBe(400)
      expect((await mcpPost(on('a'), legacyInit, { ...auth, origin: 'https://evil.example' })).status).toBe(403)
    })

    it('refuses invalid, expired, foreign-audience and wrong-scope tokens', async () => {
      expect((await mcpPost(on('a'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { authorization: 'Bearer not-a-token' })).status).toBe(401)
      // Forge records the server never issued, from a real one: another audience, another scope.
      const [row] = await db.sql<{ payload: Record<string, unknown> }[]>`SELECT payload FROM orbit_spike.oidc WHERE model = 'AccessToken' AND id = ${flow.tokens.access_token}`
      expect(row).toBeTruthy()
      const past = Math.floor(Date.now() / 1000) - 60
      // Expired by its own exp claim (the stored row itself still unexpired): refused all the same.
      for (const [id, change, status] of [['forged-audience-0000000000000000000000000', { aud: 'https://elsewhere.example/mcp' }, 401], ['forged-scope-000000000000000000000000000000', { scope: 'other:read' }, 403], ['forged-expired-0000000000000000000000000000', { exp: past, iat: past - 300 }, 401]] as const) {
        await db.sql`INSERT INTO orbit_spike.oidc (model, id, payload, grant_id, expires_at) VALUES ('AccessToken', ${id}, ${db.sql.json({ ...row!.payload, jti: id, ...change } as never)}, ${row!.payload.grantId as string}, now() + interval '5 minutes')`
        expect((await mcpPost(on('a'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { authorization: `Bearer ${id}` })).status).toBe(status)
      }
    })

    it('refuses a reused code (and revokes what it issued), a wrong PKCE verifier and an unregistered redirect', async () => {
      const metadata = flow.metadata
      // Reuse: the first exchange already happened in authorizeFlow
      await expect(exchangeAuthorization(on('a'), { metadata, clientInformation: flow.client, authorizationCode: flow.code, iss: issuer, codeVerifier: flow.codeVerifier, redirectUri: REDIRECT, resource: new URL(mcp) })).rejects.toThrow(/invalid_grant|grant/i)

      const fresh = await authorizeFlow(on, 'a', 'a', db.users.ada.session, mcp)
      const again = await startAuthorization(on('a'), { metadata, clientInformation: fresh.client, redirectUrl: REDIRECT, scope: 'spike:read', state: 's2', resource: new URL(mcp) })
      const run = await consent(again.authorizationUrl, new Jar({ orbit_session: db.users.ada.session }))
      const code = run.redirect!.searchParams.get('code')!
      secretsSeen.push(code)
      await expect(exchangeAuthorization(on('a'), { metadata, clientInformation: fresh.client, authorizationCode: code, iss: run.redirect!.searchParams.get('iss') ?? undefined, codeVerifier: 'x'.repeat(64), redirectUri: REDIRECT, resource: new URL(mcp) })).rejects.toThrow(/grant request is invalid|invalid_grant/i) // server: "code_verifier does not match code_challenge"

      const bad = await startAuthorization(on('a'), { metadata, clientInformation: fresh.client, redirectUrl: 'https://evil.example/callback', scope: 'spike:read', state: 's3', resource: new URL(mcp) })
      const refused = await hop(new Jar({ orbit_session: db.users.ada.session }), bad.authorizationUrl.href)
      expect(refused.status).toBe(400) // shown here, never redirected to an unregistered URI
      expect(refused.headers.get('location')).toBeNull()

      const target = await startAuthorization(on('a'), { metadata, clientInformation: fresh.client, redirectUrl: REDIRECT, scope: 'spike:read', state: 's4', resource: new URL('https://elsewhere.example/mcp') })
      const res = await hop(new Jar({ orbit_session: db.users.ada.session }), target.authorizationUrl.href)
      expect(new URL(res.headers.get('location')!).searchParams.get('error')).toBe('invalid_target')
    })

    it('rotates refresh tokens on another instance, and treats reuse of a rotated one as revocation', async () => {
      const f = await authorizeFlow(on, 'a', 'a', db.users.ada.session, mcp)
      const rotated = await refreshAuthorization(on('b'), { metadata: f.metadata, clientInformation: f.client, refreshToken: f.tokens.refresh_token!, resource: new URL(mcp) })
      secretsSeen.push(rotated.access_token, rotated.refresh_token ?? '')
      expect(rotated.refresh_token).toBeTruthy()
      expect(rotated.refresh_token).not.toBe(f.tokens.refresh_token)
      expect((await mcpPost(on('a'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'r', version: '0' } } }, { authorization: `Bearer ${rotated.access_token}` })).status).toBe(200)
      await expect(refreshAuthorization(on('a'), { metadata: f.metadata, clientInformation: f.client, refreshToken: f.tokens.refresh_token!, resource: new URL(mcp) })).rejects.toThrow(/invalid_grant|grant/i)
      // Reuse detection revoked the whole grant, including the rotated tokens
      expect((await mcpPost(on('a'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { authorization: `Bearer ${rotated.access_token}` })).status).toBe(401)
    })

    it('stops access after RFC 7009 revocation, and after disconnecting on Orbit\'s side', async () => {
      const f = await authorizeFlow(on, 'a', 'a', db.users.ben.session, mcp)
      const ok = () => mcpPost(on('b'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'r', version: '0' } } }, { authorization: `Bearer ${f.tokens.access_token}` })
      expect((await ok()).status).toBe(200)
      const revoke = await fetch(`${on('a')}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: f.tokens.access_token, client_id: f.client.client_id }) })
      expect(revoke.status).toBe(200)
      expect((await ok()).status).toBe(401)

      // The library revokes every token of the grant with it (revoke(): revokeByGrantId on each token
      // model), keeping only the Grant record: the refresh token no longer works either.
      await expect(refreshAuthorization(on('a'), { metadata: f.metadata, clientInformation: f.client, refreshToken: f.tokens.refresh_token!, resource: new URL(mcp) })).rejects.toThrow(/grant request is invalid|invalid_grant/i)

      // A new connection, then disconnect the whole grant from Orbit's page
      const g = await authorizeFlow(on, 'a', 'b', db.users.ben.session, mcp)
      const refreshed = await refreshAuthorization(on('b'), { metadata: g.metadata, clientInformation: g.client, refreshToken: g.tokens.refresh_token!, resource: new URL(mcp) })
      secretsSeen.push(refreshed.access_token, refreshed.refresh_token ?? '')
      const jar = new Jar({ orbit_session: db.users.ben.session })
      const page = await (await hop(jar, `${on('a')}/spike/connections`)).text()
      // The grant that issued the current token (the first connection's Grant record is kept by the
      // library's revokeGrantPolicy after RFC 7009 revocation, so it is still listed too)
      const [issued] = await db.sql<{ grantId: string }[]>`SELECT grant_id AS "grantId" FROM orbit_spike.oidc WHERE model = 'AccessToken' AND id = ${refreshed.access_token}`
      const grantId = issued!.grantId
      expect(page).toContain(`/spike/connections/${grantId}/revoke`)
      expect(page.match(/\/spike\/connections\/[\w-]+\/revoke/g)).toHaveLength(2)
      expect((await hop(jar, `${on('a')}/spike/connections/${grantId}/revoke`, { method: 'POST' })).status).toBe(303)
      expect((await mcpPost(on('b'), { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { authorization: `Bearer ${refreshed.access_token}` })).status).toBe(401)
      await expect(refreshAuthorization(on('b'), { metadata: g.metadata, clientInformation: g.client, refreshToken: refreshed.refresh_token!, resource: new URL(mcp) })).rejects.toThrow(/grant request is invalid|invalid_grant/i)
    })

    it('refuses client metadata documents that are not https or resolve to special-use addresses', async () => {
      const jar = new Jar({ orbit_session: db.users.ada.session })
      for (const clientId of ['http://example.com/client.json', 'https://127.0.0.1/client.json', 'https://localhost/client.json', 'https://169.254.169.254/latest/meta-data']) {
        const url = new URL(`${on('a')}/oauth/authorize`)
        url.search = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', scope: 'spike:read', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', resource: mcp }).toString()
        const res = await hop(jar, url.href)
        expect(res.status, clientId).toBe(400) // invalid_client, rendered here, never redirected
        expect(await res.text(), clientId).toMatch(/invalid_client/)
      }
    })

    it('asks for consent through Orbit\'s session, and refuses without one when the shortcut is off', async () => {
      const metadata = flow.metadata
      const { authorizationUrl } = await startAuthorization(on('a'), { metadata, clientInformation: flow.client, redirectUrl: REDIRECT, scope: 'spike:read', state: 's5', resource: new URL(mcp) })
      const run = await consent(authorizationUrl, new Jar())
      expect(run.hops[1]!.status).toBe(401) // no Orbit session in the isolated database: no consent
      const denied = await consent((await startAuthorization(on('a'), { metadata, clientInformation: flow.client, redirectUrl: REDIRECT, scope: 'spike:read', state: 's6', resource: new URL(mcp) })).authorizationUrl, new Jar({ orbit_session: db.users.ada.session }), 'deny')
      expect(denied.redirect?.searchParams.get('error')).toBe('access_denied')
    })

    it('listens on loopback only: unreachable on this machine\'s other addresses', async () => {
      for (const p of [a, b]) {
        const port = Number(new URL(p.base).port)
        expect(await reachable('127.0.0.1', port)).toBe(true)
        for (const address of externalAddresses()) expect(await reachable(address, port), `${address}:${port}`).toBe(false)
      }
      console.log(`loopback check (${runtime}): non-loopback addresses tried: ${externalAddresses().length}`)
    })

    it('answers only the allowlisted routes: Orbit\'s pages, API and static files are 404 in a spike process', async () => {
      const asset = runtime === 'node' ? readdirSync('.output/public/_nuxt').find((f) => f.endsWith('.js')) : 'x.js'
      for (const path of ['/', '/api/me', '/api/workspaces', '/settings', '/favicon.svg', '/fonts/inter/InterVariable.woff2', `/_nuxt/${asset}`, '/robots.txt',
        '/oauth/userinfo', '/oauth/introspect', '/oauth/end-session', '/oauth/register/some-client', '/oauth/device', '/spike/elsewhere', '/spike/interaction', '/.well-known/oauth-elsewhere', '/mcp/extra']) {
        const res = await fetch(on('a') + path)
        expect(res.status, path).toBe(404)
        expect(await res.text(), path).toBe('Not found')
      }
      expect((await fetch(`${on('a')}/api/auth/code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"email":"a@b.c"}' })).status).toBe(404)
    })

    it('caps request bodies at 64 KiB, declared or streamed, before any library reads them', async () => {
      // Straight to an instance (not through the balancer): the refusal closes the connection.
      for (const p of [a, b]) {
        const register = await fetch(`${p.base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: BIG, redirect_uris: [REDIRECT] }) })
        expect(register.status).toBe(413)
        // Before authentication: an unauthenticated caller can't make the server hold a large body either
        expect((await mcpPost(p.base, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { pad: BIG } }, { authorization: 'Bearer not-a-token' })).status).toBe(413)
        // No Content-Length: a chunked body, counted as it arrives
        const chunk = new TextEncoder().encode('x'.repeat(1024))
        const body = new ReadableStream({ start(c) { for (let i = 0; i < 70; i++) c.enqueue(chunk); c.close() } })
        const streamed = await fetch(`${p.base}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, duplex: 'half' } as RequestInit)
        expect(streamed.status).toBe(413)
        // Far beyond the cap (2 MiB streamed): refused, by a 413 or by closing the connection, never processed
        const huge = new ReadableStream({ start(c) { for (let i = 0; i < 2048; i++) c.enqueue(chunk); c.close() } })
        const outcome = await fetch(`${p.base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: huge, duplex: 'half' } as RequestInit).then((r) => r.status, () => 'connection closed')
        expect([413, 'connection closed']).toContain(outcome)
      }
    })

    /** Through the shortcut on instance b: a fresh authorization, its interaction page, and one shortcut submission. */
    async function shortcutAttempt(code: string) {
      const { authorizationUrl } = await startAuthorization(on('b'), { metadata: flow.metadata, clientInformation: flow.client, redirectUrl: REDIRECT, scope: 'spike:read', state: 'sc', resource: new URL(mcp) })
      const jar = new Jar()
      const toInteraction = await hop(jar, authorizationUrl.href)
      const interaction = new URL(toInteraction.headers.get('location')!, authorizationUrl)
      const page = await (await hop(jar, interaction.href)).text()
      const submit = (c: string) => hop(jar, `${interaction.href}/shortcut`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ user: db.users.ada.id, code: c }) })
      return { jar, page, res: await submit(code), submit, authorizationUrl }
    }

    it('protects the login shortcut with the run\'s access code', async () => {
      const wrong = await shortcutAttempt('not-the-code-0000000000000000')
      expect(wrong.page).toContain('Access code for this run')
      expect(wrong.res.status).toBe(403)
      expect(wrong.jar.header()).not.toContain('orbit_session') // no session for a wrong code
      expect((await wrong.submit('')).status).toBe(403)

      const right = await shortcutAttempt(SHORTCUT_CODE)
      expect(right.res.status).toBe(303)
      expect(right.jar.header()).toContain('orbit_session')
      const run = await consent(right.authorizationUrl, right.jar) // the shortcut's session reaches consent
      const code = run.redirect?.searchParams.get('code')
      expect(code).toBeTruthy()
      secretsSeen.push(code!)
    })

    it('locks the login shortcut after repeated wrong codes, for every instance (the count is in the database)', async () => {
      const attempt = await shortcutAttempt('still-not-the-code-00000000000')
      for (let i = 0; i < 5; i++) await attempt.submit(`guess-${i}-000000000000000000000`)
      expect((await attempt.submit(SHORTCUT_CODE)).status).toBe(403) // even the right code, once locked
      expect(b.logs.join('')).toMatch(/\[assistant-spike\] login shortcut locked after repeated wrong access codes/)
      const [row] = await db.sql<{ failures: number }[]>`SELECT failures FROM orbit_spike.lockout WHERE name = 'login-shortcut'`
      expect(row!.failures).toBeGreaterThanOrEqual(5)
      // A fresh instance (a new serverless invocation would be the same) is locked too
      const c = await startOrbit(runtime, { ...env, ORBIT_SPIKE_LOGIN_SHORTCUT: 'on', ORBIT_SPIKE_LOGIN_SHORTCUT_CODE: SHORTCUT_CODE })
      try {
        const { authorizationUrl } = await startAuthorization(c.base, { metadata: flow.metadata, clientInformation: flow.client, redirectUrl: REDIRECT, scope: 'spike:read', state: 'c', resource: new URL(mcp) })
        const jar = new Jar()
        const interaction = new URL((await hop(jar, authorizationUrl.href)).headers.get('location')!, c.base)
        expect((await hop(jar, interaction.href)).status).toBe(401) // the shortcut isn't offered
        const res = await hop(jar, `${interaction.href}/shortcut`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ user: db.users.ada.id, code: SHORTCUT_CODE }) })
        expect(res.status).toBe(403)
        expect(jar.header()).not.toContain('orbit_session')
      } finally {
        await c.stop()
      }
    })

    it('holds the client registration ceiling (25, in the database) against concurrent registrations on both instances', async () => {
      const count = async () => (await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM orbit_spike.oidc WHERE model = 'Client'`)[0]!.n
      const room = 25 - await count()
      expect(room).toBeGreaterThan(0)
      // All at once, alternating instances: far more than the room left
      const register = (i: number) => fetch(`${(i % 2 ? a : b).base}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_name: `Racer ${i}`, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }) })
      const statuses = await Promise.all(Array.from({ length: room + 20 }, (_, i) => register(i).then((r) => r.status)))
      expect(statuses.filter((s) => s === 201)).toHaveLength(room)
      expect(statuses.filter((s) => s !== 201).every((s) => s === 429)).toBe(true)
      expect(await count()).toBe(25)
      const res = await fetch(`${on('b')}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }) })
      expect(res.status).toBe(429)
      expect(await res.json()).toMatchObject({ error: 'temporarily_unavailable' })
      expect(await count()).toBe(25)
    })

    it('publishes only the configured issuer, whatever Host or X-Forwarded-* a request claims', async () => {
      const forged = { host: 'attacker.example', 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'https', forwarded: 'host=attacker.example;proto=https' }
      for (const p of [a, b]) {
        for (const path of ['/.well-known/openid-configuration', '/.well-known/oauth-authorization-server']) {
          const doc = JSON.parse(await rawGet(`${p.base}${path}`, forged))
          const urls = Object.entries(doc).filter(([k, v]) => typeof v === 'string' && (k === 'issuer' || k.endsWith('_endpoint') || k.endsWith('_uri')))
          expect(urls.length).toBeGreaterThan(4)
          for (const [k, v] of urls) expect((v as string) === issuer || (v as string).startsWith(`${issuer}/`), `${k}: ${v}`).toBe(true)
        }
        // The resume redirect after an authorization request stays on the issuer too
        const { authorizationUrl } = await startAuthorization(p.base, { metadata: flow.metadata, clientInformation: flow.client, redirectUrl: REDIRECT, scope: 'spike:read', state: 'f', resource: new URL(mcp) })
        const location = await rawGet(authorizationUrl.href.replace(issuer, p.base), forged, 'location')
        expect(location.startsWith('/') || location.startsWith(issuer)).toBe(true)
      }
    })
  })
}

describe('process isolation', () => {
  it('gives a spike process a minimal environment: nothing from the parent beyond what Node needs', () => {
    process.env.ORBIT_SPIKE_TEST_CANARY = 'parent-secret-canary'
    try {
      const env = isolatedProcessEnv({ ORBIT_ASSISTANT_SPIKE: 'on' })
      const out = spawnSync(process.execPath, ['-e', 'process.stdout.write(JSON.stringify(Object.keys(process.env)))'], { env, encoding: 'utf8' })
      const names: string[] = JSON.parse(out.stdout)
      expect(names).not.toContain('ORBIT_SPIKE_TEST_CANARY')
      // On Windows, libuv adds these to every child's environment from the parent's, even when an explicit
      // environment is given (its required variables). They are identity and path names, never credentials.
      const libuvWindows = process.platform === 'win32' ? ['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'SYSTEMDRIVE', 'USERDOMAIN', 'USERNAME', 'USERPROFILE', 'WINDIR'] : []
      const allowed = new Set(['PATH', 'SystemRoot', 'TEMP', 'TMP', 'ORBIT_ASSISTANT_SPIKE', 'NITRO_HOST', 'HOST', ...libuvWindows].map((n) => n.toUpperCase()))
      expect(names.filter((n) => !allowed.has(n.toUpperCase()))).toEqual([])
      expect(env.NITRO_HOST).toBe('127.0.0.1')
      // Loopback can't be overridden by the caller
      expect(isolatedProcessEnv({ NITRO_HOST: '0.0.0.0', HOST: '0.0.0.0' })).toMatchObject({ NITRO_HOST: '127.0.0.1', HOST: '127.0.0.1' })
    } finally {
      delete process.env.ORBIT_SPIKE_TEST_CANARY
    }
  })
})

describe('fails closed', () => {
  // The spike's paths, then Orbit's own (a page, the API, a static file)
  const SPIKE_PATHS = ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/oauth/authorize', '/mcp', '/spike/connections']
  const probe = async (env: Record<string, string>) => {
    const p = await startOrbit('node', env)
    try {
      const statuses = await Promise.all([...SPIKE_PATHS, '/', '/api/me', '/favicon.svg'].map(async (path) => (await fetch(p.base + path, path === '/mcp' ? { method: 'POST' } : {})).status))
      return { statuses, logs: p.logs.join('') }
    } finally {
      await p.stop()
    }
  }
  let marked: Awaited<ReturnType<typeof startIsolatedDatabase>>
  let unmarked: Awaited<ReturnType<typeof startIsolatedDatabase>>
  beforeAll(async () => { [marked, unmarked] = await Promise.all([startIsolatedDatabase(), startIsolatedDatabase({ marker: false })]) }, 120_000)
  afterAll(async () => { await Promise.all([marked?.close(), unmarked?.close()]) })

  it('is off by default: no experimental endpoint exists without ORBIT_ASSISTANT_SPIKE=on', async () => {
    const env = await spikeEnv({ databaseUrl: marked.url, databaseId: marked.databaseId, issuer: 'http://127.0.0.1:1' })
    const { ORBIT_ASSISTANT_SPIKE: _, ...withoutSwitch } = env
    const { statuses, logs } = await probe(withoutSwitch)
    // Spike paths 404; Orbit itself is untouched (its page and API answer, its static file is served)
    expect(statuses.slice(0, 5)).toEqual([404, 404, 404, 404, 404])
    expect(statuses[5]).not.toBe(404)
    expect(statuses[6]).not.toBe(404)
    expect(statuses[7]).toBe(200)
    expect(logs).not.toMatch(/assistant-spike/)
  }, 60_000)

  const HOSTED = 'postgres://u:secretpw@db.example.supabase.co:6543/postgres'
  type Dbs = { marked: typeof marked; unmarked: typeof unmarked }
  const cases: [string, (d: Dbs) => Record<string, string>, RegExp][] = [
    ['no isolated database', () => ({ ORBIT_SPIKE_DATABASE_URL: '' }), /no isolated database configured/],
    ['a non-loopback database that was never approved', () => ({ ORBIT_SPIKE_DATABASE_URL: HOSTED }), /isolated database host is not approved/],
    ['a database host other than the approved one', () => ({ ORBIT_SPIKE_DATABASE_URL: HOSTED, ORBIT_SPIKE_DATABASE_HOST: 'db.approved.example' }), /not the approved host/],
    ['connection options in the database URL (sslmode)', (d) => ({ ORBIT_SPIKE_DATABASE_URL: d.marked.url + '?sslmode=disable' }), /must not carry connection options/],
    ['the approved host reached without TLS', (d) => ({ ORBIT_SPIKE_DATABASE_HOST: new URL(d.marked.url).hostname }), /unreachable, or its TLS certificate could not be verified/],
    ['no approved database identity configured', () => ({ ORBIT_SPIKE_DATABASE_ID: '' }), /no approved database identity configured/],
    ['a database without the spike\'s identity', (d) => ({ ORBIT_SPIKE_DATABASE_URL: d.unmarked.url, ORBIT_SPIKE_DATABASE_ID: d.unmarked.databaseId }), /identity was not found/],
    ['the marker, but another database\'s identity', () => ({ ORBIT_SPIKE_DATABASE_ID: '00000000-0000-4000-8000-000000000000' }), /identity was not found/],
    ['an http issuer that isn\'t loopback', () => ({ ORBIT_SPIKE_ISSUER: 'http://spike.example' }), /no valid issuer configured/],
    ['no signing keys', () => ({ ORBIT_SPIKE_JWKS: '' }), /no signing keys/],
    ['Orbit\'s own database setting visible to it', () => ({ NUXT_DATABASE_URL: HOSTED }), /Orbit's own settings are present in the environment \(NUXT_DATABASE_URL\)/],
    ['a Supabase key visible to it', () => ({ NUXT_SUPABASE_KEY: 'sb_secret_example_value' }), /\(NUXT_SUPABASE_KEY\)/],
    ['the login shortcut on without a strong access code', () => ({ ORBIT_SPIKE_LOGIN_SHORTCUT: 'on', ORBIT_SPIKE_LOGIN_SHORTCUT_CODE: 'short' }), /login shortcut enabled without a strong access code/],
  ]
  for (const [why, change, reason] of cases) {
    it(`refuses to serve with ${why}, and serves nothing of Orbit either`, async () => {
      const env = await spikeEnv({ databaseUrl: marked.url, databaseId: marked.databaseId, issuer: 'http://127.0.0.1:1' })
      const { statuses, logs } = await probe({ ...env, ...change({ marked, unmarked }) })
      expect(statuses).toEqual([404, 404, 404, 404, 404, 404, 404, 404])
      expect(logs).toMatch(/\[assistant-spike\] experimental endpoints disabled: /)
      expect(logs).toMatch(reason)
      expect(logs).not.toMatch(/supabase\.co|postgres:\/\/|secretpw|sb_secret|short\b/) // the reason names no URL or value
    }, 60_000)
  }
})
