// EXPERIMENTAL (A1.2b spike, never merged): the interaction (sign-in + consent) and connections
// pages, as plain server-rendered HTML. This is NOT the production consent UI.
//
// Sign-in boundary: an Orbit session cookie (orbit_session) resolved against the ISOLATED database,
// exactly as Orbit resolves sessions. EXPERIMENTAL SHORTCUT: with ORBIT_SPIKE_LOGIN_SHORTCUT=on and no
// session, a seeded test account may be chosen instead of Orbit's email sign-in (which would need
// the shared Supabase project). A shortcut is never evidence that the production sign-in journey works.
// The shortcut is not open to whoever can reach the page: it needs the run's access code
// (ORBIT_SPIKE_LOGIN_SHORTCUT_CODE, at least 128 bits, given only to the operator), compared in
// constant time, and it locks after SHORTCUT_MAX_FAILURES wrong codes. The count is kept in the
// disposable database (orbit_spike.lockout), so the lock holds across every instance and invocation.
import type { H3Event } from 'h3'
import { createSession, resolveSession } from '../utils/accounts'
import type { SpikeState } from './isolation'
import { SPIKE_SCOPE } from './provider'

type On = Extract<SpikeState, { ok: true }>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyProvider = any

export const SHORTCUT_MAX_FAILURES = 5

async function shortcutLocked({ db }: On) {
  const [row] = await db<{ failures: number }[]>`SELECT failures FROM orbit_spike.lockout WHERE name = 'login-shortcut'`
  return (row?.failures ?? 0) >= SHORTCUT_MAX_FAILURES
}

