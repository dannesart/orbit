// EXPERIMENTAL (A1.2b spike, never merged): run Orbit with the spike enabled against a disposable,
// in-process database, for local manual testing. Loopback only: never expose it through a public
// tunnel (a standing Orbit constraint). Real-client testing happens only in an approved isolated
// hosted environment.
//   node scripts/spike/start-isolated.mjs [--netlify] [--port 3917] [--probe] [--shortcut]
// Build first: `npx nuxt build` (Node) or `NITRO_PRESET=netlify npx nuxt build` (--netlify).
// The process gets a minimal environment (isolatedProcessEnv): nothing from this shell beyond what Node needs.
import { spawn } from 'node:child_process'
import { isolatedProcessEnv, shortcutCode, spikeEnv, startIsolatedDatabase } from './isolated-db.mjs'

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback }
const netlify = process.argv.includes('--netlify')
const port = Number(arg('--port', 3917))
const issuer = `http://127.0.0.1:${port}`
const code = process.argv.includes('--shortcut') ? shortcutCode() : undefined

const db = await startIsolatedDatabase()
const env = isolatedProcessEnv(await spikeEnv({
  databaseUrl: db.url,
  databaseId: db.databaseId,
  issuer,
  extra: {
    PORT: String(port),
    ORBIT_SPIKE_PROBE_TOOL: process.argv.includes('--probe') ? 'on' : 'off',
    ORBIT_SPIKE_LOGIN_SHORTCUT: code ? 'on' : 'off',
    ...(code ? { ORBIT_SPIKE_LOGIN_SHORTCUT_CODE: code } : {}),
  },
}))
const child = netlify
  ? spawn(process.execPath, ['scripts/spike/netlify-handler-host.mjs', String(port)], { stdio: 'inherit', env })
  : spawn(process.execPath, ['.output/server/index.mjs'], { stdio: 'inherit', env })
console.log(`Spike (${netlify ? 'Netlify handler' : 'Node server'}) on ${issuer} (loopback only); MCP ${issuer}/mcp`)
console.log('Test accounts: Ada (test), Ben (test). Disposable database: discarded when this process stops.')
if (code) console.log(`Login shortcut access code for this run (operator only, not logged by the server): ${code}`)
const stop = async () => { child.kill(); await db.close(); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
child.on('exit', async (c) => { await db.close(); process.exit(c ?? 0) })
