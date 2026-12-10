// EXPERIMENTAL (A1.2b spike, never merged): one real-client session for Claude, against the ISOLATED
// server only. Opens a temporary Cloudflare quick tunnel (https://<random>.trycloudflare.com, no
// account), then starts Orbit with the spike enabled, a disposable in-process database, and that
// exact URL as issuer. Stop with Ctrl+C: the tunnel closes and the database is discarded.
//   node scripts/spike/claude-session.mjs [--probe] [--netlify]
// Requires `cloudflared` on PATH and a build (`npx nuxt build`; with --netlify, the Netlify build).
import { spawn } from 'node:child_process'

const port = 3917
const passOn = ['--probe', '--netlify'].filter((f) => process.argv.includes(f))
const tunnel = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] })
tunnel.on('error', () => { console.error('cloudflared was not found on PATH. See scripts/spike/README.md.'); process.exit(1) })

const url = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('No tunnel URL within 60 s')), 60_000)
  const scan = (d) => {
    const m = d.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)
    if (m) { clearTimeout(timer); resolve(m[0]) }
  }
  tunnel.stdout.on('data', scan)
  tunnel.stderr.on('data', scan)
})

const server = spawn(process.execPath, ['scripts/spike/start-isolated.mjs', '--port', String(port), '--issuer', url, '--shortcut', ...passOn], { stdio: 'inherit' })
console.log(`
  Experimental Orbit connector (disposable data only)
  MCP server URL for Claude:   ${url}/mcp
  Your connections (revoke):   ${url}/spike/connections
  Tool catalogue:              ${passOn.includes('--probe') ? 'one constant diagnostic probe' : 'empty'}
  Follow scripts/spike/README.md. Ctrl+C ends the session.
`)
const stop = () => { server.kill('SIGINT'); tunnel.kill(); setTimeout(() => process.exit(0), 1500) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