/** Counts one wrong code atomically (shared by all instances); returns the new count. */
async function countShortcutFailure({ db }: On) {
  const [row] = await db<{ failures: number }[]>`
    INSERT INTO orbit_spike.lockout (name, failures) VALUES ('login-shortcut', 1)
    ON CONFLICT (name) DO UPDATE SET failures = orbit_spike.lockout.failures + 1 RETURNING failures`
  return row!.failures
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const host = (url: unknown) => { try { return new URL(String(url)).host } catch { return String(url ?? '') } }

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Orbit (experimental)</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#f3f5f8;color:#0f172a;margin:0;padding:24px}main{max-width:520px;margin:6vh auto;background:#fff;border:1px solid #e2e8f0;border-radius:24px;padding:28px}
.x{background:#fffbeb;color:#92400e;border:1px solid #fcd34d;border-radius:12px;padding:10px 12px;font-size:14px}h1{font-size:22px;margin:16px 0 8px}dt{font-size:13px;color:#475569;margin-top:10px}dd{margin:0;font-weight:600;overflow-wrap:anywhere}
button{height:44px;padding:0 18px;border-radius:14px;border:1px solid #e2e8f0;background:#fff;font:600 15px system-ui;cursor:pointer;margin:16px 8px 0 0}button.p{background:#be185d;color:#fff;border-color:#be185d}select{height:40px;border-radius:10px;font-size:15px}</style>
<main><p class="x">Experimental compatibility spike. Disposable test data only. Not Orbit's real consent screen.</p>${body}</main></html>`
}

function sendHtml(event: H3Event, html: string, status = 200) {
  setResponseStatus(event, status)
  setResponseHeaders(event, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-frame-options': 'DENY', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" })
  return html
}

async function currentAccount(event: H3Event, { db }: On) {
  const token = getCookie(event, 'orbit_session')
  return token ? resolveSession(db as never, token) : null
}

export async function handleSpikePage(event: H3Event, state: On, provider: AnyProvider) {
  const path = event.path.split('?')[0]!
  const { req, res } = event.node
  const method = event.method

  const interaction = path.match(/^\/spike\/interaction\/([\w-]+)(?:\/(approve|deny|shortcut))?$/)
  if (interaction) {
    const [, , action] = interaction
    let details: AnyProvider
    try {
      details = await provider.interactionDetails(req, res)
    } catch {
      return sendHtml(event, page('Expired', '<h1>This request has expired</h1><p>Start connecting again from your assistant.</p>'), 400)
    }
    const account = await currentAccount(event, state)

    if (action === 'shortcut' && method === 'POST') {
      const locked = await shortcutLocked(state)
      if (!state.settings.loginShortcut || account || locked) return sendHtml(event, page('Not available', '<h1>Not available</h1>'), 403)
      const body = await readBody<{ user?: string; code?: string }>(event)
      if (!state.settings.shortcutCodeMatches(String(body?.code ?? ''))) {
        if (await countShortcutFailure(state) === SHORTCUT_MAX_FAILURES) console.warn('[assistant-spike] login shortcut locked after repeated wrong access codes')
        return sendHtml(event, page('Wrong access code', '<h1>Wrong access code</h1>'), 403)
      }
      const [user] = await state.db<{ id: string }[]>`SELECT id FROM orbit.users WHERE id::text = ${String(body?.user ?? '')} AND display_name IS NOT NULL`
      if (!user) return sendHtml(event, page('Unknown account', '<h1>Unknown test account</h1>'), 400)
      setCookie(event, 'orbit_session', await createSession(state.db as never, user.id), { httpOnly: true, sameSite: 'lax', secure: state.settings.issuer.startsWith('https:'), path: '/', maxAge: 3600 })
      return sendRedirect(event, `/spike/interaction/${details.uid}`, 303)
    }

    if (!account) {
      if (!state.settings.loginShortcut || await shortcutLocked(state)) return sendHtml(event, page('Sign in', '<h1>Sign in to Orbit first</h1><p>No Orbit session was found in the isolated test database.</p>'), 401)
      const users = await state.db<{ id: string; name: string }[]>`SELECT id, display_name AS name FROM orbit.users WHERE display_name IS NOT NULL ORDER BY display_name`
      return sendHtml(event, page('Sign in', `<h1>Sign in (experimental shortcut)</h1>
<p class="x">Shortcut: choose a seeded test account from the isolated database instead of Orbit's email sign-in. This does not test the production sign-in journey.</p>
<form method="post" action="/spike/interaction/${esc(details.uid)}/shortcut"><label>Access code for this run<br><input name="code" type="password" autocomplete="off" required style="height:40px;border-radius:10px;font-size:15px;width:100%"></label><br><br><select name="user">${users.map((u) => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('')}</select><br><button class="p" type="submit">Continue as this test account</button></form>`))
    }

    const params = details.params as Record<string, string>
    const client = await provider.Client.find(params.client_id)
    if (method === 'POST' && action === 'deny') {
      return provider.interactionFinished(req, res, { error: 'access_denied', error_description: 'The person declined.' }, { mergeWithLastSubmission: false })
    }
    if (method === 'POST' && action === 'approve') {
      const grant = details.grantId ? await provider.Grant.find(details.grantId) : new provider.Grant({ accountId: account.id, clientId: params.client_id })
      grant.addResourceScope(state.settings.mcpUrl, SPIKE_SCOPE)
      const grantId = await grant.save()
      return provider.interactionFinished(req, res, { login: { accountId: account.id }, consent: { grantId } }, { mergeWithLastSubmission: false })
    }
    return sendHtml(event, page('Connect', `<h1>Connect an assistant to Orbit?</h1>
<dl><dt>Signed in as</dt><dd>${esc(account.name ?? account.email)} (test account)</dd>
<dt>Client</dt><dd>${esc(client?.clientName ?? 'Unnamed client')}</dd>
<dt>Client identity</dt><dd>${esc(host(params.client_id) || params.client_id)}</dd>
<dt>Returns to</dt><dd>${esc(host(params.redirect_uri))}</dd>
<dt>May</dt><dd>Read the experimental connection probe (${esc(SPIKE_SCOPE)}). No Orbit information.</dd></dl>
<form method="post" action="/spike/interaction/${esc(details.uid)}/approve" style="display:inline"><button class="p" type="submit">Allow</button></form>
<form method="post" action="/spike/interaction/${esc(details.uid)}/deny" style="display:inline"><button type="submit">Cancel</button></form>`))
  }

  if (path === '/spike/connections' || /^\/spike\/connections\/[\w-]+\/revoke$/.test(path)) {
    const account = await currentAccount(event, state)
    if (!account) return sendHtml(event, page('Sign in', '<h1>No Orbit session</h1>'), 401)
    const revoke = path.match(/^\/spike\/connections\/([\w-]+)\/revoke$/)
    if (revoke && method === 'POST') {
      const grant = await provider.Grant.find(revoke[1])
      if (grant && grant.accountId === account.id) {
        await grant.destroy()
        await state.db`DELETE FROM orbit_spike.oidc WHERE grant_id = ${revoke[1]!}`
      }
      return sendRedirect(event, '/spike/connections', 303)
    }
    const grants = await state.db<{ id: string; clientId: string }[]>`
      SELECT id, payload->>'clientId' AS "clientId" FROM orbit_spike.oidc
      WHERE model = 'Grant' AND payload->>'accountId' = ${account.id} AND (expires_at IS NULL OR expires_at > now())`
    return sendHtml(event, page('Connections', `<h1>Experimental connections</h1>${grants.length ? grants.map((g) => `<form method="post" action="/spike/connections/${esc(g.id)}/revoke"><p><b>${esc(host(g.clientId) || g.clientId)}</b><br><button type="submit">Revoke</button></p></form>`).join('') : '<p>None.</p>'}`))
  }

  return sendHtml(event, page('Not found', '<h1>Not found</h1>'), 404)
}
