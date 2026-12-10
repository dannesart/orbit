// EXPERIMENTAL (A1.2b spike, never merged): provisions an APPROVED, NEW, EMPTY disposable hosted database
// for the spike, and writes the hosted runtime's settings to a private file for the operator to import
// into the throwaway Netlify site. Run by the operator in their own terminal; it prints no secret.
//
//   SPIKE_SETUP_DATABASE_URL=<owner connection URL, no ?options>  (read from the environment only)
//   node scripts/spike/setup-hosted-db.mjs \
//     --approved-host <the database host, exactly as in the URL> \
//     --confirm-disposable <the same host again> \
//     --issuer https://<throwaway-site>.netlify.app \
//     --out <a new file OUTSIDE this repository> \
//     [--ca-file <the provider's public CA certificate, PEM>] [--max-clients 25]
//
// Refuses: a database that isn't reached over verified TLS at exactly the approved host; one that has
// ever held Orbit or the spike (an `orbit` or `orbit_spike` schema: Orbit's shared database always has
// `orbit`); a non-https issuer; an output path inside the repository or already existing.
// The runtime role is Orbit's own least-privileged orbit_app; its password is set with a SCRAM verifier
// only (as `npm run db:password` does), so the plaintext never reaches the provider's statement logs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'
import { generatePassword, scramSha256Verifier } from '../../server/db/password.ts'
import { openIdentifiedDatabase, resolveDatabaseTarget } from '../../server/spike/database.ts'
import { SPIKE_MARKER } from '../../server/spike/schema.ts'
import { freshKeys, shortcutCode } from './keys.mjs'
import { provisionSpikeDatabase } from './provision.mjs'

const repo = fileURLToPath(new URL('../..', import.meta.url))

/** @param {string[]} argv @param {NodeJS.ProcessEnv} env */
export async function setupHostedDatabase(argv, env) {
  const arg = (/** @type {string} */ name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const fail = (/** @type {string} */ message) => { throw new Error(message) }
  // Only for this script's own automated test, against a loopback database (no TLS there).
  const localTest = argv.includes('--local-test')

  const url = env.SPIKE_SETUP_DATABASE_URL ?? fail('Set SPIKE_SETUP_DATABASE_URL (the new disposable database\'s owner connection URL).')
  const approvedHost = arg('--approved-host') ?? fail('Give --approved-host.')
  if (arg('--confirm-disposable') !== approvedHost) fail('Give --confirm-disposable with the same host, to confirm this is the new disposable database.')
  const issuer = (arg('--issuer') ?? fail('Give --issuer.')).replace(/\/+$/, '')
  if (!(localTest ? /^http:\/\/127\.0\.0\.1:\d+$/ : /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/).test(issuer)) fail('--issuer must be the throwaway site\'s https origin.')
  const out = resolve(arg('--out') ?? fail('Give --out (a new file outside this repository).'))
  const rel = relative(repo, out)
  if (!rel.startsWith('..') && !isAbsolute(rel)) fail('--out must be outside this repository.')
  if (existsSync(out)) fail('--out already exists; choose a new file.')
  const caFile = arg('--ca-file')
  const ca = caFile ? readFileSync(caFile, 'utf8') : undefined
  const maxClients = Number(arg('--max-clients') ?? 25)
  if (!Number.isInteger(maxClients) || maxClients < 1 || maxClients > 1000) fail('--max-clients must be 1–1000.')

  const target = localTest
    ? resolveDatabaseTarget({ url })
    : resolveDatabaseTarget({ url, approvedHost, ca })
  if (!target.ok) fail(`Refusing: ${target.reason}.`)
  if (!localTest && target.mode !== 'verified-tls') fail('Refusing: the database must be reached over verified TLS.')
  if (localTest && new URL(url).hostname !== approvedHost) fail('Refusing: --approved-host must match the URL.')

  const owner = postgres(target.url, { max: 1, prepare: false, ssl: target.ssl, connect_timeout: 15, onnotice: () => {} })
  let databaseId
  const password = generatePassword()
  try {
    ;({ databaseId } = await provisionSpikeDatabase(owner, { maxClients }))
    // The runtime connects as orbit_app; only a SCRAM verifier is sent.
    await owner.unsafe(`ALTER ROLE orbit_app WITH LOGIN PASSWORD '${scramSha256Verifier(password)}'`)
  } finally {
    await owner.end({ timeout: 2 })
  }

  // orbit_app's URL: the same host, port and database. Poolers that put the project in the user name
  // (Supabase: postgres.<ref>) get the same suffix (orbit_app.<ref>).
  const runtime = new URL(target.url)
  const user = decodeURIComponent(runtime.username)
  runtime.username = encodeURIComponent(user.includes('.') ? `orbit_app${user.slice(user.indexOf('.'))}` : 'orbit_app')
  runtime.password = password

  // Prove what the hosted runtime will do: reach it as orbit_app, verified, and find this identity.
  const runtimeTarget = localTest ? resolveDatabaseTarget({ url: runtime.href }) : resolveDatabaseTarget({ url: runtime.href, approvedHost, ca })
  if (!runtimeTarget.ok) fail(`Refusing: ${runtimeTarget.reason}.`)
  let opened
  for (let attempt = 0; attempt < 6; attempt++) { // poolers can take a moment to accept a new password
    opened = await openIdentifiedDatabase(runtimeTarget, databaseId, SPIKE_MARKER)
    if (opened.ok) break
    await new Promise((r) => setTimeout(r, 2000))
  }
  if (!opened?.ok) fail(`The runtime role could not verify the database: ${opened?.reason}.`)
  await opened.db.end({ timeout: 2 })

  const settings = {
    ORBIT_ASSISTANT_SPIKE: 'on',
    ORBIT_SPIKE_ISSUER: issuer,
    ORBIT_SPIKE_DATABASE_URL: runtime.href,
    ORBIT_SPIKE_DATABASE_ID: databaseId,
    ...(localTest ? {} : { ORBIT_SPIKE_DATABASE_HOST: approvedHost }),
    ...(ca ? { ORBIT_SPIKE_DATABASE_CA: ca.replace(/\r?\n/g, '\\n') } : {}),
    ...(await freshKeys()),
    ORBIT_SPIKE_LOGIN_SHORTCUT: 'on',
    ORBIT_SPIKE_LOGIN_SHORTCUT_CODE: shortcutCode(),
    ORBIT_SPIKE_PROBE_TOOL: 'off',
  }
  // dotenv format for `netlify env:import`, single-quoted (taken literally: the JSON keys keep their
  // double quotes, the CA its literal \n sequences); readable by the operator only.
  for (const [k, v] of Object.entries(settings)) if (/['\r\n]/.test(String(v))) fail(`Setting ${k} can't be written as a literal value.`)
  const body = Object.entries(settings).map(([k, v]) => `${k}='${v}'`).join('\n') + '\n'
  writeFileSync(out, body, { mode: 0o600, flag: 'wx' })
  return { databaseId, out, names: Object.keys(settings) }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { databaseId, out, names } = await setupHostedDatabase(process.argv.slice(2), process.env)
    console.log(`Provisioned the disposable database (identity ${databaseId}) and verified it as the runtime will.
Wrote ${names.length} settings to ${out} (readable by you only): ${names.join(', ')}.
Nothing secret was printed. Delete that file at teardown.`)
  } catch (e) {
    // Messages are this script's own, or a PostgreSQL error message: never the URL or a password.
    console.error(`setup-hosted-db: ${(e instanceof Error ? e.message : String(e)).replace(/postgres(ql)?:\/\/\S+/g, '<url>')}`)
    process.exitCode = 1
  }
}
