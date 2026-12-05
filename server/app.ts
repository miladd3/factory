// HTTP API, Server-Sent Events and the built UI. node:http only.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { timingSafeEqual } from 'node:crypto'
import * as review from './review.ts'
import * as repos from './repos.ts'
import * as pipeline from './pipeline.ts'
import * as usage from './usage.ts'
import * as queue from './queue.ts'
import { providers } from './agents/index.ts'
import { subscribe } from './events.ts'
import { env } from './env.ts'
import { HttpError } from './repos.ts'
import type { ProviderName, UsageReport } from '../shared/types.ts'

const DIST = resolve(import.meta.dirname, '../web/dist')

type Handler = (p: Record<string, string>, q: URLSearchParams, body: any) => unknown
const routes: [string, RegExp, Handler][] = []
function route(method: string, path: string, h: Handler) {
  routes.push([method, new RegExp('^' + path.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), h])
}
const int = (s: string | null | undefined) => {
  const n = Number(s)
  if (!Number.isInteger(n)) throw new HttpError(400, `expected a number, got ${s}`)
  return n
}

async function usageReport(): Promise<UsageReport> {
  const list: ProviderName[] = ['claude', 'codex']
  const repo = repos.list()[0]
  const cfg = repo ? await repos.config(repo.path) : undefined
  return {
    providers: await Promise.all(list.map(async (p) => {
      const u = usage.utilization(p)
      return {
        provider: p, available: await providers[p].available(), utilization: u?.value, utilizationSource: u?.source,
        resetsAt: usage.resetsAt(p), pausedUntil: usage.pausedUntil(p), ...queue.stats(p),
      }
    })),
    reserveForReview: cfg?.limits.reserve_for_review ?? 85,
    apiKeySpendUsd: usage.apiSpendThisMonth(),
  }
}

// M1 review
route('GET', '/api/reviews', () => review.recent())
route('GET', '/api/branches', (_, q) => review.branches(q.get('repo') ?? ''))
route('POST', '/api/reviews', (_, __, b) => review.openReview({ repo: b.repo, base: b.base, head: b.head }))
route('POST', '/api/reviews/pull', (_, __, b) => review.openPull({ repo: b.repo, number: b.number }))
route('GET', '/api/reviews/:key', (p) => review.getReview(p.key))
route('GET', '/api/reviews/:key/file', (p, q) => review.fileView(p.key, q.get('path') ?? ''))
route('GET', '/api/reviews/:key/hover', (p, q) => review.hover(p.key, q.get('file') ?? '', q.get('symbol') ?? '', q.get('generate') === '1'))
route('PATCH', '/api/reviews/:key/files', (p, _, b) => review.setFile(p.key, b))
route('POST', '/api/reviews/:key/decision', (p, _, b) => review.decide(p.key, b.decision, b.comment))
route('POST', '/api/reviews/:key/retry', (p) => review.retryAi(p.key))
route('GET', '/api/reviews/:key/threads', (p) => review.listThreads(p.key))
route('POST', '/api/reviews/:key/ask', (p, _, b) => review.ask(p.key, b))
route('GET', '/api/reviews/:key/flows', (p) => review.listFlows(p.key))
route('POST', '/api/reviews/:key/flows', (p, _, b) => review.flow(p.key, b.question))

// repos and factory.yaml
route('GET', '/api/repos', () => repos.list())
route('POST', '/api/repos', (_, __, b) => repos.add(b))
route('PATCH', '/api/repos/:id', (p, _, b) => repos.update(int(p.id), b))
route('GET', '/api/repos/:id/config', (p) => repos.readConfig(repos.byId(int(p.id)).path))
route('PUT', '/api/repos/:id/config', (p, _, b) => repos.saveConfig(int(p.id), b))
route('GET', '/api/repos/:id/branches', async (p) => review.branches(repos.byId(int(p.id)).path))

// pipeline
route('GET', '/api/tasks', (_, q) => pipeline.list(q.get('repo') ? int(q.get('repo')) : undefined))
route('POST', '/api/tasks', (_, __, b) => pipeline.create(b))
route('GET', '/api/tasks/:id', (p) => pipeline.detail(int(p.id)))
route('DELETE', '/api/tasks/:id', async (p) => (await pipeline.remove(int(p.id)), { ok: true }))
route('POST', '/api/tasks/:id/start', (p) => pipeline.start(int(p.id)))
route('POST', '/api/tasks/:id/spec', (p, _, b) => pipeline.specDecision(int(p.id), b.decision, b.comment))
route('POST', '/api/tasks/:id/answer', (p, _, b) => pipeline.answer(int(p.id), b.answer))
route('POST', '/api/tasks/:id/retry', (p) => pipeline.retry(int(p.id)))
route('POST', '/api/tasks/:id/merge', (p, _, b) => pipeline.merge(int(p.id), b))
route('GET', '/api/runs/:id/events', (p, q) => pipeline.runEvents(int(p.id), Number(q.get('after') ?? 0)))

route('GET', '/api/usage', () => usageReport())

async function readBody(req: IncomingMessage): Promise<any> {
  let s = ''
  for await (const c of req) s += c
  if (!s) return {}
  try {
    return JSON.parse(s)
  } catch {
    throw new HttpError(400, 'body must be JSON')
  }
}

function send(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(data ?? null))
}

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
}

async function serveStatic(path: string, res: ServerResponse) {
  let file = join(DIST, decodeURIComponent(path))
  if (!file.startsWith(DIST) || !existsSync(file) || path === '/') file = join(DIST, 'index.html')
  if (!existsSync(file)) {
    res.writeHead(404).end('UI not built. Run `npm run build`, or use `npm run dev`.')
    return
  }
  const immutable = file.includes('/assets/')
  res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' })
  res.end(await readFile(file))
}

function events(req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
  res.write(': connected\n\n')
  const off = subscribe((e) => res.write(`data: ${JSON.stringify(e)}\n\n`))
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000)
  req.on('close', () => {
    off()
    clearInterval(ping)
  })
}

function authorized(req: IncomingMessage): boolean {
  if (!env.password) return true
  const [scheme, b64] = (req.headers.authorization ?? '').split(' ')
  if (scheme !== 'Basic' || !b64) return false
  const given = Buffer.from(Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':'))
  const want = Buffer.from(env.password)
  return given.length === want.length && timingSafeEqual(given, want)
}

export function createApp(): Server {
  return createServer(async (req, res) => {
    if (!authorized(req)) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="factory"' }).end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://x')
    if (url.pathname === '/api/events') return events(req, res)
    if (!url.pathname.startsWith('/api/')) return serveStatic(url.pathname, res)
    for (const [method, re, h] of routes) {
      const m = req.method === method && url.pathname.match(re)
      if (!m) continue
      try {
        return send(res, 200, await h(m.groups ?? {}, url.searchParams, await readBody(req)))
      } catch (e) {
        const err = e as Error & { status?: number }
        const status = err instanceof HttpError || typeof err.status === 'number' ? err.status ?? 500 : 500
        if (status >= 500) console.error(`[api] ${req.method} ${url.pathname}:`, err.message)
        return send(res, status, { error: err.message })
      }
    }
    send(res, 404, { error: 'not found' })
  })
}
