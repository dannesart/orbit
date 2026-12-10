// EXPERIMENTAL (A1.2b spike, never merged): a hosted disposable database is reached only over TLS with
// the certificate chain AND host name verified, at exactly the approved host. Proven here against real
// TLS: a throwaway CA and server certificates made with OpenSSL for this run, and a TLS terminator that
// answers PostgreSQL's SSLRequest in front of the disposable PGlite database. Loopback only.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type Server, connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TLSSocket } from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spikeEnv, startIsolatedDatabase } from '../../scripts/spike/isolated-db.mjs'
import { openIdentifiedDatabase, resolveDatabaseTarget } from '../../server/spike/database'
import { SPIKE_MARKER } from '../../server/spike/schema'
import { startOrbit } from './harness'

/** OpenSSL on PATH, or the one Git for Windows ships next to itself (found from git's own location). */
function openssl() {
  const bundled: string[] = []
  try {
    const core = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim() // <git>/mingw64/libexec/git-core
    bundled.push(join(core, '..', '..', 'bin', 'openssl.exe'), join(core, '..', '..', '..', 'usr', 'bin', 'openssl.exe'))
  } catch { /* no git */ }
  for (const candidate of ['openssl', ...bundled]) {
    try {
      execFileSync(candidate, ['version'], { stdio: 'ignore' })
      return candidate
    } catch { /* next */ }
  }
  throw new Error('OpenSSL is needed to make this test\'s throwaway certificates (Git for Windows ships it).')
}

/** A throwaway CA, and certificates it signs for `localhost` (right) and `other.test` (wrong name). */
function makeCertificates(dir: string) {
  const bin = openssl()
  const run = (...args: string[]) => execFileSync(bin, args, { cwd: dir, stdio: 'pipe' })
  run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '1', '-subj', '/CN=Spike test CA')
  for (const [name, san] of [['right', 'DNS:localhost'], ['wrong', 'DNS:other.test']] as const) {
    writeFileSync(join(dir, `${name}.ext`), `subjectAltName=${san}\n`)
    run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${san.slice(4)}`)
    run('x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${name}.pem`, '-days', '1', '-extfile', `${name}.ext`)
  }
  const read = (f: string) => readFileSync(join(dir, f), 'utf8')
  return { ca: read('ca.pem'), right: { key: read('right.key'), cert: read('right.pem') }, wrong: { key: read('wrong.key'), cert: read('wrong.pem') } }
}

/** Answers PostgreSQL's SSLRequest with 'S', then terminates TLS and forwards to the plain database. */
async function startTlsTerminator(upstreamPort: number, identity: { key: string; cert: string }) {
  const server: Server = createServer((socket) => {
    socket.once('data', (first: Buffer) => {
      if (first.length !== 8 || first.readInt32BE(4) !== 80877103) return void socket.destroy() // only TLS clients
      socket.write('S')
      const secure = new TLSSocket(socket, { isServer: true, ...identity })
      const upstream = connect(upstreamPort, '127.0.0.1')
      secure.pipe(upstream).pipe(secure)
      const close = () => { secure.destroy(); upstream.destroy() }
      secure.on('error', close)
      upstream.on('error', close)
    })
    socket.on('error', () => {})
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { port: (server.address() as { port: number }).port, close: () => new Promise<void>((resolve) => server.close(() => resolve())) }
}

describe('verified TLS to the approved database host', () => {
  let dir: string
  let certs: ReturnType<typeof makeCertificates>
  let db: Awaited<ReturnType<typeof startIsolatedDatabase>>
  let right: Awaited<ReturnType<typeof startTlsTerminator>>
  let wrong: Awaited<ReturnType<typeof startTlsTerminator>>
  const via = (port: number) => `postgres://postgres:postgres@localhost:${port}/postgres`

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'orbit-spike-tls-'))
    certs = makeCertificates(dir)
    db = await startIsolatedDatabase()
    right = await startTlsTerminator(db.port, certs.right)
    wrong = await startTlsTerminator(db.port, certs.wrong)
  }, 120_000)
  afterAll(async () => {
    await Promise.all([right?.close(), wrong?.close()])
    await db?.close()
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  })

  const open = async (url: string, { ca, id = db.databaseId }: { ca?: string; id?: string } = {}) => {
    const target = resolveDatabaseTarget({ url, approvedHost: 'localhost', ca })
    if (!target.ok) throw new Error(target.reason)
    expect(target.mode).toBe('verified-tls')
    const opened = await openIdentifiedDatabase(target, id, SPIKE_MARKER)
    if (opened.ok) await opened.db.end({ timeout: 1 })
    return opened
  }

  it('connects when the chain verifies against the given CA and the name matches the approved host', async () => {
    expect(await open(via(right.port), { ca: certs.ca })).toMatchObject({ ok: true })
  })

  it('refuses a certificate it can\'t verify (an unknown CA: the system\'s roots don\'t include it)', async () => {
    const opened = await open(via(right.port))
    expect(opened.ok).toBe(false)
    expect(!opened.ok && opened.reason).toMatch(/TLS certificate could not be verified \((SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_GET_ISSUER_CERT_LOCALLY)\)/)
  })

  it('refuses a valid certificate for another host name', async () => {
    const opened = await open(via(wrong.port), { ca: certs.ca })
    expect(opened.ok).toBe(false)
    expect(!opened.ok && opened.reason).toMatch(/TLS certificate could not be verified \(ERR_TLS_CERT_ALTNAME_INVALID\)/)
  })

  it('refuses a verified connection to a database without the approved identity', async () => {
    const opened = await open(via(right.port), { ca: certs.ca, id: '00000000-0000-4000-8000-000000000000' })
    expect(opened).toMatchObject({ ok: false, reason: 'not the approved database (its identity was not found)' })
  })

  it('refuses a server that doesn\'t offer TLS at the approved host', async () => {
    const opened = await open(`postgres://postgres:postgres@localhost:${db.port}/postgres`, { ca: certs.ca })
    expect(opened.ok).toBe(false)
    expect(!opened.ok && opened.reason).toMatch(/unreachable, or its TLS certificate could not be verified/)
  })

  it('serves from a spike process only with the CA given in its settings (as a single-line value)', async () => {
    const base = await spikeEnv({ databaseUrl: via(right.port), databaseId: db.databaseId, issuer: 'http://127.0.0.1:1' })
    const env = { ...base, ORBIT_SPIKE_DATABASE_HOST: 'localhost' }
    for (const [ca, status] of [[certs.ca.replace(/\r?\n/g, '\\n'), 200], ['', 404]] as const) {
      const p = await startOrbit('node', { ...env, ORBIT_SPIKE_DATABASE_CA: ca })
      try {
        expect((await fetch(`${p.base}/.well-known/oauth-protected-resource/mcp`)).status).toBe(status)
        if (status === 404) expect(p.logs.join('')).toMatch(/experimental endpoints disabled: isolated database unreachable, or its TLS certificate could not be verified/)
      } finally {
        await p.stop()
      }
    }
  }, 60_000)
})
