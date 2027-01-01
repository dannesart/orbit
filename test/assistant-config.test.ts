// Assistant connections: settings, identity, lifetimes, the guard's reach, and how connections are
// described to people. Pure functions: no server, no database.
import { describe, expect, it } from 'vitest'
import { ASSISTANT_CATALOGUE, type AssistantConnection, type GuidePart, catalogueRows, connectGuide, connectionAccess, connectionDate, connectionHistory, connectionStatus, endedConnections, sortConnections, unavailableWords, updateAccessWords, workspaceAccessRows, workspaceConsentWords } from '../app/utils/assistantConnections'
import { ALL_CAPABILITIES, permissionGroups } from '../app/utils/assistantPermissions'
import { ASSISTANT_CAPABILITIES } from '../server/utils/assistant-authority'
import { LIFETIMES, assistantIdentity, parseIssuer, readAssistantSettings } from '../server/assistant/config'
import { type EndedReason, toView } from '../server/assistant/connections'
import { isAssistantPath } from '../server/assistant/paths'
import { consentLeft } from '../server/assistant/provider'

const KEY = 'k'.repeat(32)
const JWKS = JSON.stringify({ keys: [{ kty: 'RSA', d: 'private', n: 'x', e: 'AQAB' }] })
const ON = { assistantConnections: 'on', assistantIssuer: 'https://orbi-t.netlify.app', assistantJwks: JWKS, assistantCookieKeys: KEY, assistantClientHosts: 'claude.ai' }

describe('assistant settings', () => {
  it('is off unless explicitly on', () => {
    for (const value of [undefined, '', 'true', 'ON', 'yes']) expect(readAssistantSettings({ ...ON, assistantConnections: value })).toEqual({ ok: false, reason: 'not enabled' })
    expect(readAssistantSettings(ON)).toMatchObject({ ok: true, settings: { issuer: 'https://orbi-t.netlify.app', mcpUrl: 'https://orbi-t.netlify.app/mcp' } })
    // Nuxt hands a JSON environment value over already parsed
    expect(readAssistantSettings({ ...ON, assistantJwks: JSON.parse(JWKS) })).toMatchObject({ ok: true })
  })

  it('accepts only an explicit https origin as issuer (http only on loopback)', () => {
    for (const ok of ['https://orbi-t.netlify.app', 'https://deploy-preview-70--orbi-t.netlify.app', 'http://127.0.0.1:3000', 'http://localhost:4000']) expect(parseIssuer(ok)).toBe(ok)
    for (const bad of ['', 'http://orbi-t.netlify.app', 'https://orbi-t.netlify.app/', 'https://orbi-t.netlify.app/mcp', 'https://a@orbi-t.netlify.app', 'https://orbi-t.netlify.app?x=1', 'ftp://x.example', 'orbi-t.netlify.app', undefined, 42]) expect(parseIssuer(bad), String(bad)).toBeUndefined()
  })

  it('fails closed, naming the reason, when something it needs is missing or malformed', () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ assistantIssuer: '' }, /issuer/],
      [{ assistantIssuer: 'http://orbi-t.netlify.app' }, /issuer/],
      [{ assistantJwks: '' }, /signing keys/],
      [{ assistantJwks: JSON.stringify({ keys: [{ kty: 'RSA', n: 'x', e: 'AQAB' }] }) }, /signing keys/], // public key only
      [{ assistantCookieKeys: 'short' }, /cookie keys/],
      [{ assistantClientHosts: 'claude.ai,not a host' }, /hosts/],
    ]
    for (const [change, reason] of cases) {
      const read = readAssistantSettings({ ...ON, ...change })
      expect(read.ok, JSON.stringify(change)).toBe(false)
      expect(!read.ok && read.reason).toMatch(reason)
    }
  })

  it('accepts the assistants it is configured with, by web address: Claude alone by default, ChatGPT only when listed', () => {
    const configured = (hosts: string | undefined) => { const read = readAssistantSettings({ ...ON, assistantClientHosts: hosts }); return read.ok ? read.settings.clientHosts : read.reason }
    expect(configured(undefined)).toEqual(['claude.ai'])
    expect(configured('claude.ai')).toEqual(['claude.ai'])
    expect(configured('claude.ai, ChatGPT.com')).toEqual(['claude.ai', 'chatgpt.com'])
  })

  it('has no per-account restriction: every signed-in account may connect its own assistants', () => {
    const read = readAssistantSettings({ ...ON, assistantPilotAccounts: '0f8fad5b-d9cb-469f-a165-70867728950e' }) // an old setting is ignored
    expect(read.ok && Object.keys(read.settings).sort()).toEqual(['clientHosts', 'cookieKeys', 'issuer', 'jwks', 'mcpUrl'])
  })
})

