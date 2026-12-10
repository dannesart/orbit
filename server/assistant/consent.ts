// Assistant connections: Orbit's consent, behind its own sign-in. The page (/connect/<uid>, a Nuxt
// page) reads the request through GET /connect/<uid>/details and answers it with POST .../approve or
// .../deny. These live under the interaction's own path, where its cookie is sent.
//
// Protection, beyond Orbit's session cookie (SameSite=Lax):
// - CSRF: an answer must come from Orbit's own origin (Origin header) and carry a consent token,
//   an HMAC of this deployment, this interaction and this account, keyed with the cookie key.
// - Interaction substitution: the interaction is the library's, bound to the browser that started it
//   by its signed cookie; an interaction from another browser isn't found. The token binds the
//   answer to the account that saw the page: a different session can't answer it.
// - Replay: an interaction is answered once only (claimInteraction), approve or decline.
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { H3Event } from 'h3'
import type { Sql } from 'postgres'
import { currentAccount } from '../utils/session'
import { ASSISTANT_SCOPE, type AssistantSettings, assistantIdentity, pilotAllows } from './config'
import { claimInteraction } from './store'

/** The OpenID scopes the library knows (provider.ts: `scopes`, and `openid` always). */
const OIDC_SCOPES = ['openid', 'offline_access']

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyProvider = any

export type ConsentDetails =
  | { state: 'ready'; assistant: { name: string; website: string }; returnsTo: string; token: string }
  | { state: 'unavailable' }
  | { state: 'expired' }

export function consentToken(settings: AssistantSettings, uid: string, accountId: string) {
  return createHmac('sha256', settings.cookieKeys[0]!).update(`orbit-assistant-consent|${settings.issuer}|${uid}|${accountId}`).digest('base64url')
}

function tokenMatches(settings: AssistantSettings, uid: string, accountId: string, submitted: unknown) {
  if (typeof submitted !== 'string') return false
  const expected = Buffer.from(consentToken(settings, uid, accountId))
  const given = Buffer.from(submitted)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

const hostOf = (url: unknown) => { try { return new URL(String(url)).host } catch { return '' } }

async function interaction(event: H3Event, provider: AnyProvider) {
  try {
    const details = await provider.interactionDetails(event.node.req, event.node.res)
    return ['login', 'consent'].includes(details?.prompt?.name) ? details : null
  } catch {
    return null
  }
}

function refuse(event: H3Event, status: number, message: string) {
  setResponseStatus(event, status)
  return { statusMessage: message }
}

/** What the consent page shows. */
export async function consentDetails(event: H3Event, uid: string, settings: AssistantSettings, provider: AnyProvider) {
  const account = await currentAccount(event)
  if (!account) return refuse(event, 401, 'Please sign in.')
  const details = await interaction(event, provider)
  if (!details || details.uid !== uid) return { state: 'expired' } satisfies ConsentDetails
  if (!pilotAllows(settings, account.id)) return { state: 'unavailable' } satisfies ConsentDetails
  const identity = assistantIdentity(settings, details.params.client_id)
  if (!identity) return { state: 'unavailable' } satisfies ConsentDetails
  return {
    state: 'ready',
    assistant: { name: identity.name, website: identity.host },
    returnsTo: hostOf(details.params.redirect_uri),
    token: consentToken(settings, uid, account.id),
  } satisfies ConsentDetails
}

/** The person's answer: approve (a new connection) or deny. Returns where the browser goes next. */
export async function answerConsent(event: H3Event, uid: string, approve: boolean, settings: AssistantSettings, db: Sql, provider: AnyProvider) {
  const account = await currentAccount(event)
  if (!account) return refuse(event, 401, 'Please sign in.')
  if (getRequestHeader(event, 'origin') !== settings.issuer) return refuse(event, 403, 'This request didn’t come from Orbit.')
  const body = await readBody<{ token?: unknown }>(event).catch(() => null)
  if (!tokenMatches(settings, uid, account.id, body?.token)) return refuse(event, 403, 'This request didn’t come from Orbit.')
  const details = await interaction(event, provider)
  if (!details || details.uid !== uid) return refuse(event, 410, 'This request has expired.')
  const identity = assistantIdentity(settings, details.params.client_id)
  if (approve && (!identity || !pilotAllows(settings, account.id))) return refuse(event, 403, 'Assistants can’t be connected to this account yet.')
  if (!(await claimInteraction(db, settings.issuer, uid))) return refuse(event, 409, 'This request has already been answered.')

  let result: Record<string, unknown>
  if (approve) {
    // Consent covers the whole request, or the library asks again (a second consent page after the
    // first approval). What Orbit can grant: its one scope on /mcp, and of OpenID's, only what the
    // assistant asked for among the two the library knows (`offline_access`; `openid`, whose ID token
    // carries `sub` alone). No connection yet: it's recorded when the assistant redeems its code.
    const grant = new provider.Grant({ accountId: account.id, clientId: details.params.client_id })
    grant.addResourceScope(settings.mcpUrl, ASSISTANT_SCOPE)
    const requested = String(details.params.scope ?? '').split(' ')
    const oidc = OIDC_SCOPES.filter((s) => requested.includes(s))
    if (oidc.length) grant.addOIDCScope(oidc.join(' '))
    if (oidc.includes('openid')) grant.addOIDCClaims(['sub'])
    const grantId = await grant.save()
    result = { login: { accountId: account.id }, consent: { grantId } }
  } else {
    result = { error: 'access_denied', error_description: 'The person declined.' }
  }
  const redirectTo: string = await provider.interactionResult(event.node.req, event.node.res, result, { mergeWithLastSubmission: false })
  setResponseHeader(event, 'cache-control', 'no-store')
  return { redirectTo }
}
