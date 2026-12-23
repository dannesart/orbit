// ChatGPT's own client, as Orbit's OAuth library (oidc-provider, configured exactly as provider.ts does)
// resolves it from ChatGPT's published client ID metadata document: a byte-exact copy, fetched from
// https://chatgpt.com/oauth/client.json on 2026-12-22 (assistant-integration/chatgpt-client-metadata.json).
//
// The document's default is private_key_jwt (a signed client assertion, keys at its jwks_uri); it also
// lists none. Orbit supports none only, with PKCE always required. These tests show what the library
// makes of that combination, and that nothing about it loosens what Orbit requires. No network: fetch
// is replaced, and every request the library makes is recorded.
import { readFileSync } from 'node:fs'
import { exportJWK, generateKeyPair } from 'jose'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { AssistantSettings } from '../server/assistant/config'
import { createAssistantProvider } from '../server/assistant/provider'
import { startTestDatabase } from './db'

const CHATGPT = 'https://chatgpt.com/oauth/client.json'
const CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect'
const PUBLISHED = readFileSync(new URL('./assistant-integration/chatgpt-client-metadata.json', import.meta.url))

let db: Awaited<ReturnType<typeof startTestDatabase>>
let jwks: AssistantSettings['jwks']
beforeAll(async () => {
  db = await startTestDatabase({ asApp: true })
  const { privateKey } = await generateKeyPair('RS256', { extractable: true })
  jwks = { keys: [{ ...(await exportJWK(privateKey)), use: 'sig', alg: 'RS256', kid: 'orbit' }] }
}, 60_000)
afterAll(async () => { await db?.close() })
afterEach(() => { vi.unstubAllGlobals() })

const settings = (clientHosts: string[]): AssistantSettings => ({
  issuer: 'https://orbit.example', mcpUrl: 'https://orbit.example/mcp', jwks, cookieKeys: ['k'.repeat(32)], clientHosts,
})

/** The internet, as far as the library can reach: ChatGPT's document (as published, or as given), and nothing else. */
function internet(document: string = PUBLISHED.toString('utf8')) {
  const fetched: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    fetched.push(url)
    if (url === CHATGPT) return new Response(document, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' } })
    throw new TypeError('no network in this test')
  })
  return fetched
}

/** A fresh provider (its own document cache), configured as Orbit configures it, and how it resolves ChatGPT. */
async function resolve(clientHosts: string[]) {
  const provider = createAssistantProvider(settings(clientHosts), db.sql)
  return (await provider.Client.find(CHATGPT)).metadata() as Record<string, unknown>
}

describe('ChatGPT’s published client document, as Orbit’s OAuth library resolves it', () => {
  it('is what ChatGPT publishes: private_key_jwt by default, none also supported, a JWT-bearer grant too, and a key set', () => {
    expect(JSON.parse(PUBLISHED.toString())).toEqual({
      client_id: CHATGPT,
      client_uri: 'https://chatgpt.com/',
      client_ip_ranges_uri: 'https://openai.com/chatgpt-connectors-oauth.json',
      redirect_uris: [CALLBACK],
      client_name: 'ChatGPT',
      logo_uri: 'https://persistent.oaistatic.com/sonic/misc/openai-logo.png',
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
      grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
      response_types: ['code'],
      token_endpoint_auth_signing_alg: 'RS256',
      jwks_uri: 'https://chatgpt.com/oauth/jwks.json',
    })
  })

  it('becomes a public client (none, the one method both sides support) with exactly its stable callback, the two grants Orbit offers, and nothing else fetched', async () => {
    const fetched = internet()
    const client = await resolve(['claude.ai', 'chatgpt.com'])
    expect(client).toMatchObject({
      client_id: CHATGPT,
      token_endpoint_auth_method: 'none', // its default, private_key_jwt, isn't one Orbit offers: the library takes none from its list
      grant_types: ['authorization_code', 'refresh_token'], // the JWT-bearer grant isn't Orbit's: dropped, never offered
      response_types: ['code'],
      redirect_uris: [CALLBACK],
    })
    expect(client.token_endpoint_auth_signing_alg).toBeUndefined() // no assertion method, so no assertion algorithm
    expect(client.client_secret).toBeUndefined() // and no shared secret
    expect(fetched).toEqual([CHATGPT]) // its key set is never fetched: nothing here uses it
  })

  it('would never become a client Orbit can’t hold to its rules: without none, it is refused, not let in unauthenticated', async () => {
    const onlySigned = JSON.parse(PUBLISHED.toString())
    onlySigned.token_endpoint_auth_methods_supported = ['private_key_jwt']
    internet(JSON.stringify(onlySigned))
    await expect(resolve(['claude.ai', 'chatgpt.com'])).rejects.toMatchObject({ error: 'invalid_client' })

    const withSecret = { ...JSON.parse(PUBLISHED.toString()), token_endpoint_auth_methods_supported: ['none', 'client_secret_post'] }
    internet(JSON.stringify(withSecret))
    await expect(resolve(['claude.ai', 'chatgpt.com'])).rejects.toMatchObject({ error: 'invalid_client' }) // shared secrets are refused outright

    const elsewhere = { ...JSON.parse(PUBLISHED.toString()), client_id: 'https://chatgpt.com/oauth/other.json' }
    internet(JSON.stringify(elsewhere))
    await expect(resolve(['claude.ai', 'chatgpt.com'])).rejects.toMatchObject({ error: 'invalid_client' }) // a document must name itself
  })

  it('is never even fetched where the deployment doesn’t accept chatgpt.com (production today: Claude alone)', async () => {
    const fetched = internet()
    await expect(resolve(['claude.ai'])).rejects.toMatchObject({ error: 'invalid_client' })
    expect(fetched).toEqual([])
  })
})