describe('assistant identity', () => {
  const settings = { clientHosts: ['claude.ai'] }
  it('is Orbit\'s name for an allowed https host, never the name a client gives itself', () => {
    expect(assistantIdentity(settings, 'https://claude.ai/oauth/mcp-oauth-client-metadata')).toEqual({ name: 'Claude', host: 'claude.ai' })
    expect(assistantIdentity({ clientHosts: ['assistant.example'] }, 'https://assistant.example/client.json')).toEqual({ name: 'assistant.example', host: 'assistant.example' })
  })
  it('is ChatGPT for chatgpt.com, but only where the deployment accepts it: knowing its name lets nobody in', () => {
    const both = { clientHosts: ['claude.ai', 'chatgpt.com'] }
    expect(assistantIdentity(both, 'https://chatgpt.com/oauth/client.json')).toEqual({ name: 'ChatGPT', host: 'chatgpt.com' })
    expect(assistantIdentity(both, 'https://chatgpt.com/oauth/a1b2c3/client.json')).toEqual({ name: 'ChatGPT', host: 'chatgpt.com' }) // ChatGPT's callback-specific document
    expect(assistantIdentity(both, 'https://claude.ai/oauth/mcp-oauth-client-metadata')).toEqual({ name: 'Claude', host: 'claude.ai' })
    expect(assistantIdentity(settings, 'https://chatgpt.com/oauth/client.json')).toBeUndefined() // Claude alone: ChatGPT isn't accepted
    for (const id of ['http://chatgpt.com/oauth/client.json', 'https://chatgpt.com:8443/oauth/client.json', 'https://chat.openai.com/oauth/client.json', 'https://chatgpt.com.evil.example/oauth/client.json', 'https://evil.example/chatgpt.com']) expect(assistantIdentity(both, id), id).toBeUndefined()
  })
  it('refuses anything else', () => {
    for (const id of ['http://claude.ai/x', 'https://claude.ai:8443/x', 'https://user@claude.ai/x', 'https://claude.ai.evil.example/x', 'https://evil.example/claude.ai', 'Claude', '', null, 'client-123']) expect(assistantIdentity(settings, id), String(id)).toBeUndefined()
  })
})

describe('absolute consent', () => {
  const at = 1_000_000_000
  it('never extends past 90 days from consent, however often tokens are refreshed', () => {
    expect(consentLeft(at, LIFETIMES.refreshToken, at)).toBe(LIFETIMES.refreshToken) // fresh: capped at 30 days
    expect(consentLeft(at, LIFETIMES.refreshToken, at + 80 * 86_400)).toBe(10 * 86_400) // 80 days in: 10 days left
    expect(consentLeft(at, LIFETIMES.refreshToken, at + 90 * 86_400)).toBe(0)
    expect(consentLeft(at, LIFETIMES.refreshToken, at + 400 * 86_400)).toBe(0)
    expect(consentLeft(at, LIFETIMES.consent, at + 1)).toBe(LIFETIMES.consent - 1)
  })
})

