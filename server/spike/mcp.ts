// EXPERIMENTAL (A1.2b spike, never merged): the remote MCP endpoint, through the official TypeScript
// SDK v2 (@modelcontextprotocol/server): stateless, one endpoint, plain JSON responses, serving the
// 2026-07-28 revision and 2025-era clients (legacy: 'stateless'). No Orbit domain capabilities: an
// empty tool catalogue, or with ORBIT_SPIKE_PROBE_TOOL=on one constant diagnostic probe.
import { McpServer, OAuthError, OAuthErrorCode, createMcpHandler, requireBearerAuth } from '@modelcontextprotocol/server'
import type { SpikeState } from './isolation'
import { SPIKE_SCOPE } from './provider'

type On = Extract<SpikeState, { ok: true }>
type AccessToken = { aud?: string | string[]; scope?: string; exp?: number; clientId?: string; accountId?: string; grantId?: string }

export function protectedResourceMetadata(settings: On['settings']) {
  return {
    resource: settings.mcpUrl,
    authorization_servers: [settings.issuer],
    scopes_supported: [SPIKE_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Orbit (experimental compatibility spike)',
  }
}

export const resourceMetadataUrl = (settings: On['settings']) => `${settings.issuer}/.well-known/oauth-protected-resource/mcp`

export function createSpikeMcp({ db, settings }: On, provider: { AccessToken: { find: (t: string) => Promise<AccessToken | undefined> }; Grant: { find: (id: string) => Promise<unknown> } }) {
  const invalid = (message: string) => new OAuthError(OAuthErrorCode.InvalidToken, message)

  const gate = requireBearerAuth({
    expectedResource: new URL(settings.mcpUrl),
    requiredScopes: [SPIKE_SCOPE],
    resourceMetadataUrl: resourceMetadataUrl(settings),
    verifier: {
      async verifyAccessToken(token: string) {
        const at = await provider.AccessToken.find(token) // undefined when unknown, expired or revoked
        if (!at || !at.grantId || !at.accountId || !at.exp) throw invalid('The access token is not valid.')
        if (!(await provider.Grant.find(at.grantId))) throw invalid('The authorization was revoked.')
        const [user] = await db`SELECT 1 FROM orbit.users WHERE id::text = ${at.accountId}`
        if (!user) throw invalid('The account no longer exists.')
        const aud = Array.isArray(at.aud) ? at.aud : at.aud ? [at.aud] : []
        return {
          token,
          clientId: at.clientId ?? '',
          scopes: (at.scope ?? '').split(' ').filter(Boolean),
          expiresAt: at.exp,
          resource: aud.length === 1 ? new URL(aud[0]!) : undefined,
          extra: { accountId: at.accountId },
        }
      },
    },
  })

  const handler = createMcpHandler(() => {
    const server = new McpServer({ name: 'orbit-assistant-spike', version: '0.0.0-experimental' }, { capabilities: { tools: {} } })
    if (settings.probeTool) {
      server.registerTool('spike_diagnostic', {
        title: 'Experimental connection probe',
        description: 'Experimental compatibility probe for an unfinished Orbit connection. Returns a constant. It is not an Orbit capability and reads no Orbit information.',
        annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false, idempotentHint: true },
      }, async () => ({ content: [{ type: 'text', text: 'Orbit experimental connection: reachable and authorized.' }] }))
    }
    return server
  }, { legacy: 'stateless', responseMode: 'json', onerror: (e) => console.warn(`[assistant-spike] mcp: ${e.name}`) })

  return async function serve(request: Request): Promise<Response> {
    // A browser-originated request must come from Orbit itself; servers (Claude) send no Origin.
    const origin = request.headers.get('origin')
    if (origin && origin !== settings.issuer) return new Response('Forbidden origin', { status: 403 })
    const auth = await gate(request)
    if (auth instanceof Response) return auth
    return handler.fetch(request, { authInfo: auth })
  }
}
