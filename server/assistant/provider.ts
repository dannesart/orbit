// Assistant connections: the authorization server (oidc-provider, configured only through its
// documented options; Orbit writes no protocol of its own).
//
// - Assistants identify themselves by a client ID metadata document (CIMD) at an https address on an
//   allowed host (NUXT_ASSISTANT_CLIENT_HOSTS), fetched with the library's SSRF protection. No dynamic
//   registration.
// - Public clients only, authorization code with PKCE (S256), one resource (this deployment's /mcp),
//   one scope, opaque short-lived access tokens, rotating refresh tokens, RFC 7009 revocation.
//   A document that prefers another method but also lists none (ChatGPT's: private_key_jwt by default,
//   none supported) is taken as the public client it can be; one without none is refused. Parameters of
//   methods not offered here (client_assertion, client_secret) are never read: nothing stands in for
//   PKCE, and no key set is fetched (test/assistant-chatgpt-client.test.ts, assistant-integration/chatgpt.test.ts).
// - Consent is absolute: a grant lasts 90 days from consent, and refresh tokens never outlive it.
// - Sign-in and consent are Orbit's own (/connect/<uid>, a real Orbit session; no shortcut).
// @ts-expect-error oidc-provider ships no type declarations
import Provider, { errors, interactionPolicy } from 'oidc-provider'
import type { Sql, TransactionSql } from 'postgres'
import { ASSISTANT_SCOPE, LIFETIMES, type AssistantSettings, assistantIdentity } from './config'
import { ConnectionRefused, establishConnection } from './connections'
import { hashId } from './hash'
import { createStore } from './store'

export const OAUTH_ROUTES = {
  authorization: '/oauth/authorize',
  token: '/oauth/token',
  revocation: '/oauth/revoke',
  jwks: '/oauth/jwks',
  // Not offered (features off), but the library needs a path for each:
  registration: '/oauth/register',
  userinfo: '/oauth/userinfo',
  introspection: '/oauth/introspect',
  end_session: '/oauth/end-session',
  pushed_authorization_request: '/oauth/par',
  device_authorization: '/oauth/device',
  code_verification: '/oauth/device/verify',
  backchannel_authentication: '/oauth/backchannel',
  challenge: '/oauth/challenge',
}

const now = () => Math.floor(Date.now() / 1000)
/** Seconds of consent left for a grant (absolute from its creation), never more than `cap`. */
export function consentLeft(grantIat: number | undefined, cap: number, at = now()) {
  const left = typeof grantIat === 'number' ? grantIat + LIFETIMES.consent - at : LIFETIMES.consent
  return Math.max(0, Math.min(cap, left))
}

const escapeHtml = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/**
 * The assistant has redeemed its authorization code: record its connection (connections.ts,
 * establishConnection). Refused, and so no token issued, unless the code names an account, a grant
 * that's still Orbit's, and an assistant Orbit accepts. Consent runs from when the grant was given.
 */
async function codeRedeemed(settings: AssistantSettings, db: TransactionSql, code: Record<string, unknown>) {
  const { grantId, accountId, clientId } = code
  const identity = assistantIdentity(settings, clientId)
  if (typeof grantId !== 'string' || typeof accountId !== 'string' || typeof clientId !== 'string' || !identity) {
    throw new errors.InvalidGrant('this authorization code can’t establish a connection')
  }
  const [grant] = await db<{ iat: string | null }[]>`
    SELECT payload->>'iat' AS iat FROM orbit.oauth_records WHERE issuer = ${settings.issuer} AND model = 'Grant' AND id_hash = ${hashId(grantId)}`
  const iat = Number(grant?.iat)
  if (!grant || !Number.isFinite(iat)) throw new errors.InvalidGrant('grant not found')
  try {
    await establishConnection(db, {
      userId: accountId, issuer: settings.issuer, clientId, clientHost: identity.host, grantId, scope: ASSISTANT_SCOPE,
      consentExpiresAt: new Date((iat + LIFETIMES.consent) * 1000),
    })
  } catch (e) {
    if (e instanceof ConnectionRefused) throw new errors.InvalidGrant(e.message)
    throw e
  }
}

/**
 * The library's prompts, and one more: every authorization request is answered on Orbit's own consent
 * page, by whoever is signed in to Orbit in that browser now. Without it, the library would issue a code
 * without asking while its own session (which outlives an Orbit sign-out by minutes) still names an
 * account whose grant already covers the request. Answered once, the same request goes on.
 */
