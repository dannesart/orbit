// Test-only: serves the BUILT Netlify function (NITRO_PRESET=netlify npx nuxt build,
// .netlify/functions-internal/server/main.mjs) by calling its exported Functions v2 handler with web
// Requests, as Netlify's runtime does. Loopback only. Evidence level: "the Netlify function's handler
// in Node", which is neither the Node server build nor Netlify's hosted runtime.
//   node netlify-handler-host.mjs <port>
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const port = Number(process.argv[2])
const { default: handler } = await import(pathToFileURL(resolve('.netlify/functions-internal/server/main.mjs')).href)
// Netlify refuses synchronous function payloads over 6 MB before the function runs; so does this host.
const PLATFORM_MAX_BODY = 6 * 1024 * 1024

createServer(async (req, res) => {
  // A data listener, not `for await` (leaving that loop early would destroy the socket before the 413).
  const received = await new Promise((done) => {
    const chunks = []
    let size = 0
    const onData = (c) => {
      size += c.length
      if (size <= PLATFORM_MAX_BODY) return void chunks.push(c)
      req.off('data', onData)
      done(null)
    }
    req.on('data', onData)
    req.once('end', () => done(chunks))
  })
  if (!received) { res.writeHead(413, { connection: 'close' }); res.end(); return }
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
  const body = ['GET', 'HEAD'].includes(req.method) || !received.length ? undefined : Buffer.concat(received)
  const response = await handler(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body }), {})
  const out = {}
  response.headers.forEach((v, k) => { if (k !== 'set-cookie') out[k] = v })
  const cookies = response.headers.getSetCookie?.() ?? []
  if (cookies.length) out['set-cookie'] = cookies
  res.writeHead(response.status, out)
  res.end(Buffer.from(await response.arrayBuffer()))
}).listen(port, '127.0.0.1', () => console.log(`Netlify handler host listening on ${port}`))
