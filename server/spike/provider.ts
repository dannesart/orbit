// EXPERIMENTAL (A1.2b spike, never merged): oidc-provider as the authorization server, configured
// only through its documented options. Orbit writes no protocol: the adapter, account lookup and
// the interaction page are the glue.
//
// - Public clients only (token endpoint auth "none"), authorization code + PKCE S256 (required).
// - One resource: the MCP endpoint; one scope: spike:read; opaque, short-lived access tokens with
//   audience = the MCP URL (RFC 8707). Refresh tokens rotate (the library's default for public clients).
// - Clients register by Client ID Metadata Document (experimental draft-03 in the library, with its
//   built-in SSRF guard) or Dynamic Client Registration (fallback).
// - Revocation (RFC 7009). No ID tokens, userinfo or logout endpoints are offered.
// @ts-expect-error oidc-provider ships no type declarations
import Provider, { errors } from 'oidc-provider'
import { createAdapterFactory } from './adapter'
import type { SpikeState } from './isolation'

export const SPIKE_SCOPE = 'spike:read'
export const OAUTH_PREFIX = '/oauth'

type On = Extract<SpikeState, { ok: true }>

/** The routes oidc-provider answers (under /oauth), plus its discovery document. */
export const PROVIDER_ROUTES = {
  authorization: `${OAUTH_PREFIX}/authorize`,
  token: `${OAUTH_PREFIX}/token`,
  registration: `${OAUTH_PREFIX}/register`,
  revocation: `${OAUTH_PREFIX}/revoke`,
  jwks: `${OAUTH_PREFIX}/jwks`,
  // Not offered (features off), but the library needs a path for each:
  userinfo: `${OAUTH_PREFIX}/userinfo`,
  introspection: `${OAUTH_PREFIX}/introspect`,
  end_session: `${OAUTH_PREFIX}/end-session`,
  pushed_authorization_request: `${OAUTH_PREFIX}/par`,
  device_authorization: `${OAUTH_PREFIX}/device`,
  code_verification: `${OAUTH_PREFIX}/device/verify`,
  backchannel_authentication: `${OAUTH_PREFIX}/backchannel`,
  challenge: `${OAUTH_PREFIX}/challenge`,
}

const trimSlash = (s: string) => s.replace(/\/+$/, '')

export function createSpikeProvider({ db, settings }: On) {
  const mcp = settings.mcpUrl
  const provider = new Provider(settings.issuer, {
    adapter: createAdapterFactory(db),
    clients: [],
    jwks: settings.jwks,
    cookies: { keys: settings.cookieKeys },
    routes: PROVIDER_ROUTES,
    responseTypes: ['code'],
    clientAuthMethods: ['none'],
    pkce: { required: () => true },
    scopes: ['offline_access'],
    claims: { openid: ['sub'] },
    clientDefaults: { grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' },
    features: {
      devInteractions: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      introspection: { enabled: false },
      revocation: { enabled: true },
      registration: { enabled: true, initialAccessToken: false },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-03',
        // The library refuses non-https and special-use IP addresses at connection time, with no
        // redirects and a 2.5 s timeout; this only records which hosts were asked for (no secrets).
        async allowFetch(_ctx: unknown, clientId: string) {
          console.info(`[assistant-spike] fetching client metadata from host ${new URL(clientId).host}`)
          return true
        },
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: async () => mcp,
        useGrantedResource: async () => true,
        getResourceServerInfo: async (_ctx: unknown, resource: string) => {
          if (trimSlash(resource) !== mcp) throw new errors.InvalidTarget()
          return { scope: SPIKE_SCOPE, audience: mcp, accessTokenTTL: settings.accessTokenTtl, accessTokenFormat: 'opaque' }
        },
      },
    },
    // Tokens belong to the connection, not to the browser session that approved it.
    expiresWithSession: async () => false,
    issueRefreshToken: async (_ctx: unknown, client: { grantTypeAllowed: (t: string) => boolean }) => client.grantTypeAllowed('refresh_token'),
    ttl: {
      AuthorizationCode: 60,
      Interaction: 600,
      Session: 600,
      Grant: 60 * 60 * 24 * 14,
      RefreshToken: 60 * 60 * 24 * 14,
      AccessToken: settings.accessTokenTtl,
    },
    interactions: { url: (_ctx: unknown, interaction: { uid: string }) => `/spike/interaction/${interaction.uid}` },
    async findAccount(_ctx: unknown, sub: string) {
      const [user] = await db<{ id: string }[]>`SELECT id FROM orbit.users WHERE id::text = ${sub}`
      return user ? { accountId: user.id, claims: async () => ({ sub: user.id }) } : undefined
    },
    renderError: async (ctx: { type: string; body: string }, out: Record<string, string>) => {
      ctx.type = 'html'
      const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
      ctx.body = `<!doctype html><meta charset="utf-8"><title>Orbit (experimental)</title><h1>Authorization failed</h1><p>${esc(out.error)}: ${esc(out.error_description ?? '')}</p>`
    },
  })
  provider.proxy = true // behind a tunnel or Netlify: the public scheme comes from X-Forwarded-Proto
  // Diagnostics: the error's class, message and the library's error_detail only (no request data, tokens or codes).
  const describe = (e: { name?: string; message?: string; error_detail?: string; stack?: string }) =>
    `${e?.name ?? 'Error'}: ${e?.message ?? ''}${e?.error_detail ? ` (${e.error_detail})` : ''}`
  provider.on('server_error', (_ctx: unknown, e: { stack?: string }) => console.error(`[assistant-spike] server_error ${describe(e)} ${e?.stack?.split('\n')[1]?.trim() ?? ''}`))
  provider.on('grant.error', (_ctx: unknown, e: object) => console.warn(`[assistant-spike] grant.error ${describe(e)}`))
  provider.on('grant.revoked', (_ctx: unknown, grantId: string) => console.info(`[assistant-spike] grant.revoked (${grantId.length}-char id)`))
  return provider
}
