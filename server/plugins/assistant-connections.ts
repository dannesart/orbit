// Assistant connections (#49, #50): the one entry to every assistant route, installed at the front of
// the request stack (ahead of Nitro's static files, which run before any server middleware).
//
// Off (the default): every assistant path answers 404; everything else is Orbit, untouched.
// On: the assistant paths below are answered; any other path in their namespace is 404; every other
// path in Orbit passes through untouched (this guard only ever looks at its own namespace).
//   /.well-known/oauth-protected-resource[/mcp]   RFC 9728 metadata
//   /.well-known/oauth-authorization-server        RFC 8414 (the library's discovery document)
//   /.well-known/openid-configuration
//   /oauth/{authorize[/<uid>],token,revoke,jwks}   oidc-provider
//   /mcp                                            the MCP endpoint
//   /connect/<uid>                                  Orbit's consent page (a Nuxt page; passes through)
//   /connect/<uid>/{details,approve,deny}           its server side
//   /api/assistant-connections[/<id>/disconnect | /<id>/workspaces/<workspace>[/suggestions]]
//                                                   Personal settings (Nitro routes; pass through)
//
// The public origin is the configured issuer, never the request's word for it: Host and
// X-Forwarded-* are overwritten from it before any library reads them (oidc-provider builds the URLs it
// publishes from them).
import type { H3Event } from 'h3'
import { MAX_BODY_BYTES, MCP_BODY_BYTES, readCappedBody } from '../assistant/body'
import { answerConsent, consentDetails } from '../assistant/consent'
import { protectedResourceMetadata } from '../assistant/mcp'
import { isAssistantPath } from '../assistant/paths'
import { assistantRuntime } from '../assistant/runtime'
import { useDb } from '../utils/db'

// end-session/confirm: where the library ends its own session for one account before another, signed in
// to Orbit in the same browser, connects (a page that posts itself there, with a secret, then resumes).
const PROVIDER = /^\/(oauth\/(authorize(\/[\w-]+)?|token|revoke|jwks|end-session\/confirm)|\.well-known\/(openid-configuration|oauth-authorization-server))$/
const CONSENT_PAGE = /^\/connect\/([\w-]+)$/
const CONSENT_API = /^\/connect\/([\w-]+)\/(details|approve|deny)$/
const SETTINGS_API = /^\/api\/assistant-connections(\/[\w-]+\/(disconnect|workspaces\/[\w-]+(\/suggestions)?))?$/

function notFound(event: H3Event) {
  setResponseStatus(event, 404)
  setResponseHeaders(event, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
  return 'Not found'
}

const guard = defineEventHandler(async (event) => {
  const path = event.path.split('?')[0]!
  if (!isAssistantPath(path)) return // ordinary Orbit: untouched
  const runtime = assistantRuntime()
  if (!runtime) return notFound(event)
  const { settings } = runtime

  if (SETTINGS_API.test(path)) return // Nitro's routes (they check the session and the feature again)
  if (CONSENT_PAGE.test(path) && ['GET', 'HEAD'].includes(event.method)) return // the Nuxt page

  const consent = path.match(CONSENT_API)
  const handled = PROVIDER.test(path) || path === '/mcp' || !!consent
    || path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp'
  if (!handled) return notFound(event)

  const issuer = new URL(settings.issuer)
  const headers = event.node.req.headers
  headers.host = issuer.host
  headers['x-forwarded-host'] = issuer.host
  headers['x-forwarded-proto'] = issuer.protocol.slice(0, -1)
  delete headers.forwarded
  delete headers['x-forwarded-port']

  if (!['GET', 'HEAD', 'OPTIONS'].includes(event.method) && await readCappedBody(event, path === '/mcp' ? MCP_BODY_BYTES : MAX_BODY_BYTES) === 'too-large') {
    setResponseStatus(event, 413)
    setResponseHeaders(event, { 'cache-control': 'no-store', connection: 'close' })
    return { error: 'invalid_request', error_description: 'The request body is too large.' }
  }

  if (path.startsWith('/.well-known/oauth-protected-resource')) {
    setResponseHeader(event, 'cache-control', 'no-store')
    return protectedResourceMetadata(settings)
  }
  if (path === '/mcp') return sendWebResponse(event, await runtime.mcp(toWebRequest(event)))
  if (consent) {
    const [, uid, action] = consent
    setResponseHeader(event, 'cache-control', 'no-store')
    if (action === 'details') return event.method === 'GET' ? consentDetails(event, uid!, settings, runtime.provider) : notFound(event)
    if (event.method !== 'POST') return notFound(event)
    return answerConsent(event, uid!, action === 'approve', settings, useDb(), runtime.provider)
  }
  // RFC 8414's well-known name answers with the library's own discovery document.
  if (path === '/.well-known/oauth-authorization-server') event.node.req.url = '/.well-known/openid-configuration'
  await runtime.callback(event.node.req, event.node.res)
})

export default defineNitroPlugin((nitroApp) => {
  nitroApp.h3App.stack.unshift({ route: '', handler: guard })
})
