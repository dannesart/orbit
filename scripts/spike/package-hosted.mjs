// EXPERIMENTAL (A1.2b spike, never merged): prepares the hosted experiment's deployment artifact from the
// built Netlify function (NITRO_PRESET=netlify npx nuxt build), containing only what the experiment needs:
//   .spike-artifact/functions/server/**   the built function (Orbit's Netlify server bundle; with the
//                                         spike on it answers only the allowlisted routes), no source maps
//   .spike-artifact/publish/robots.txt    the only static file: "Disallow: /"
//   .spike-artifact/MANIFEST.json         commit, every file with size and SHA-256, and the checks run
// No static assets, .env files, keys, repository metadata or local configuration. Settings (secrets
// included) are never part of the artifact: they are imported into the site separately.
//   node scripts/spike/package-hosted.mjs [--allow-dirty]   (--allow-dirty: tests only; recorded)
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = fileURLToPath(new URL('../..', import.meta.url))
const SOURCE = join(repo, '.netlify', 'functions-internal', 'server')
const OUT = join(repo, '.spike-artifact')

/** Files that must never ship, by name. */
const FORBIDDEN_NAME = /(^|[\\/])(\.env[^\\/]*|\.npmrc|\.netrc|\.git([\\/]|$)|\.netlify[\\/]state\.json|id_rsa[^\\/]*|[^\\/]+\.(pem|key|p12|pfx|crt|map))$/i
/** Credential-shaped content: a URL carrying a password, or one of Orbit's settings assigned a value. */
const URL_WITH_PASSWORD = /\b(postgres(?:ql)?|mysql|redis|amqp|mongodb(?:\+srv)?):\/\/[^\s/:@'"`]+:[^\s/@'"`]{6,}@/g
const ASSIGNED_SETTING = /\b(NUXT_DATABASE_URL|MIGRATION_DATABASE_URL|NUXT_SUPABASE_KEY|NUXT_SUPABASE_URL|ORBIT_SPIKE_[A-Z_]+)\s*[=:]\s*['"`][^'"`\s]{8,}/g

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)])

export function packageHosted({ allowDirty = false } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
  const dirty = git('status', '--porcelain', '--untracked-files=no') !== ''
  if (dirty && !allowDirty) throw new Error('Commit first: the artifact must come from a committed state.')
  if (!existsSync(join(SOURCE, 'server.mjs'))) throw new Error('Build the Netlify function first: NITRO_PRESET=netlify npx nuxt build')

  rmSync(OUT, { recursive: true, force: true })
  const functions = join(OUT, 'functions', 'server')
  // dereference: Nitro links duplicate package versions; the artifact holds real copies instead.
  cpSync(SOURCE, functions, { recursive: true, dereference: true, filter: (src) => !src.endsWith('.map') })
  mkdirSync(join(OUT, 'publish'), { recursive: true })
  writeFileSync(join(OUT, 'publish', 'robots.txt'), 'User-agent: *\nDisallow: /\n')

  const files = walk(OUT).map((path) => relative(OUT, path).split(sep).join('/'))
  const problems = []
  for (const file of files) {
    if (FORBIDDEN_NAME.test(file)) problems.push(`forbidden file: ${file}`)
    if (!file.startsWith('functions/server/') && file !== 'publish/robots.txt') problems.push(`unexpected file: ${file}`)
  }
  const contentHits = {}
  for (const file of files.filter((f) => /\.(m?js|cjs|json|txt|html)$/.test(f))) {
    const text = readFileSync(join(OUT, file), 'utf8')
    const hits = (text.match(URL_WITH_PASSWORD)?.length ?? 0) + (text.match(ASSIGNED_SETTING)?.length ?? 0)
    if (hits) contentHits[file] = hits // the file and a count only: never the content
  }
  for (const [file, n] of Object.entries(contentHits)) problems.push(`credential-shaped content (${n}) in ${file}`)
  // Orbit's own runtime settings must be baked in empty (they're set at runtime, never at build).
  const baked = files.filter((f) => f.endsWith('.mjs')).flatMap((f) => readFileSync(join(OUT, f), 'utf8').match(/"(databaseUrl|supabaseUrl|supabaseKey)":"[^"]+"/g) ?? [])
  if (baked.length) problems.push(`Orbit runtime settings baked into the build: ${baked.map((b) => b.split('"')[1]).join(', ')}`)
  if (problems.length) {
    rmSync(OUT, { recursive: true, force: true })
    throw new Error(`Artifact refused:\n- ${problems.join('\n- ')}`)
  }

  const entries = files.sort().map((file) => {
    const data = readFileSync(join(OUT, file))
    return { path: file, size: statSync(join(OUT, file)).size, sha256: createHash('sha256').update(data).digest('hex') }
  })
  const manifest = {
    experiment: 'A1.2b assistant connection spike (never merged)',
    commit: git('rev-parse', 'HEAD'),
    dirty,
    createdAt: new Date().toISOString(),
    deploy: 'netlify deploy --prod --no-build --dir .spike-artifact/publish --functions .spike-artifact/functions',
    checks: [dirty ? 'NOT from a committed state (test only)' : 'committed state', 'no source maps', 'no forbidden file names (.env*, .npmrc, .git, keys, certificates)', 'no credential-shaped content', 'Orbit runtime settings empty', 'only the function and robots.txt'],
    packages: readdirSync(join(functions, 'node_modules')).sort(),
    totals: { files: entries.length, bytes: entries.reduce((n, e) => n + e.size, 0) },
    files: entries,
  }
  writeFileSync(join(OUT, 'MANIFEST.json'), JSON.stringify(manifest, null, 2) + '\n')
  return { out: OUT, manifest }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { out, manifest } = packageHosted({ allowDirty: process.argv.includes('--allow-dirty') })
    console.log(`Artifact at ${out}: ${manifest.totals.files} files, ${(manifest.totals.bytes / 1e6).toFixed(1)} MB, commit ${manifest.commit}${manifest.dirty ? ' (DIRTY: not for deployment)' : ''}.`)
    console.log(`Checks passed: ${manifest.checks.join('; ')}.`)
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    process.exitCode = 1
  }
}
