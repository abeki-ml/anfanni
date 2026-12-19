// A small stand-in for Vercel, for the browser tests: it serves the BUILT website (dist-e2e) and applies the "rewrites" of frontend/vercel.json,
// in order, exactly as Vercel does: a file that exists is served; otherwise the first matching rewrite wins. The backend address in the
// rewrite (Render) is swapped for the test backend, so the test really exercises vercel.json (and fails if the rule is wrong or missing).
//   node e2e/vercel-like-server.mjs            -> http://localhost:5190, forwards /api to E2E_PROXY_TARGET (default http://localhost:8100)

import { createServer, request } from 'node:http'
import { existsSync, readFileSync, statSync, createReadStream } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const root = join(here, '..', 'dist-e2e')
const config = JSON.parse(readFileSync(join(here, '..', 'vercel.json'), 'utf8'))
const target = new URL(process.env.E2E_PROXY_TARGET ?? 'http://localhost:8100')
const port = Number(process.env.E2E_PORT ?? 5190)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' }

// Only the two kinds of rule vercel.json uses are understood; anything else stops the server, so a new kind of rule is never silently ignored.
function matcher(source) {
  if (source === '/api/:path*') return /^\/api\/(.*)$/
  if (source === '/(.*)') return /^\/(.*)$/
  throw new Error(`vercel-like-server does not understand the rewrite source ${source}`)
}
const rewrites = config.rewrites.map((rule) => ({ ...rule, regex: matcher(rule.source) }))

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  const file = normalize(join(root, decodeURIComponent(url.pathname)))
  if (file.startsWith(root) && existsSync(file) && statSync(file).isFile()) {
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    return createReadStream(file).pipe(res)
  }
  for (const rule of rewrites) {
    const match = url.pathname.match(rule.regex)
    if (!match) continue
    if (rule.destination.startsWith('http')) {
      const destination = new URL(rule.destination.replace(':path*', match[1]))
      const upstream = request(
        { hostname: target.hostname, port: target.port, path: destination.pathname + url.search, method: req.method, headers: { ...req.headers, host: target.host, 'x-forwarded-for': req.socket.remoteAddress ?? '' } },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers)
          answer.pipe(res)
        },
      )
      upstream.on('error', () => {
        res.writeHead(502, { 'content-type': 'text/html' })
        res.end('<h1>502 Bad gateway</h1>')
      })
      return req.pipe(upstream)
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    return createReadStream(join(root, rule.destination)).pipe(res)
  }
  res.writeHead(404).end('Not found')
})
server.listen(port, () => console.log(`vercel-like server on http://localhost:${port}`))
