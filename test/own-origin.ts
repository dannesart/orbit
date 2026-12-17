// A test server's own address, said explicitly: a production build trusts only configured origins
// (server/utils/request-origin.ts), so each HTTP suite picks its port and configures that origin.
import { createServer } from 'node:net'

export async function ownOrigin(): Promise<{ port: number, env: Record<string, string> }> {
  const port = await new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
  return { port, env: { NUXT_TRUSTED_ORIGINS: `http://127.0.0.1:${port}` } }
}
