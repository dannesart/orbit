// Assistant connections: the paths that belong to the feature (all 404 while it's off). Everything
// else in Orbit is outside the guard's reach.
export const isAssistantPath = (p: string) =>
  p === '/mcp' || p.startsWith('/mcp/') || p.startsWith('/oauth/') || p.startsWith('/connect/')
  || p.startsWith('/.well-known/oauth-') || p === '/.well-known/openid-configuration'
  || p === '/api/assistant-connections' || p.startsWith('/api/assistant-connections/')
