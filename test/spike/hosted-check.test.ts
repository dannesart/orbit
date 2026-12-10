// EXPERIMENTAL (A1.2b spike, never merged): the post-deployment verification of the hosted experiment.
//
//   SPIKE_HOSTED_ISSUER=https://<throwaway-site>.netlify.app npx vitest run --config vitest.spike.config.ts test/spike/hosted-check.test.ts
//     public checks only: no secret needed (outbound HTTPS requests only, nothing exposed);
//   ... with SPIKE_SHORTCUT_CODE=<the run's code> in the operator's own environment:
//     also the full journey (registration, sign-in by the shortcut, consent, tokens, MCP, refresh, revocation).
// Without SPIKE_HOSTED_ISSUER it checks a local instance of the built Netlify function instead (this is
// how the check itself is verified in the spike suite).
import { Client, StreamableHTTPClientTransport, discoverAuthorizationServerMetadata, exchangeAuthorization, refreshAuthorization, registerClient, startAuthorization } from '@modelcontextprotocol/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { shortcutCode, spikeEnv, startIsolatedDatabase } from '../../scripts/spike/isolated-db.mjs'
import { Jar, consent, freePort, hop, mcpPost, startOrbit } from './harness'

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
const remote = process.env.SPIKE_HOSTED_ISSUER?.replace(/\/+$/, '')

describe(`hosted experiment checks (${remote ? 'remote' : 'local Netlify function'})`, () => {
  let issuer: string
  let code: string | undefined
  let cleanup = async () => {}

  beforeAll(async () => {
    if (remote) {
      issuer = remote
      code = process.env.SPIKE_SHORTCUT_CODE || undefined
      return
    }
    const db = await startIsolatedDatabase()
    const port = await freePort()
    issuer = `http://127.0.0.1:${port}`
    code = shortcutCode()
    const p = await startOrbit('netlify', await spikeEnv({ databaseUrl: db.url, databaseId: db.databaseId, issuer, extra: { ORBIT_SPIKE_LOGIN_SHORTCUT: 'on', ORBIT_SPIKE_LOGIN_SHORTCUT_CODE: code } }), port)
    cleanup = async () => { await p.stop(); await db.close() }
  }, 120_000)
  afterAll(() => cleanup())

  it('publishes metadata naming only the configured issuer, even to a request that claims another host', async () => {
    const prm = await (await fetch(`${issuer}/.well-known/oauth-protected-resource/mcp`)).json()
    expect(prm).toMatchObject({ resource: `${issuer}/mcp`, authorization_servers: [issuer], scopes_supported: ['spike:read'] })
    for (const headers of [{}, { 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'http', forwarded: 'host=attacker.example' }] as Record<string, string>[]) {
      const as = await (await fetch(`${issuer}/.well-known/oauth-authorization-server`, { headers })).json()
      expect(as.issuer).toBe(issuer)
      for (const [k, v] of Object.entries(as)) if (k.endsWith('_endpoint') || k.endsWith('_uri')) expect(String(v).startsWith(`${issuer}/`), k).toBe(true)
      expect(as.code_challenge_methods_supported).toEqual(['S256'])
    }
  })

  it('challenges an unauthenticated MCP call and refuses an invalid token', async () => {
    const res = await mcpPost(issuer, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp"`)
    expect((await mcpPost(issuer, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { authorization: 'Bearer not-a-token' })).status).toBe(401)
  })

  it('answers nothing outside the spike\'s routes', async () => {
    for (const path of ['/', '/api/me', '/api/workspaces', '/settings', '/favicon.svg', '/oauth/userinfo', '/oauth/introspect', '/spike/elsewhere']) {
      expect((await fetch(issuer + path, { redirect: 'manual' })).status, path).toBe(404)
    }
  })

  it('refuses oversized bodies and unsafe client metadata documents', async () => {
    const big = JSON.stringify({ client_name: 'x'.repeat(70 * 1024), redirect_uris: [REDIRECT] })
    expect((await fetch(`${issuer}/oauth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: big })).status).toBe(413)
    for (const clientId of ['http://example.com/client.json', 'https://127.0.0.1/client.json', 'https://169.254.169.254/latest/meta-data']) {
      const url = new URL(`${issuer}/oauth/authorize`)
      url.search = new URLSearchParams({ client_id: clientId, redirect_uri: REDIRECT, response_type: 'code', scope: 'spike:read', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', resource: `${issuer}/mcp` }).toString()
      expect((await fetch(url, { redirect: 'manual' })).status, clientId).toBe(400)
    }
  })

  it('completes the whole journey through the shortcut (needs the run\'s code)', async (ctx) => {
    if (!code) return ctx.skip()
    const mcp = new URL(`${issuer}/mcp`)
    const metadata = await discoverAuthorizationServerMetadata(issuer)
    const client = await registerClient(issuer, { metadata, clientMetadata: { client_name: 'Hosted check', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] } })
    const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, { metadata, clientInformation: client, redirectUrl: REDIRECT, scope: 'spike:read', state: 'hosted', resource: mcp })
    // Sign in by the shortcut (with the code), then consent
    const jar = new Jar()
    const interaction = new URL((await hop(jar, authorizationUrl.href)).headers.get('location')!, issuer)
    const page = await (await hop(jar, interaction.href)).text()
    const user = page.match(/<option value="([^"]+)">Ada \(test\)<\/option>/)?.[1]
    expect(user).toBeTruthy()
    expect((await hop(jar, `${interaction.href}/shortcut`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ user: user!, code: code! }) })).status).toBe(303)
    const run = await consent(authorizationUrl, jar)
    expect(run.redirect?.searchParams.get('iss')).toBe(issuer)
    const tokens = await exchangeAuthorization(issuer, { metadata, clientInformation: client, authorizationCode: run.redirect!.searchParams.get('code')!, iss: issuer, codeVerifier, redirectUri: REDIRECT, resource: mcp })
    expect(tokens.scope).toBe('spike:read')
    for (const mode of ['auto', 'legacy'] as const) {
      const mcpClient = new Client({ name: 'hosted-check', version: '0.0.0' }, { versionNegotiation: { mode } })
      await mcpClient.connect(new StreamableHTTPClientTransport(mcp, { requestInit: { headers: { authorization: `Bearer ${tokens.access_token}` } } }))
      expect((await mcpClient.listTools()).tools).toEqual([])
      await mcpClient.close()
    }
    const rotated = await refreshAuthorization(issuer, { metadata, clientInformation: client, refreshToken: tokens.refresh_token!, resource: mcp })
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token)
    const revoke = await fetch(`${issuer}/oauth/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: rotated.access_token, client_id: client.client_id }) })
    expect(revoke.status).toBe(200)
    expect((await mcpPost(issuer, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { authorization: `Bearer ${rotated.access_token}` })).status).toBe(401)
  }, 60_000)
})
