// Assistant connections: the MCP endpoint (official TypeScript SDK v2), stateless, plain JSON for the
// 2026-07-28 revision and the 2025-era protocol for clients that still speak it.
//
// Every request needs a valid access token for this deployment's resource AND a live Orbit connection
// (connections.activeConnection): an ended or expired connection is refused at once, whatever the
// token's own lifetime. A connection is identity only: the tools (tools.ts: list_workspaces;
// definition-tools.ts: Definition discovery; feature-tools.ts: Feature discovery; knowledge-tools.ts:
// Knowledge; workflow-tools.ts: Workflows, their runs and Test results; all read-only; and
// suggestion-tools.ts and knowledge-suggestion-tools.ts: suggesting Test cases and Knowledge revisions for the
// person to review) check the assistant's workspace
// authority again on every call.
import { McpServer, OAuthError, OAuthErrorCode, createMcpHandler, requireBearerAuth } from '@modelcontextprotocol/server'
import type { Db } from '../utils/db'
import { ASSISTANT_SCOPE, type AssistantSettings } from './config'
import { activeConnection } from './connections'
import { DEFINITION_INSTRUCTIONS, registerDefinitionTools } from './definition-tools'
import { FEATURE_INSTRUCTIONS, registerFeatureTools } from './feature-tools'
import { KNOWLEDGE_SUGGESTION_INSTRUCTIONS, registerKnowledgeSuggestionTools } from './knowledge-suggestion-tools'
import { KNOWLEDGE_INSTRUCTIONS, registerKnowledgeTools } from './knowledge-tools'
import { SUGGESTION_INSTRUCTIONS, registerSuggestionTools } from './suggestion-tools'
import { type AssistantPrincipal, WORKSPACE_INSTRUCTIONS, registerWorkspaceTools } from './tools'
import { WORKFLOW_INSTRUCTIONS, registerWorkflowTools } from './workflow-tools'

/** What every assistant connected to Orbit is told, once, up front. */
export const ASSISTANT_INSTRUCTIONS = [WORKSPACE_INSTRUCTIONS, DEFINITION_INSTRUCTIONS, FEATURE_INSTRUCTIONS, KNOWLEDGE_INSTRUCTIONS, WORKFLOW_INSTRUCTIONS, SUGGESTION_INSTRUCTIONS, KNOWLEDGE_SUGGESTION_INSTRUCTIONS].join('\n\n')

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

export function createAssistantMcp(settings: AssistantSettings, db: Db, provider: Lookup) {
  const invalid = (message: string) => new OAuthError(OAuthErrorCode.InvalidToken, message)

  const gate = requireBearerAuth({
    expectedResource: new URL(settings.mcpUrl),
    requiredScopes: [ASSISTANT_SCOPE],
    resourceMetadataUrl: resourceMetadataUrl(settings),
    verifier: {
      async verifyAccessToken(token: string) {
        const at = await provider.AccessToken.find(token) // unknown, expired, revoked or another deployment's: undefined
        if (!at?.grantId || !at.accountId || !at.exp) throw invalid('The access token is not valid.')
        const connection = await activeConnection(db, settings.issuer, at.grantId, at.accountId)
        if (!connection) throw invalid('The connection has ended.')
        const aud = Array.isArray(at.aud) ? at.aud : at.aud ? [at.aud] : []
        return {
          token,
          clientId: at.clientId ?? '',
          scopes: (at.scope ?? '').split(' ').filter(Boolean),
          expiresAt: at.exp,
          resource: aud.length === 1 ? new URL(aud[0]!) : undefined,
          // Who is asking, for the tools: never trusted for authority (each call checks it again).
          extra: { grantId: at.grantId, userId: at.accountId, connectionId: connection.id },
        }
      },
    },
  })

  // A fresh server per request, for the assistant verified by the gate.
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const server = new McpServer({ name: 'orbit', version: '1.0.0' }, { capabilities: { tools: {} }, instructions: ASSISTANT_INSTRUCTIONS })
      const extra = authInfo?.extra as { grantId?: string; userId?: string; connectionId?: string } | undefined
      if (extra?.grantId && extra.userId && extra.connectionId) {
        const who: AssistantPrincipal = { issuer: settings.issuer, grantId: extra.grantId, userId: extra.userId, connectionId: extra.connectionId }
        registerWorkspaceTools(server, db, who)
        registerDefinitionTools(server, db, who)
        registerFeatureTools(server, db, who)
        registerKnowledgeTools(server, db, who)
        registerWorkflowTools(server, db, who)
        registerSuggestionTools(server, db, who)
        registerKnowledgeSuggestionTools(server, db, who)
      }
      return server
    },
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
