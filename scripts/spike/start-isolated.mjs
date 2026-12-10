// EXPERIMENTAL (A1.2b spike, never merged): run Orbit with the spike enabled against a disposable,
// in-process database, for manual and real-client testing.
//   node scripts/spike/start-isolated.mjs [--netlify] [--issuer https://<tunnel-host>] [--port 3917] [--probe] [--shortcut]
// Build first: `npx nuxt build` (Node) or `NITRO_PRESET=netlify npx nuxt build` (--netlify).
// The issuer must be the exact public origin clients will use (the tunnel's https URL for Claude).
import { spawn } from 'node:child_process'
import { spikeEnv, startIsolatedDatabase } from './isolated-db.mjs'

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback }
const netlify = process.argv.includes('--netlify')
const port = Number(arg('--port', 3917))
const issuer = arg('--issuer', `http://127.0.0.1:${port}`)

const db = await startIsolatedDatabase()
const env = await spikeEnv({
  databaseUrl: db.url,
  issuer,
  extra: {
    PORT: String(port),
    ORBIT_SPIKE_PROBE_TOOL: process.argv.includes('--probe') ? 'on' : 'off',
    ORBIT_SPIKE_LOGIN_SHORTCUT: process.argv.includes('--shortcut') ? 'on' : 'off',
  },
})
const child = netlify
  ? spawn(process.execPath, ['scripts/spike/netlify-handler-host.mjs', String(port)], { stdio: 'inherit', env: { ...process.env, ...env } })
  : spawn(process.execPath, ['.output/server/index.mjs'], { stdio: 'inherit', env: { ...process.env, ...env } })
console.log(`Spike (${netlify ? 'Netlify handler' : 'Node server'}) on port ${port}; issuer ${issuer}; MCP ${issuer}/mcp`)
console.log('Test accounts: Ada (test), Ben (test). Disposable database: discarded when this process stops.')
const stop = async () => { child.kill(); await db.close(); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
child.on('exit', async (code) => { await db.close(); process.exit(code ?? 0) })
