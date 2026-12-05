// HTTP API + static UI. node:http only.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import * as review from './review.ts'
import * as db from './db.ts'
import { queueStats } from './agent.ts'

const PORT = Number(process.env.PORT ?? 4317)
const HOST = process.env.HOST ?? '127.0.0.1'
const PASSWORD = process.env.FACTORY_PASSWORD // optional single password (SPEC §3)
const DIST = resolve(import.meta.dirname, '../web/dist')

type Handler = (p: Record<string, string>, q: URLSearchParams, body: any) => unknown
const routes: [string, RegExp, Handler][] = []
function route(method: string, path: string, h: Handler) {
  routes.push([method, new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h])
}

route('GET', '/api/recent', () => db.recent())
route('GET', '/api/queue', () => queueStats())
route('GET', '/api/branches', (_, q) => review.branches(q.get('repo') ?? ''))
route('POST', '/api/reviews', (_, __, b) => review.openReview({ repo: b.repo, base: b.base, head: b.head }))
route('GET', '/api/reviews/:key', (p) => review.getReview(p.key))
route('GET', '/api/reviews/:key/file', (p, q) => review.fileView(p.key, q.get('path') ?? ''))
route('GET', '/api/reviews/:key/hover', (p, q) =>
  review.hover(p.key, q.get('file') ?? '', q.get('symbol') ?? '', q.get('generate') === '1'))
route('PATCH', '/api/reviews/:key/files', (p, _, b) => review.setFile(p.key, b.path, b))
route('POST', '/api/reviews/:key/decision', (p, _, b) => review.decide(p.key, b.decision))
route('POST', '/api/reviews/:key/retry', (p) => review.retryAi(p.key))
route('GET', '/api/reviews/:key/threads', (p) => review.listThreads(p.key))
route('POST', '/api/reviews/:key/ask', (p, _, b) => review.ask(p.key, b))
route('GET', '/api/reviews/:key/flows', (p) => review.listFlows(p.key))
route('POST', '/api/reviews/:key/flows', (p, _, b) => review.flow(p.key, b.question))

async function readBody(req: IncomingMessage): Promise<any> {
  let s = ''
  for await (const c of req) s += c
  return s ? JSON.parse(s) : {}
}

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(data ?? null))
}

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' }

async function serveStatic(path: string, res: ServerResponse) {
  let file = join(DIST, path)
  if (!file.startsWith(DIST) || !existsSync(file) || path === '/') file = join(DIST, 'index.html')
  if (!existsSync(file)) {
    res.writeHead(404).end('UI not built. Run `npm run build`, or use `npm run dev`.')
    return
  }
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
  res.end(await readFile(file))
}

createServer(async (req, res) => {
  if (PASSWORD) {
    const [, b64] = (req.headers.authorization ?? '').split(' ')
    if (Buffer.from(b64 ?? '', 'base64').toString().split(':').slice(1).join(':') !== PASSWORD) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="factory"' }).end()
      return
    }
  }
  const url = new URL(req.url ?? '/', 'http://x')
  if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res)
  for (const [method, re, h] of routes) {
    const m = req.method === method && url.pathname.match(re)
    if (!m) continue
    try {
      return send(res, 200, await h(m.groups ?? {}, url.searchParams, await readBody(req)))
    } catch (e) {
      const err = e as Error & { status?: number }
      console.error(`[api] ${req.method} ${url.pathname}:`, err.message)
      return send(res, err.status ?? 500, { error: err.message })
    }
  }
  send(res, 404, { error: 'not found' })
}).listen(PORT, HOST, () => console.log(`factory server on http://${HOST}:${PORT}`))
