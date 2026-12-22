// ChatGPT joins Orbit (Mission 10.3), end to end on Orbit's BUILT outputs (the Node server, and the
// Netlify function's handler), with ChatGPT's published client ID metadata document (a byte-exact copy,
// served by the fixture), asking for what ChatGPT asks for: orbit:connect, openid and offline_access,
// together. Two deployments share one disposable database: one that accepts Claude and ChatGPT (the
// deploy preview's configuration) and one that accepts Claude alone (production's). Loopback only.
// Not covered here (and not claimed): Netlify's hosted runtime, and the real ChatGPT.
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { SignJWT, generateKeyPair } from 'jose'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSession } from '../../server/utils/accounts'
import { setAssistantPolicy } from '../../server/utils/assistant-authority'
import { createDefinition } from '../../server/utils/definitions'
import { createWorkflow, saveWorkflowDraft } from '../../server/utils/workflows'
import { createWorkspace } from '../../server/utils/workspaces'
import { CLAUDE, Jar, type OrbitProcess, REDIRECT, type Runtime, deploymentEnv, freePort, hop, mcpPost, startDatabase, startOrbit } from './harness'

const CHATGPT = 'https://chatgpt.com/oauth/client.json'
const CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect'
/** What ChatGPT asks for, as it discovered Orbit (Daniel, 2026-12-22): Orbit's one scope and OpenID's two. */
const ALL_THREE = 'orbit:connect openid offline_access'
const TOOLS = ['get_definition_version', 'get_execution', 'get_feature_version', 'get_knowledge_revision', 'get_test_results', 'get_test_run', 'get_test_suite', 'get_workflow', 'list_definitions', 'list_executions', 'list_features', 'list_knowledge', 'list_workflows', 'list_workspaces', 'search_knowledge', 'suggest_test_case']

type Assistant = { clientId: string; redirect: string }
const chatgpt: Assistant = { clientId: CHATGPT, redirect: CALLBACK }
const claude: Assistant = { clientId: CLAUDE, redirect: REDIRECT }
type ToolResult = { isError?: boolean; structuredContent?: any; content: { type: string; text?: string }[] }

