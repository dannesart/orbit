// Test-only, loaded into the built server with `node --import` (never part of the app): stands in for
// the internet when the server fetches an assistant's client ID metadata document. Claude's document
// is served from this fixture (its exact contents are our assumption of what Claude publishes);
// ChatGPT's is a byte-exact copy of the one it publishes (chatgpt-client-metadata.json, fetched from
// https://chatgpt.com/oauth/client.json on 2026-12-22), served with its real headers. Every other
// outbound https request fails, so a test can never reach a real service; each one the server makes is
// logged ("[fixture] fetch <url>"), so a test can say what the server reached for.
import { readFileSync } from 'node:fs'

const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const CHATGPT = 'https://chatgpt.com/oauth/client.json'
const documents = {
  [CLAUDE]: {
    body: JSON.stringify({
      client_id: CLAUDE,
      // A name a client chooses for itself: Orbit must never show it as a verified identity.
      client_name: 'Totally Official Orbit Admin Tool',
      client_uri: 'https://claude.ai',
      redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
      grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
    headers: { 'content-type': 'application/json', 'cache-control': 'max-age=60' },
  },
  [CHATGPT]: {
    body: readFileSync(new URL('./chatgpt-client-metadata.json', import.meta.url)),
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' },
  },
}
const real = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url.startsWith('https://')) console.log(`[fixture] fetch ${url}`)
  if (url in documents) return new Response(documents[url].body, { status: 200, headers: documents[url].headers })
  if (url.startsWith('https://')) throw new TypeError('test fixture: no outbound network')
  return real(input, init)
}