describe('the assistant guard\'s reach', () => {
  it('covers only the assistant\'s own paths', () => {
    for (const p of ['/mcp', '/oauth/authorize', '/oauth/token', '/connect/abc', '/connect/abc/approve', '/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource/mcp', '/.well-known/openid-configuration', '/api/assistant-connections', '/api/assistant-connections/x/disconnect', '/api/assistant-connections/x/workspaces/y/suggestions']) expect(isAssistantPath(p), p).toBe(true)
    for (const p of ['/', '/settings', '/sign-in', '/welcome', '/new', '/w/abc', '/w/abc/people', '/api/me', '/api/auth/code', '/api/workspaces', '/api/invitations', '/invitations/abc', '/favicon.svg', '/_nuxt/x.js', '/fonts/inter/InterVariable.woff2', '/connections', '/connect', '/mcpx', '/oauthx', '/.well-known/security.txt', '/api/assistant-connectionsx']) expect(isAssistantPath(p), p).toBe(false)
  })
})

describe('a connection\'s status', () => {
  const row = (ended: string | null, reason: EndedReason | null) => ({ id: '1', client_host: 'claude.ai', created_at: new Date('2026-09-01T00:00:00Z'), consent_expires_at: new Date('2026-11-30T00:00:00Z'), ended_at: ended ? new Date(ended) : null, ended_reason: reason })
  const now = new Date('2026-12-10T00:00:00Z')
  it('is expired when consent ran out first, even if it was replaced or disconnected afterwards', () => {
    expect(toView(row(null, null), now)).toMatchObject({ status: 'expired', endedAt: '2026-11-30T00:00:00.000Z', endedBy: null })
    expect(toView(row('2026-12-05T00:00:00Z', 'replaced'), now)).toMatchObject({ status: 'expired', endedAt: '2026-11-30T00:00:00.000Z', endedBy: null })
    expect(toView(row('2026-11-20T00:00:00Z', 'disconnected'), now)).toMatchObject({ status: 'disconnected', endedAt: '2026-11-20T00:00:00.000Z', endedBy: 'you' })
    expect(toView(row(null, null), new Date('2026-11-01T00:00:00Z'))).toMatchObject({ status: 'connected', endedAt: null })
  })
})

describe('how a connection is described', () => {
  const base = { id: '1', name: 'Claude', website: 'claude.ai', connectedAt: '2026-12-10T10:00:00Z', endedAt: null, endedBy: null }
  it('in plain words, with no protocol terms', () => {
    const connected = { ...base, status: 'connected' as const }
    const byYou = { ...base, status: 'disconnected' as const, endedAt: '2026-12-12T10:00:00Z', endedBy: 'you' as const }
    const byAssistant = { ...byYou, endedBy: 'assistant' as const }
    const byOrbit = { ...byYou, endedBy: 'orbit' as const }
    const expired = { ...base, status: 'expired' as const, endedAt: '2027-03-10T10:00:00Z' }
    expect([connected, byYou, expired].map(connectionStatus)).toEqual(['Connected', 'Disconnected', 'Expired'])
    expect(connectionHistory(connected)).toBe('Connected 10 Dec 2026')
    expect(connectionHistory(byYou)).toBe('Connected 10 Dec 2026 · Disconnected 12 Dec 2026')
    expect(connectionHistory(byAssistant)).toBe('Connected 10 Dec 2026 · Disconnected by Claude 12 Dec 2026')
    expect(connectionHistory(byOrbit)).toMatch(/Disconnected by Orbit 12 Dec 2026 to keep your account safe/)
    expect(connectionHistory(expired)).toBe('Connected 10 Dec 2026 · Ended 10 Mar 2027, after 90 days')
    expect(connectionAccess(connected)).toMatch(/only take part in the workspaces you give it access to below, and only in what each of them allows assistants: reading, and private suggestions \(Test cases, and changes to Knowledge documents\) that only you see and only you can save\./)
    expect(connectionAccess(connected)).toMatch(/can’t change anything/)
    expect(connectionAccess(byYou)).toMatch(/no longer has any access/)
    for (const c of [connected, byYou, byAssistant, byOrbit, expired]) {
      expect(`${connectionStatus(c)} ${connectionHistory(c)} ${connectionAccess(c)}`).not.toMatch(/oauth|token|scope|grant|client|issuer|mcp/i)
    }
    expect(sortConnections([byYou, connected]).map((c) => c.status)).toEqual(['connected', 'disconnected'])
  })
})