for (const runtime of ['node', 'netlify'] as Runtime[]) {
  describe(`ChatGPT on the ${runtime === 'node' ? 'Node server build' : 'Netlify function handler'} (a deployment that accepts it, and one that doesn't)`, () => {
    let db: Awaited<ReturnType<typeof startDatabase>>
    let preview: OrbitProcess
    let production: OrbitProcess
    let issuer: string
    let mcp: string
    let productionIssuer: string
    const secrets: string[] = [] // every token, code, verifier and session handled: none may reach a log

    beforeAll(async () => {
      db = await startDatabase()
      const port = await freePort()
      let port2 = await freePort()
      while (port2 === port) port2 = await freePort()
      issuer = `http://127.0.0.1:${port}`
      mcp = `${issuer}/mcp`
      productionIssuer = `http://127.0.0.1:${port2}`
      const env = await deploymentEnv(db.url, issuer, { NUXT_ASSISTANT_CLIENT_HOSTS: 'claude.ai,chatgpt.com' })
      const env2 = await deploymentEnv(db.url, productionIssuer) // NUXT_ASSISTANT_CLIENT_HOSTS unset: Claude alone
      secrets.push(env.NUXT_ASSISTANT_COOKIE_KEYS!, env2.NUXT_ASSISTANT_COOKIE_KEYS!)
      ;[preview, production] = await Promise.all([startOrbit(runtime, env, port), startOrbit(runtime, env2, port2)])
    }, 180_000)

    afterAll(async () => {
      const logs = [preview, production].flatMap((p) => p?.logs ?? []).join('')
      for (const secret of secrets.filter((s) => s && s.length > 8)) expect(logs).not.toContain(secret)
      await Promise.all([preview, production].map((p) => p?.stop()))
      await db?.close()
    })

    /** A person of their own, signed in to Orbit. */
    async function person(name: string) {
      const [row] = await db.sql<{ id: string }[]>`INSERT INTO orbit.users (auth_subject, email, display_name) VALUES (${`${name}-${runtime}`}, ${`${name}-${runtime}@x.test`}, ${name}) RETURNING id`
      const session = await createSession(db.sql, row!.id)
      secrets.push(session)
      return { id: row!.id, jar: () => new Jar({ orbit_session: session }) }
    }
    const connections = async (p: { jar: () => Jar }) =>
      ((await (await hop(p.jar(), `${issuer}/api/assistant-connections`)).json()) as { connections: { id: string; name: string; website: string; status: string }[] }).connections

    /** The assistant sends the person to authorize (a parameter given as null is left out). */
    async function authorize(jar: Jar, who: Assistant = chatgpt, params: Record<string, string | null> = {}, base = issuer) {
      const verifier = randomBytes(32).toString('base64url')
      const state = randomBytes(8).toString('hex')
      secrets.push(verifier)
      const search = new URLSearchParams({
        client_id: who.clientId, redirect_uri: who.redirect, response_type: 'code', scope: ALL_THREE,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: `${base}/mcp`, state,
      })
      for (const [k, v] of Object.entries(params)) if (v === null) search.delete(k); else search.set(k, v)
      const res = await hop(jar, `${base}/oauth/authorize?${search}`)
      const location = res.headers.get('location') ?? ''
      return { res, status: res.status, location, uid: location.match(/\/connect\/([\w-]+)$/)?.[1] ?? '', verifier, state }
    }
    /** Orbit's consent page, answered; then the browser follows Orbit's redirects to wherever it lands. */
    async function consent(jar: Jar, uid: string, choice: 'approve' | 'deny' = 'approve') {
      const details = await (await hop(jar, `${issuer}/connect/${uid}/details`)).json() as Record<string, any>
      const res = await hop(jar, `${issuer}/connect/${uid}/${choice}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: issuer }, body: JSON.stringify({ token: details.token }) })
      expect(res.status).toBe(200)
      let next = ((await res.json()) as { redirectTo: string }).redirectTo
      while (new URL(next, issuer).origin === issuer && !new URL(next, issuer).pathname.startsWith('/connect/')) next = (await hop(jar, new URL(next, issuer).href)).headers.get('location')!
      return { details, landed: new URL(next, issuer) }
    }
    const token = async (params: Record<string, string>, who: Assistant = chatgpt) => {
      const res = await fetch(`${issuer}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: who.clientId, ...params }) })
      const body = await res.json() as Record<string, any>
      for (const k of ['access_token', 'refresh_token', 'id_token']) if (body[k]) secrets.push(body[k])
      return { status: res.status, body }
    }
    /** A whole connection: authorize, Orbit's consent, the code redeemed as the public client it is here. */
    async function connect(p: { jar: () => Jar }, who: Assistant = chatgpt, scope = who === chatgpt ? ALL_THREE : 'orbit:connect offline_access') {
      const jar = p.jar()
      const asked = await authorize(jar, who, { scope })
      expect(asked.uid, 'a consent page').not.toBe('')
      const { landed } = await consent(jar, asked.uid)
      const code = landed.searchParams.get('code')
      expect(code, landed.href).toBeTruthy()
      secrets.push(code!)
      const redeemed = await token({ grant_type: 'authorization_code', code: code!, redirect_uri: who.redirect, code_verifier: asked.verifier, resource: mcp }, who)
      expect(redeemed.status).toBe(200)
      return redeemed.body
    }
    const initialize = (accessToken: string) => mcpPost(issuer, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'chatgpt-like', version: '0' } } }, { authorization: `Bearer ${accessToken}` })
    async function mcpClient(accessToken: string) {
      const client = new Client({ name: 'chatgpt-like', version: '0' })
      await client.connect(new StreamableHTTPClientTransport(new URL(mcp), { requestInit: { headers: { authorization: `Bearer ${accessToken}` } } }))
      return client
    }
    const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as ToolResult
    const text = (r: ToolResult) => r.content.map((c) => c.text ?? '').join(' ')

    it('offers ChatGPT what it needs for its stable client ID and callback: one issuer everywhere, iss returned, PKCE, client documents, no registration', async () => {
      const as = await (await fetch(`${issuer}/.well-known/oauth-authorization-server`)).json() as Record<string, any>
      const prm = await (await fetch(`${issuer}/.well-known/oauth-protected-resource/mcp`)).json() as Record<string, any>
      expect(as).toMatchObject({
        issuer, authorization_endpoint: `${issuer}/oauth/authorize`, token_endpoint: `${issuer}/oauth/token`,
        authorization_response_iss_parameter_supported: true, client_id_metadata_document_supported: true,
        code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
      })
      expect(as.registration_endpoint).toBeUndefined()
      expect(as.scopes_supported).toEqual(expect.arrayContaining(['openid', 'offline_access']))
      expect(prm).toMatchObject({ resource: mcp, scopes_supported: ['orbit:connect'] })
      expect(prm.authorization_servers).toEqual([as.issuer]) // the very same string: ChatGPT's condition for its stable callback
      const res = await mcpPost(issuer, { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
      expect(res.status).toBe(401)
      expect(res.headers.get('www-authenticate')).toContain(`resource_metadata="${issuer}/.well-known/oauth-protected-resource/mcp"`)
      expect(res.headers.get('www-authenticate')).toContain('scope="orbit:connect"')
    })

    for (const [i, scope] of [ALL_THREE, 'openid offline_access orbit:connect'].entries()) {
      it(`connects ChatGPT from its published document asking for “${scope}”: at the first approval, back to its stable callback with iss, then Orbit’s tools, an ID token and a rotating refresh token`, async () => {
        const p = await person(`all-three-${i}`)
        const jar = p.jar()
        const asked = await authorize(jar, chatgpt, { scope })
        expect(asked.status).toBe(303)
        expect(asked.uid).not.toBe('')
        const { details, landed } = await consent(jar, asked.uid)
        expect(details).toMatchObject({ state: 'ready', assistant: { name: 'ChatGPT', website: 'chatgpt.com' }, returnsTo: 'chatgpt.com' })
        expect(landed.origin + landed.pathname, 'back to ChatGPT at the first approval, not to a second consent').toBe(CALLBACK)
        expect(landed.searchParams.get('iss')).toBe(issuer)
        expect(landed.searchParams.get('state')).toBe(asked.state)
        expect(await connections(p), 'consent alone is not a connection').toEqual([])

        const code = landed.searchParams.get('code')!
        secrets.push(code)
        // Redeemed as a public client: its client ID, the PKCE verifier, the resource; no secret, no assertion.
        const { status, body } = await token({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: asked.verifier, resource: mcp })
        expect(status).toBe(200)
        expect(body).toMatchObject({ token_type: 'Bearer', scope: 'orbit:connect', expires_in: 600 })
        expect(body.refresh_token).toBeTruthy()
        const claims = JSON.parse(Buffer.from(String(body.id_token).split('.')[1]!, 'base64url').toString())
        expect(claims).toMatchObject({ sub: p.id, aud: CHATGPT, iss: issuer })
        expect(Object.keys(claims).filter((k) => !['sub', 'iss', 'aud', 'exp', 'iat', 'auth_time', 'at_hash', 'nonce', 'azp', 'sid'].includes(k))).toEqual([]) // sub alone of the person

        // Every Orbit tool, to ChatGPT's token; being connected is identity only.
        const client = await mcpClient(body.access_token)
        expect((await client.listTools()).tools.map((t) => t.name).sort()).toEqual(TOOLS)
        expect((await call(client, 'list_workspaces')).structuredContent).toEqual({ workspaces: [] })
        await client.close()
        expect(await connections(p)).toEqual([expect.objectContaining({ name: 'ChatGPT', website: 'chatgpt.com', status: 'connected' })])

        // Refreshing, as the same public client: a new pair; the spent refresh token is never accepted again.
        const refreshed = await token({ grant_type: 'refresh_token', refresh_token: body.refresh_token, resource: mcp })
        expect(refreshed.status).toBe(200)
        expect(refreshed.body.refresh_token).toBeTruthy()
        expect(refreshed.body.refresh_token).not.toBe(body.refresh_token)
        expect((await initialize(refreshed.body.access_token)).status).toBe(200)
      })
    }

    it('holds ChatGPT to PKCE, its one registered callback and Orbit’s consent, and names Orbit (iss) on what it sends back, refusals too', async () => {
      const p = await person('rules')
      const jar = p.jar()
      // No PKCE, or not S256: refused, back to ChatGPT, with iss and its state.
      for (const params of [{ code_challenge: null, code_challenge_method: null }, { code_challenge_method: 'plain' }] as Record<string, string | null>[]) {
        const asked = await authorize(jar, chatgpt, params)
        expect(asked.status, JSON.stringify(params)).toBe(303)
        const back = new URL(asked.location)
        expect(back.origin + back.pathname).toBe(CALLBACK)
        expect(Object.fromEntries(back.searchParams)).toMatchObject({ error: 'invalid_request', iss: issuer, state: asked.state })
      }
      // A callback its document doesn't name (ChatGPT's callback-specific one, or anywhere else): an error page here, nothing sent on.
      for (const redirect of ['https://chatgpt.com/connector/oauth/abc123', 'https://evil.example/callback', `${CALLBACK}/`]) {
        const asked = await authorize(jar, { clientId: CHATGPT, redirect })
        expect(asked.status, redirect).toBe(400)
        expect(asked.location).toBe('')
      }
      // The person declines: back to ChatGPT with access_denied and iss; nothing recorded.
      const declined = await authorize(jar)
      const { landed } = await consent(jar, declined.uid, 'deny')
      expect(landed.origin + landed.pathname).toBe(CALLBACK)
      expect(Object.fromEntries(landed.searchParams)).toMatchObject({ error: 'access_denied', iss: issuer, state: declined.state })
      // A code with the wrong verifier: refused, and still no connection.
      const asked = await authorize(jar)
      const approved = await consent(jar, asked.uid)
      const code = approved.landed.searchParams.get('code')!
      secrets.push(code)
      const wrong = await token({ grant_type: 'authorization_code', code, redirect_uri: CALLBACK, code_verifier: randomBytes(32).toString('base64url'), resource: mcp })
      expect(wrong.status).toBe(400)
      expect(wrong.body.error).toBe('invalid_grant')
      expect(wrong.body.access_token).toBeUndefined()
      expect(await connections(p)).toEqual([])
    })

    // Orbit offers one client authentication method, none, so its token endpoint knows no other method's
    // parameters: a client_assertion (ChatGPT's own default, private_key_jwt) or a client_secret is never
    // parsed, checked or relied on. What redeems a code is the public client's own proof, PKCE, exactly as
    // for Claude. An assertion is never a way around it, and ChatGPT's key set is never even fetched.
    it('takes nothing from a credential Orbit doesn’t offer: a signed assertion or a secret is never checked or trusted, never stands in for PKCE, and ChatGPT’s key set is never fetched', async () => {
      const p = await person('assertion')
      const jar = p.jar()
      const asked = await authorize(jar)
      const { landed } = await consent(jar, asked.uid)
      const code = landed.searchParams.get('code')!
      secrets.push(code)
      const grant = { grant_type: 'authorization_code', code, redirect_uri: CALLBACK, resource: mcp }
      // private_key_jwt, ChatGPT's own default: a well-formed assertion naming ChatGPT, signed with a key that isn't ChatGPT's.
      const { privateKey } = await generateKeyPair('RS256')
      const assertion = await new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'not-chatgpt' }).setIssuer(CHATGPT).setSubject(CHATGPT)
        .setAudience([`${issuer}/oauth/token`, issuer]).setJti(randomUUID()).setIssuedAt().setExpirationTime('2m').sign(privateKey)
      secrets.push(assertion)
      const signedWith = { client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: assertion }
      // Neither an assertion nor a secret redeems a code without its PKCE verifier, or with another one.
      for (const credential of [signedWith, { client_secret: 'anything' }] as Record<string, string>[]) {
        for (const proof of [{}, { code_verifier: randomBytes(32).toString('base64url') }] as Record<string, string>[]) {
          const attempt = await token({ ...grant, ...credential, ...proof })
          expect(attempt.status, JSON.stringify(Object.keys({ ...credential, ...proof }))).toBe(400)
          expect(attempt.body.error).toBe('invalid_grant')
          expect(attempt.body.access_token).toBeUndefined()
        }
      }
      expect(await connections(p)).toEqual([])
      // With the right verifier, the code is redeemed as any public client redeems it: the assertion beside it is ignored, not verified.
      const redeemed = await token({ ...grant, ...signedWith, code_verifier: asked.verifier })
      expect(redeemed.status).toBe(200)
      expect(redeemed.body).toMatchObject({ token_type: 'Bearer', scope: 'orbit:connect' })
      // What the server fetched from the internet: client documents only, never ChatGPT's key set.
      const fetched = [...new Set(preview.logs.join('').match(/\[fixture\] fetch \S+/g) ?? [])]
      expect(fetched).toContain(`[fixture] fetch ${CHATGPT}`)
      expect(fetched.every((f) => f === `[fixture] fetch ${CHATGPT}` || f === `[fixture] fetch ${CLAUDE}`), fetched.join('\n')).toBe(true)
    })

    it('keeps ChatGPT and Claude apart for one person: each its own connection, workspace access and suggestion consent; ending one leaves the other', async () => {
      const p = await person('both')
      const ws = (await createWorkspace(db.sql, p.id, 'Together')).id
      const defined = await createDefinition(db.sql, p.id, ws, 'Person', [{ name: 'firstName', type: 'string' }])
      if (!defined.ok) throw new Error(JSON.stringify(defined))
      const made = await createWorkflow(db.sql, p.id, ws, { name: 'Welcome' })
      if (!made.ok) throw new Error(JSON.stringify(made))
      const wf = made.workflow.id
      const saved = await saveWorkflowDraft(db.sql, p.id, ws, wf, { basedOn: 1, name: 'Welcome', description: '', graph: { steps: [{ id: randomUUID(), kind: 'input', position: { x: 0, y: 0 }, definition: { id: defined.definition.id, version: 1 } }], connections: [] } })
      if (!saved.ok) throw new Error(JSON.stringify(saved))
      await setAssistantPolicy(db.sql, p.id, ws, 'read_workflows', true)
      await setAssistantPolicy(db.sql, p.id, ws, 'suggest_test_cases', true)

      const claudeTokens = await connect(p, claude)
      const chatgptTokens = await connect(p, chatgpt)
      const live = (await connections(p)).filter((c) => c.status === 'connected')
      expect(live.map((c) => c.name).sort(), 'connecting ChatGPT replaced nothing').toEqual(['ChatGPT', 'Claude'])
      const idOf = (name: string) => live.find((c) => c.name === name)!.id
      const personal = (connection: string, method: 'PUT' | 'DELETE', path = '') => hop(p.jar(), `${issuer}/api/assistant-connections/${connection}/workspaces/${ws}${path}`, { method })
      const claudeMcp = await mcpClient(claudeTokens.access_token)
      const chatgptMcp = await mcpClient(chatgptTokens.access_token)
      const workspaces = async (c: Client) => (await call(c, 'list_workspaces')).structuredContent.workspaces
      const there = (capabilities: string[]) => [{ workspaceId: ws, name: 'Together', capabilities }]

      // Claude takes part: ChatGPT gains nothing from it.
      expect((await personal(idOf('Claude'), 'PUT')).status).toBe(200)
      expect(await workspaces(claudeMcp)).toEqual(there(['read_workflows']))
      expect(await workspaces(chatgptMcp)).toEqual([])
      // ChatGPT takes part by its own switch.
      expect((await personal(idOf('ChatGPT'), 'PUT')).status).toBe(200)
      expect(await workspaces(chatgptMcp)).toEqual(there(['read_workflows']))
      // Claude may suggest; ChatGPT may not, until the person lets it too.
      const args = { workspaceId: ws, workflowId: wf, name: 'Ada is welcomed', given: { definitionId: defined.definition.id, version: 1, value: { firstName: 'Ada' } }, expectation: { kind: 'succeeds' } }
      expect((await personal(idOf('Claude'), 'PUT', '/suggestions')).status).toBe(200)
      expect(await workspaces(claudeMcp)).toEqual(there(['read_workflows', 'suggest_test_cases']))
      expect(await workspaces(chatgptMcp)).toEqual(there(['read_workflows']))
      const refused = await call(chatgptMcp, 'suggest_test_case', args)
      expect(refused.isError).toBe(true)
      expect(text(refused)).toMatch(/not authorized to suggest Test cases there/)
      expect((await personal(idOf('ChatGPT'), 'PUT', '/suggestions')).status).toBe(200)
      const suggested = await call(chatgptMcp, 'suggest_test_case', args)
      expect(suggested.isError, text(suggested)).toBeFalsy()
      const id = suggested.structuredContent.suggestionId
      expect(suggested.structuredContent).toMatchObject({ alreadyWaiting: false, reviewAt: `${issuer}/w/${ws}/workflows/${wf}/tests/suggestions/${id}` })
      const listed = await (await hop(p.jar(), `${issuer}/api/workspaces/${ws}/workflows/${wf}/tests/suggestions`)).json() as { suggestions: { id: string; suggestedBy: string }[] }
      expect(listed.suggestions).toEqual([expect.objectContaining({ id, suggestedBy: 'ChatGPT' })])

      // Disconnecting ChatGPT ends ChatGPT alone.
      expect((await hop(p.jar(), `${issuer}/api/assistant-connections/${idOf('ChatGPT')}/disconnect`, { method: 'POST' })).status).toBe(200)
      expect((await initialize(chatgptTokens.access_token)).status).toBe(401)
      expect(await workspaces(claudeMcp)).toEqual(there(['read_workflows', 'suggest_test_cases']))
      expect((await connections(p)).filter((c) => c.status === 'connected').map((c) => c.name)).toEqual(['Claude'])
      await claudeMcp.close()
      await chatgptMcp.close().catch(() => {})
    })

    it('offers ChatGPT in Personal settings where the deployment accepts it, and only there', async () => {
      const p = await person('settings')
      const api = async (base: string) => (await (await hop(p.jar(), `${base}/api/assistant-connections`)).json()) as { connectable: string[] }
      expect((await api(issuer)).connectable).toEqual(['claude.ai', 'chatgpt.com'])
      expect((await api(productionIssuer)).connectable).toEqual(['claude.ai'])
      const page = async (base: string) => (await hop(p.jar(), `${base}/settings/assistants`)).text()
      const row = (html: string, key: string) => html.match(new RegExp(`<li[^>]*data-assistant-row="${key}"[^>]*>[\\s\\S]*?</li>`))?.[0] ?? ''

      let html = await page(issuer)
      expect(row(html, 'chatgpt')).toMatch(/data-assistant-state="not-connected"/)
      expect(row(html, 'chatgpt')).toMatch(/<button[^>]*data-assistant-connect/)
      expect(row(html, 'chatgpt')).not.toMatch(/disabled/)
      expect(row(html, 'chatgpt')).toContain('You connect ChatGPT from ChatGPT itself, as a custom MCP server;') // in its own words
      expect(row(html, 'claude')).toMatch(/data-assistant-state="not-connected"/)
      expect(row(html, 'claude')).toContain('You connect Claude from Claude itself, as a custom connector;')
      html = await page(productionIssuer)
      expect(row(html, 'chatgpt')).toMatch(/data-assistant-state="unavailable"/)
      expect(row(html, 'chatgpt')).toContain('ChatGPT can’t be connected to Orbit yet. For now, Claude is the assistant you can connect.')
      expect(row(html, 'claude')).toMatch(/data-assistant-state="not-connected"/)

      await connect(p, chatgpt)
      html = await page(issuer)
      expect(row(html, 'chatgpt')).toMatch(/data-assistant-state="connected"/)
      expect(row(html, 'chatgpt')).toMatch(/chatgpt\.com · Connected/)
      expect(row(html, 'chatgpt')).toMatch(/data-assistant-disconnect/)
      expect(row(html, 'claude'), 'Claude stays as it was').toMatch(/data-assistant-state="not-connected"/)
    })

    it('is refused, before its document is even fetched, where the deployment accepts Claude alone (production’s configuration today)', async () => {
      const p = await person('elsewhere')
      const jar = p.jar()
      const asked = await authorize(jar, chatgpt, {}, productionIssuer)
      expect(asked.status).toBe(400)
      expect(asked.location).toBe('')
      expect(await asked.res.text()).toContain('This connection request couldn’t be completed.')
      expect(production.logs.join('')).not.toContain(`[fixture] fetch ${CHATGPT}`)
      // Claude connects there as before.
      expect((await authorize(jar, claude, { scope: 'orbit:connect offline_access' }, productionIssuer)).status).toBe(303)
    })
  })
}
