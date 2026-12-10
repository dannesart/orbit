// EXPERIMENTAL (A1.2b spike, never merged): OAuth + MCP compatibility evidence on Orbit's real builds.
// Evidence level per describe: "Node server" (the built .output, two processes sharing one disposable
// database) and "Netlify handler" (the built Netlify function's exported handler, two processes).
// Neither is Netlify's hosted runtime, and neither is a real assistant.
import { Client, StreamableHTTPClientTransport, discoverAuthorizationServerMetadata, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spikeEnv, startIsolatedDatabase } from '../../scripts/spike/isolated-db.mjs'
import { Jar, type OrbitProcess, type Runtime, consent, freePort, hop, mcpPost, startBalancer, startOrbit } from './harness'

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
const secretsSeen: string[] = [] // every token, code and verifier the tests handle: none may appear in logs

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
    /** Route the next requests (through the issuer's origin) to instance a, b, or alternately. */
    const on: On = (which) => { balancer.state.target = which; return issuer }

    beforeAll(async () => {
      db = await startIsolatedDatabase()
      const port = await freePort()
      issuer = `http://127.0.0.1:${port}`
      mcp = `${issuer}/mcp`
      // Both processes share the issuer and keys (as instances of one deployment would), and the database.
      const env = await spikeEnv({ databaseUrl: db.url, issuer })
      a = await startOrbit(runtime, env)
      b = await startOrbit(runtime, { ...env, ORBIT_SPIKE_PROBE_TOOL: 'on' }) // another instance, with the probe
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
  })
}

describe('fails closed', () => {
  const probe = async (env: Record<string, string>) => {
    const p = await startOrbit('node', env)
    try {
      const statuses = await Promise.all(['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/oauth/authorize', '/mcp', '/spike/connections'].map(async (path) => (await fetch(p.base + path, path === '/mcp' ? { method: 'POST' } : {})).status))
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
    const env = await spikeEnv({ databaseUrl: marked.url, issuer: 'http://127.0.0.1:1' })
    const { ORBIT_ASSISTANT_SPIKE: _, ...withoutSwitch } = env
    const { statuses, logs } = await probe(withoutSwitch)
    expect(statuses).toEqual([404, 404, 404, 404, 404])
    expect(logs).not.toMatch(/assistant-spike/)
  }, 60_000)

  for (const [why, change] of [
    ['no isolated database', { ORBIT_SPIKE_DATABASE_URL: '' }],
    ['a non-loopback (hosted) database', { ORBIT_SPIKE_DATABASE_URL: 'postgres://u:p@db.example.supabase.co:6543/postgres' }],
    ['a loopback database without the isolation marker', 'unmarked'],
    ['no signing keys', { ORBIT_SPIKE_JWKS: '' }],
  ] as const) {
    it(`refuses to serve with ${why}`, async () => {
      const env = await spikeEnv({ databaseUrl: change === 'unmarked' ? unmarked.url : marked.url, issuer: 'http://127.0.0.1:1' })
      const { statuses, logs } = await probe(change === 'unmarked' ? env : { ...env, ...change })
      expect(statuses).toEqual([404, 404, 404, 404, 404])
      expect(logs).toMatch(/\[assistant-spike\] experimental endpoints disabled: /)
      expect(logs).not.toMatch(/supabase\.co|postgres:\/\//) // the reason names no URL
    }, 60_000)
  }
})