describe('Workspace access, under a connected assistant', () => {
  const access = {
    workspaces: [
      { id: 'w1', name: 'Alpha', allows: [{ capability: 'read_definitions' as const, label: 'Read Definitions' }], allowsSuggestions: true, allowsKnowledgeSuggestions: true, writesKnowledge: true },
      { id: 'w2', name: 'Beta', allows: [], allowsSuggestions: false, allowsKnowledgeSuggestions: false, writesKnowledge: true },
    ],
    // c1's access to Beta was given earlier, for reading only; c2's access to Alpha includes everything offered now.
    participations: [{ connectionId: 'c1', workspaceId: 'w2', since: '2026-12-10T12:00:00Z', includesSuggestions: false, includesKnowledgeSuggestions: false, suggests: false }, { connectionId: 'c2', workspaceId: 'w1', since: '2026-12-10T12:00:00Z', includesSuggestions: true, includesKnowledgeSuggestions: true, suggests: true }],
  }

  it('lists every workspace, on only where this connection has access, with what each allows as words (suggestions too), never as controls', () => {
    expect(workspaceAccessRows(access, 'c1')).toEqual([
      { id: 'w1', name: 'Alpha', on: false, allows: [{ capability: 'read_definitions', label: 'Read Definitions' }, { capability: 'suggest_test_cases' }, { capability: 'suggest_knowledge_changes' }], missing: null, adds: [], allowsKnowledgeSuggestions: true },
      { id: 'w2', name: 'Beta', on: true, allows: [], missing: { testCases: true, knowledge: true }, adds: [{ capability: 'suggest_test_cases' }, { capability: 'suggest_knowledge_changes' }], allowsKnowledgeSuggestions: false }, // access where nothing is allowed yet is fine
    ])
    expect(workspaceAccessRows(access, 'c2').map((r) => [r.on, r.missing])).toEqual([[true, null], [false, null]]) // another connection's access is its own
    expect(workspaceAccessRows({ workspaces: [], participations: [] }, 'c1')).toEqual([])
  })

  it('offers Update access only for access given for less than now, saying first everything updating adds, and nothing that wouldn’t come of it', () => {
    const row = (over: { testCases: boolean; knowledge: boolean }, writesKnowledge = true, allowsKnowledgeSuggestions = true) => workspaceAccessRows({
      workspaces: [{ ...access.workspaces[0]!, writesKnowledge, allowsKnowledgeSuggestions }],
      participations: [{ connectionId: 'c1', workspaceId: 'w1', since: '2026-12-10T12:00:00Z', includesSuggestions: over.testCases, suggests: over.testCases, includesKnowledgeSuggestions: over.knowledge }],
    }, 'c1')[0]!
    expect(row({ testCases: true, knowledge: true }).missing).toBeNull()
    // Given with Test case suggestions, before Knowledge changes were part of it: the most common today.
    expect(updateAccessWords('Claude', row({ testCases: true, knowledge: false }))).toBe('Claude’s access here covers reading and Test case suggestions. Update it to also let Claude prepare these private suggestions, where Alpha allows them and within your own permissions. Only you see a suggestion, and only you can save it.')
    expect(updateAccessWords('ChatGPT', row({ testCases: true, knowledge: false }, true, false))).toContain('Update it to also let ChatGPT prepare these private suggestions, once Alpha allows them and within your own permissions.')
    expect(row({ testCases: true, knowledge: false }).adds).toEqual([{ capability: 'suggest_knowledge_changes' }])
    expect(row({ testCases: true, knowledge: false }, false).missing).toBeNull() // a member, who may not write Knowledge: nothing would come of it
    // Given for reading only: the update adds both, and says both.
    for (const writes of [true, false]) {
      expect(updateAccessWords('Claude', row({ testCases: false, knowledge: false }, writes))).toBe('Claude’s access here covers reading only. Update it to also let Claude prepare these private suggestions, where Alpha allows them and within your own permissions. Only you see a suggestion, and only you can save it.')
    }
    expect(updateAccessWords('Claude', row({ testCases: false, knowledge: true }))).toBe('Claude’s access here covers reading and suggesting changes to Knowledge documents. Update it to also let Claude prepare these private suggestions, where Alpha allows them and within your own permissions. Only you see a suggestion, and only you can save it.')
    // The kinds themselves are named beneath, each that updating adds.
    expect(row({ testCases: false, knowledge: true }).adds).toEqual([{ capability: 'suggest_test_cases' }])
    for (const writes of [true, false]) expect(row({ testCases: false, knowledge: false }, writes).adds).toEqual([{ capability: 'suggest_test_cases' }, { capability: 'suggest_knowledge_changes' }])
  })

  it('says what giving access to a workspace means: its reads now and later, the two kinds of private suggestion where it allows them, within the person’s own, nothing else', () => {
    expect(workspaceConsentWords('Claude')).toBe('Giving Claude access to a workspace lets it read what that workspace allows assistants to read, now and later, and prepare private suggestions where the workspace allows them: Test cases, and changes to Knowledge documents. Only you see a suggestion, and only you can save it. Always within your own permissions. It can’t change anything in the workspace.')
    expect(workspaceConsentWords('ChatGPT')).toMatch(/^Giving ChatGPT access/) // the assistant's own name
    expect(workspaceConsentWords('Claude')).not.toMatch(/read-only|future (kinds of )?suggestions|any suggestion/) // the kinds are named: nothing broader
  })
})

