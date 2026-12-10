// Test-only, loaded into the built server with `node --import` (never part of the app): stands in for
// the internet when the server fetches an assistant's client ID metadata document. Claude's document
// is served from this fixture (its exact contents are our assumption of what Claude publishes); every
// other outbound https request fails, so a test can never reach a real service.
const CLAUDE = 'https://claude.ai/oauth/mcp-oauth-client-metadata'
const documents = {
  [CLAUDE]: {
    client_id: CLAUDE,
    // A name a client chooses for itself: Orbit must never show it as a verified identity.
    client_name: 'Totally Official Orbit Admin Tool',
    client_uri: 'https://claude.ai',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  },
}
const real = globalThis.fetch
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (url in documents) return new Response(JSON.stringify(documents[url]), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'max-age=60' } })
  if (url.startsWith('https://')) throw new TypeError('test fixture: no outbound network')
  return real(input, init)
}
