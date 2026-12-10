// EXPERIMENTAL (A1.2b spike, never merged): serves the BUILT Netlify function (Nitro's netlify preset,
// .netlify/functions-internal/server/main.mjs) by calling its exported Functions v2 handler with
// web-standard Requests, as Netlify's runtime does. Evidence level: "the Netlify function's handler
// in Node", which is neither the Node server build nor Netlify's hosted runtime.
//   node scripts/spike/netlify-handler-host.mjs <port>
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const port = Number(process.argv[2] ?? 3990)
const entry = pathToFileURL(resolve('.netlify/functions-internal/server/main.mjs')).href
const { default: handler } = await import(entry)

createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = chunks.length ? Buffer.concat(chunks) : undefined
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
  const request = new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body })
  const response = await handler(request, {})
  const out = {}
  response.headers.forEach((v, k) => { if (k !== 'set-cookie') out[k] = v })
  const cookies = response.headers.getSetCookie?.() ?? []
  if (cookies.length) out['set-cookie'] = cookies
  res.writeHead(response.status, out)
  res.end(Buffer.from(await response.arrayBuffer()))
}).listen(port, '127.0.0.1', () => console.log(`Netlify handler host listening on ${port}`))
