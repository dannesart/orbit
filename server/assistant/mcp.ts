// Assistant connections: the MCP endpoint (official TypeScript SDK v2), stateless, plain JSON for the
// 2026-07-28 revision and the 2025-era protocol for clients that still speak it.
//
// Every request needs a valid access token for this deployment's resource AND a live Orbit connection
// (connections.activeConnection): an ended or expired connection is refused at once, whatever the
// token's own lifetime. No tools in this slice: an empty catalogue, and no Orbit information.
import { McpServer, OAuthError, OAuthErrorCode, createMcpHandler, requireBearerAuth } from '@modelcontextprotocol/server'
import type { Queryable } from '../utils/db'
import { ASSISTANT_SCOPE, type AssistantSettings, pilotAllows } from './config'
import { activeConnection } from './connections'

type AccessToken = { aud?: string | string[]; scope?: string; exp?: number; clientId?: string; accountId?: string; grantId?: string }
type Lookup = { AccessToken: { find: (t: string) => Promise<AccessToken | undefined> } }

export const resourceMetadataUrl = (settings: AssistantSettings) => `${settings.issuer}/.well-known/oauth-protected-resource/mcp`

/** RFC 9728 protected resource metadata. */
export const protectedResourceMetadata = (settings: AssistantSettings) => ({
  resource: settings.mcpUrl,
  authorization_servers: [settings.issuer],
  scopes_supported: [ASSISTANT_SCOPE],
  bearer_methods_supported: ['header'],
  resource_name: 'Orbit',
})

export function createAssistantMcp(settings: AssistantSettings, db: Queryable, provider: Lookup) {
  const invalid = (message: string) => new OAuthError(OAuthErrorCode.InvalidToken, message)

  const gate = requireBearerAuth({
    expectedResource: new URL(settings.mcpUrl),
    requiredScopes: [ASSISTANT_SCOPE],
    resourceMetadataUrl: resourceMetadataUrl(settings),
    verifier: {
      async verifyAccessToken(token: string) {
        const at = await provider.AccessToken.find(token) // unknown, expired, revoked or another deployment's: undefined
        if (!at?.grantId || !at.accountId || !at.exp) throw invalid('The access token is not valid.')
        if (!pilotAllows(settings, at.accountId)) throw invalid('Assistant connections aren’t available for this account.')
        if (!(await activeConnection(db, settings.issuer, at.grantId, at.accountId))) throw invalid('The connection has ended.')
        const aud = Array.isArray(at.aud) ? at.aud : at.aud ? [at.aud] : []
        return {
          token,
          clientId: at.clientId ?? '',
          scopes: (at.scope ?? '').split(' ').filter(Boolean),
          expiresAt: at.exp,
          resource: aud.length === 1 ? new URL(aud[0]!) : undefined,
        }
      },
    },
  })

  const handler = createMcpHandler(
    () => new McpServer({ name: 'orbit', version: '1.0.0' }, { capabilities: { tools: {} } }),
    { legacy: 'stateless', responseMode: 'json', onerror: (e) => console.warn(`[assistant] mcp: ${e.name}`) },
  )

  return async function serve(request: Request): Promise<Response> {
    // A browser-originated request must come from Orbit itself; assistants' servers send no Origin.
    const origin = request.headers.get('origin')
    if (origin && origin !== settings.issuer) return new Response('Forbidden origin', { status: 403 })
    const auth = await gate(request)
    if (auth instanceof Response) return auth
    return handler.fetch(request, { authInfo: auth })
  }
}