export function orbitInteractionPolicy() {
  const { Check, base } = interactionPolicy
  const policy = base()
  policy.get('consent')!.checks.add(new Check('orbit_asks_every_time', 'Orbit asks every time an assistant connects', 'consent_required',
    (ctx: { oidc: { result?: { consent?: unknown } } }) => (ctx.oidc.result?.consent ? Check.NO_NEED_TO_PROMPT : Check.REQUEST_PROMPT)))
  return policy
}

export function createAssistantProvider(settings: AssistantSettings, db: Sql) {
  const resource = settings.mcpUrl
  const provider = new Provider(settings.issuer, {
    adapter: createStore(db, settings.issuer, { codeRedeemed: (code, tx) => codeRedeemed(settings, tx, code) }),
    clients: [],
    jwks: settings.jwks,
    cookies: { keys: settings.cookieKeys },
    routes: OAUTH_ROUTES,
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
      registration: { enabled: false },
      revocation: { enabled: true },
      clientIdMetadataDocument: {
        enabled: true,
        ack: 'draft-03',
        // Only documents at an allowed assistant's https address are fetched (the library itself refuses
        // non-https and special-use IP addresses at connection time, without following redirects).
        async allowFetch(_ctx: unknown, clientId: string) {
          return assistantIdentity(settings, clientId) !== undefined
        },
      },
      resourceIndicators: {
        enabled: true,
        defaultResource: async () => resource,
        useGrantedResource: async () => true,
        getResourceServerInfo: async (_ctx: unknown, requested: string) => {
          if (requested.replace(/\/+$/, '') !== resource) throw new errors.InvalidTarget()
          return { scope: ASSISTANT_SCOPE, audience: resource, accessTokenTTL: LIFETIMES.accessToken, accessTokenFormat: 'opaque' }
        },
      },
    },
    // A connection outlives the browser session that consented to it; consent itself is absolute.
    expiresWithSession: async () => false,
    issueRefreshToken: async (ctx: { oidc?: { entities?: { Grant?: { iat?: number } } } }, client: { grantTypeAllowed: (t: string) => boolean }) =>
      client.grantTypeAllowed('refresh_token') && consentLeft(ctx?.oidc?.entities?.Grant?.iat, LIFETIMES.refreshToken) > 0,
    ttl: {
      AccessToken: LIFETIMES.accessToken,
      AuthorizationCode: LIFETIMES.authorizationCode,
      Interaction: LIFETIMES.interaction,
      Session: LIFETIMES.session,
      Grant: (_ctx: unknown, grant: { iat?: number }) => Math.max(1, consentLeft(grant?.iat, LIFETIMES.consent)),
      RefreshToken: (ctx: { oidc?: { entities?: { Grant?: { iat?: number } } } }) => Math.max(1, consentLeft(ctx?.oidc?.entities?.Grant?.iat, LIFETIMES.refreshToken)),
    },
    interactions: { policy: orbitInteractionPolicy(), url: (_ctx: unknown, interaction: { uid: string }) => `/connect/${interaction.uid}` },
    async findAccount(_ctx: unknown, sub: string) {
      const [user] = await db<{ id: string }[]>`SELECT id FROM orbit.users WHERE id::text = ${sub}`
      return user ? { accountId: user.id, claims: async () => ({ sub: user.id }) } : undefined
    },
    renderError: async (ctx: { type: string; body: string }, _out: unknown, error: { status?: number }) => {
      ctx.type = 'html'
      const message = (error?.status ?? 500) >= 500 ? 'Something went wrong on Orbit’s side.' : 'This connection request couldn’t be completed.'
      ctx.body = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orbit</title>
<body style="font:16px/1.5 system-ui,sans-serif;color:#0f172a;margin:0;padding:48px 24px;background:#f8fafc"><main style="max-width:28rem;margin:auto"><h1 style="font-size:1.25rem">${escapeHtml(message)}</h1><p>Go back to your assistant and try connecting again.</p></main></body></html>`
    },
  })
  // Behind Netlify's edge. Host and X-Forwarded-* are overwritten from the configured issuer before
  // any request reaches the library (plugins/assistant-connections.ts), so this never trusts a client.
  provider.proxy = true
  const describe = (e: { name?: string; message?: string; error_detail?: string }) =>
    `${e?.name ?? 'Error'}: ${e?.message ?? ''}${e?.error_detail ? ` (${e.error_detail})` : ''}`
  // The error's class, message and the library's detail only: never request data, codes or tokens.
  provider.on('server_error', (_ctx: unknown, e: object) => console.error(`[assistant] server_error ${describe(e)}`))
  provider.on('grant.error', (_ctx: unknown, e: object) => console.warn(`[assistant] grant.error ${describe(e)}`))
  return provider
}