describe('What assistants may do, by place', () => {
  const shown = (items: { capability: string; label?: string }[]) => permissionGroups(items).map((g) => [g.name, g.permissions.map((p) => p.name)])
  it('groups every capability there is under the place it belongs to, in one order, and only places with something in them', () => {
    expect(ALL_CAPABILITIES.toSorted()).toEqual(ASSISTANT_CAPABILITIES.map((c) => c.capability).toSorted())
    expect(shown(ASSISTANT_CAPABILITIES.toReversed())).toEqual([['Knowledge', ['Read', 'Suggest changes']], ['Workflows', ['Read', 'Suggest Test cases']], ['Definitions', ['Read']], ['Features', ['Read']]])
    expect(shown([{ capability: 'suggest_test_cases' }])).toEqual([['Workflows', ['Suggest Test cases']]])
    expect(shown([])).toEqual([])
  })
  it('never leaves out a capability it doesn’t know: shown last, under its own full name', () => {
    expect(shown([{ capability: 'run_workflows', label: 'Run Workflows' }, { capability: 'read_features' }])).toEqual([['Features', ['Read']], ['Other', ['Run Workflows']]])
  })
})

describe('Personal assistants catalogue', () => {
  const connection = (over: Partial<AssistantConnection>): AssistantConnection => ({
    id: 'c1', name: 'Claude', website: 'claude.ai', status: 'connected', connectedAt: '2026-12-10T12:00:00Z', endedAt: null, endedBy: null, ...over,
  })

  it('always lists Claude and ChatGPT, available where the deployment accepts them, with nothing connected when there are no connections', () => {
    expect(ASSISTANT_CATALOGUE.map((a) => [a.name, a.host])).toEqual([['Claude', 'claude.ai'], ['ChatGPT', 'chatgpt.com']])
    expect(catalogueRows([], ['claude.ai']).map((r) => [r.key, r.available, r.connection])).toEqual([['claude', true, null], ['chatgpt', false, null]])
    expect(catalogueRows([], ['claude.ai', 'chatgpt.com']).map((r) => [r.key, r.available])).toEqual([['claude', true], ['chatgpt', true]])
    expect(catalogueRows([], []).map((r) => r.available)).toEqual([false, false])
  })

  it('says why an assistant can’t be connected here, and which can', () => {
    expect(unavailableWords('ChatGPT', catalogueRows([], ['claude.ai']))).toBe('ChatGPT can’t be connected to Orbit yet. For now, Claude is the assistant you can connect.')
    expect(unavailableWords('Claude', catalogueRows([], ['chatgpt.com']))).toBe('Claude can’t be connected to Orbit yet. For now, ChatGPT is the assistant you can connect.')
    expect(unavailableWords('ChatGPT', catalogueRows([], []))).toBe('ChatGPT can’t be connected to Orbit yet.')
  })

  it('guides each assistant in its own words: Claude as before, ChatGPT through its custom MCP server', () => {
    const words = (parts: GuidePart[]) => parts.map((p) => (typeof p === 'string' ? p : p.strong)).join('')
    const claude = connectGuide('claude', 'Claude')
    expect([claude.kind, words(claude.open), claude.addressField, words(claude.finish)]).toEqual([
      'custom connector', 'In Claude, open Settings → Connectors and choose Add custom connector.', 'URL', 'Choose Connect next to Orbit. Claude brings you here to approve it, then takes you back.',
    ])
    const chatgpt = connectGuide('chatgpt', 'ChatGPT')
    expect([chatgpt.kind, words(chatgpt.open), chatgpt.addressField]).toEqual(['custom MCP server', 'In ChatGPT, open Plugins, choose + and then Add custom MCP server.', 'Server URL'])
    expect(words(chatgpt.finish)).toMatch(/^Keep OAuth as its authentication, with the settings ChatGPT finds for Orbit, and create it\. ChatGPT brings you here to approve it/)
    for (const g of [claude, chatgpt]) expect(JSON.stringify(g)).not.toMatch(/client|token|scope|CIMD|issuer/i) // no protocol terms for the person
  })

  it('is Connected only for a live connection from that assistant\'s address: ended ones are history, never Connected', () => {
    const live = connection({ id: 'live' })
    const gone = connection({ id: 'gone', status: 'disconnected', endedAt: '2026-12-10T13:00:00Z', endedBy: 'you' })
    const old = connection({ id: 'old', status: 'expired', endedAt: '2026-09-10T13:00:00Z' })
    const chatgpt = connection({ id: 'gpt', name: 'ChatGPT', website: 'chatgpt.com' })
    const rows = catalogueRows([live, gone, old], ['claude.ai'])
    expect(rows.map((r) => [r.key, r.connection?.id ?? null])).toEqual([['claude', 'live'], ['chatgpt', null]])
    expect(catalogueRows([gone, old], ['claude.ai']).every((r) => r.connection === null)).toBe(true)
    // Each assistant's own connection on its own row: connecting one says nothing about the other.
    expect(catalogueRows([chatgpt, live], ['claude.ai', 'chatgpt.com']).map((r) => [r.key, r.connection?.id ?? null])).toEqual([['claude', 'live'], ['chatgpt', 'gpt']])
    expect(catalogueRows([chatgpt], ['claude.ai', 'chatgpt.com']).map((r) => [r.key, r.connection?.id ?? null])).toEqual([['claude', null], ['chatgpt', 'gpt']])
    expect(endedConnections([live, gone, old]).map((c) => c.id)).toEqual(['gone', 'old'])
  })

  it('still gives a live connection from an assistant it doesn\'t list a row, so it can be seen and disconnected', () => {
    const other = connection({ id: 'x', name: 'example.ai', website: 'example.ai' })
    const rows = catalogueRows([other], ['claude.ai'])
    expect(rows.map((r) => r.key)).toEqual(['claude', 'chatgpt', 'example.ai'])
    expect(rows[2]!.connection?.id).toBe('x')
  })
})

describe('connection dates', () => {
  // Regression: dates were formatted in the runtime's own locale and time zone, so the server-rendered
  // Assistants page and the browser hydrating it could disagree (the date changing after load).
  it('reads the same wherever it is formatted: Orbit\'s English, in UTC', () => {
    const zone = process.env.TZ
    try {
      for (const tz of ['UTC', 'Pacific/Kiritimati', 'America/Los_Angeles', 'Europe/Stockholm']) {
        process.env.TZ = tz
        expect(connectionDate('2026-12-10T23:30:00Z'), tz).toBe('10 Dec 2026')
        expect(connectionDate('2027-03-10T00:15:00Z'), tz).toBe('10 Mar 2027')
      }
    } finally {
      if (zone === undefined) delete process.env.TZ
      else process.env.TZ = zone
    }
  })
})
