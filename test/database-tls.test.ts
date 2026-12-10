// Database TLS (#71): Orbit's PostgreSQL connections verify the server's identity, not only encrypt.
// A local stand-in server speaks PostgreSQL's TLS negotiation (SSLRequest, then a TLS handshake) with
// test-only certificates (test/fixtures/tls), and records whether the client went on to send its startup
// message (which carries the user name): a refused certificate must mean nothing was sent.
import { readFileSync } from 'node:fs'
import { type AddressInfo, type Socket, createServer } from 'node:net'
import { TLSSocket } from 'node:tls'
import { X509Certificate } from 'node:crypto'
import postgres from 'postgres'
import { afterAll, describe, expect, it } from 'vitest'
import { SUPABASE_DATABASE_CA, databaseSsl, isLocalDatabase, verifiedTls } from '../server/db/tls'

const fixture = (name: string) => readFileSync(new URL(`./fixtures/tls/${name}`, import.meta.url), 'utf8')
const TEST_CA = fixture('test-ca.crt')

/** A stand-in PostgreSQL server presenting `cert`; `started` once a client sends its startup message over TLS. */
async function server(cert: string) {
  const state = { handshakes: 0, started: false }
  const sockets = new Set<Socket>()
  const srv = createServer((raw) => {
    sockets.add(raw)
    raw.once('data', () => { // the SSLRequest
      raw.write('S')
      const secure = new TLSSocket(raw, { isServer: true, cert: fixture(`${cert}.crt`), key: fixture(`${cert}.key`) })
      secure.on('secure', () => { state.handshakes++ })
      secure.once('data', () => { // the startup message: refuse the login, as a real server would, and close
        state.started = true
        const fields = Buffer.from('SFATAL\0C28P01\0Mstand-in server: no logins here\0\0')
        const message = Buffer.alloc(5 + fields.length)
        message.write('E', 0)
        message.writeInt32BE(4 + fields.length, 1)
        fields.copy(message, 5)
        secure.end(message)
      })
      secure.on('error', () => raw.destroy())
    })
    raw.on('error', () => {})
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as AddressInfo).port
  return { state, port, close: () => new Promise<void>((r) => { for (const s of sockets) s.destroy(); srv.close(() => r()) }) }
}
const servers: { close: () => Promise<void> }[] = []
afterAll(async () => { for (const s of servers) await s.close() })

/** Connects as postgres.js would for Orbit, to `host` (resolved to the stand-in), and reports what happened. */
type Ssl = postgres.Options<Record<string, never>>['ssl']
async function connect(cert: string, ssl: Ssl, { host = 'localhost', query = '' } = {}) {
  const s = await server(cert)
  servers.push(s)
  // `socket` is a postgres.js option its type declarations leave out (src/connection.js: options.socket).
  const sql = postgres(`postgres://orbit_app:not-a-real-password@${host}:${s.port}/postgres${query}`, {
    ssl, max: 1, connect_timeout: 5, idle_timeout: 1, onnotice: () => {},
    // "db.example.test" etc. aren't real: send every connection to the stand-in, keeping the name for TLS.
    socket: async () => {
      const net = await import('node:net')
      const socket = net.connect({ host: '127.0.0.1', port: s.port })
      ;(socket as unknown as { host: string }).host = host
      return socket
    },
  } as postgres.Options<Record<string, never>>)
  const error = await sql`SELECT 1`.then(() => null, (e: { code?: string }) => e)
  await sql.end({ timeout: 1 }).catch(() => {})
  return { error, code: error?.code ?? null, started: s.state.started }
}

describe('verified TLS (chain and hostname)', () => {
  it('accepts a server whose certificate chains to a trusted root and names the host', async () => {
    const r = await connect('localhost', verifiedTls([TEST_CA]))
    expect(r.started).toBe(true) // the TLS handshake succeeded; the client went on to start up
    expect(r.code).toBe('28P01') // and reached the server's own login refusal
  })

  it('refuses a certificate from an untrusted root, before sending anything', async () => {
    const r = await connect('untrusted-localhost', verifiedTls([TEST_CA]))
    expect(r.code).toMatch(/SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT/)
    expect(r.started).toBe(false)
  })

  it('refuses a trusted certificate for another host name, before sending anything', async () => {
    const r = await connect('wrong-host', verifiedTls([TEST_CA]))
    expect(r.code).toBe('ERR_TLS_CERT_ALTNAME_INVALID')
    expect(r.started).toBe(false)
    // …and the same certificate is fine for the name it was issued to.
    expect((await connect('wrong-host', verifiedTls([TEST_CA]), { host: 'db.example.test' })).started).toBe(true)
  })

  it('trusts only Supabase’s roots for a hosted database: a certificate from any other CA is refused', async () => {
    const hosted = databaseSsl('postgres://orbit_app.ref:secret@db.example.test:6543/postgres')
    const r = await connect('wrong-host', hosted, { host: 'db.example.test' }) // right name, wrong CA
    expect(r.code).toMatch(/SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT/)
    expect(r.started).toBe(false)
  })

  it('can’t be weakened by the connection URL: sslmode in it doesn’t override verification', async () => {
    for (const query of ['?sslmode=require', '?sslmode=disable', '?sslmode=no-verify', '?sslrootcert=system']) {
      const r = await connect('untrusted-localhost', verifiedTls([TEST_CA]), { query })
      expect(r.started, query).toBe(false)
    }
  })

  it('(why this changed) the previous setting, ssl: "require", accepted an untrusted certificate and sent the startup', async () => {
    const r = await connect('untrusted-localhost', 'require')
    expect(r.started).toBe(true)
  })
})

describe('which connections get which TLS', () => {
  it('uses no TLS only for a database on this machine', () => {
    for (const url of ['postgres://u:p@localhost:5432/db', 'postgres://u:p@127.0.0.1:54322/postgres', 'postgres://u:p@[::1]:5432/db', 'postgres://LOCALHOST/db']) {
      expect(isLocalDatabase(url), url).toBe(true)
      expect(databaseSsl(url), url).toBe(false)
    }
    for (const url of ['postgres://u:p@aws-0-eu-west-1.pooler.supabase.com:6543/postgres', 'postgres://u:p@localhost.evil.example/db', 'postgres://u:p@127.0.0.1.nip.io/db', 'not a url']) {
      expect(isLocalDatabase(url), url).toBe(false)
      expect(databaseSsl(url), url).toEqual({ ca: [...SUPABASE_DATABASE_CA], rejectUnauthorized: true })
    }
  })

  it('trusts exactly Supabase’s published database roots (2021, and its 2025 re-issue)', () => {
    const roots = SUPABASE_DATABASE_CA.map((pem) => new X509Certificate(pem))
    expect(roots.map((c) => c.fingerprint256)).toEqual([
      '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA',
      '5F:9B:77:95:1A:7A:A1:30:3F:9B:58:EE:A9:BF:A8:9E:35:8C:FD:C1:5F:97:86:FF:10:D4:93:0A:72:2C:9A:E2',
    ])
    for (const c of roots) {
      expect(c.ca).toBe(true)
      expect(c.subject).toContain('CN=Supabase Root 2021 CA')
      expect(c.verify(c.publicKey)).toBe(true) // self-signed roots
    }
  })
})
