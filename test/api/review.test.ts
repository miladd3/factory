// M1 review API against a real server process, the fake claude CLI and the fake GitHub.
import { test, after } from 'node:test'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { addOrigin, git, makeShop, startServer, waitFor, type TestServer } from '../helpers.ts'
import { startFakeGitHub } from '../fakes/fake-github.ts'
import type { Review, FileView, HoverInfo, AskThread, Flow } from '../../shared/types.ts'

const servers: TestServer[] = []
after(() => Promise.all(servers.map((s) => s.stop())))

async function server(env: Record<string, string> = {}) {
  const s = await startServer(env)
  servers.push(s)
  return s
}

test('branch review: classes, AI flag, file view, hover, ask, flow, approve gate', async () => {
  const s = await server()
  const repo = makeShop()
  let r = await s.api<Review>('POST', '/api/reviews', { repo, base: 'main', head: 'factory/retry-charges' })
  const cls = (p: string) => r.files.find((f) => f.path === p)!
  assert.equal(cls('src/billing/charge.ts').class, 'important')
  assert.equal(cls('src/billing/charge.ts').classSource, 'rule')
  assert.equal(cls('src/billing/__tests__/charge.test.ts').class, 'boring')
  assert.equal(r.gate, 'important_only')

  // The overview pass flags the payment type as risky: boring by default → important by AI.
  r = await waitFor(async () => {
    const x = await s.api<Review>('GET', `/api/reviews/${r.key}`)
    return x.aiStatus === 'done' && x.labelsStatus === 'done' && x
  })
  assert.equal(cls('src/types/payment.ts').class, 'important')
  assert.equal(cls('src/types/payment.ts').classSource, 'ai')
  assert.equal(cls('src/types/payment.ts').aiReason, 'changes a public payment type')
  assert.ok(r.overview?.overall)

  // Human override wins.
  r = await s.api<Review>('PATCH', `/api/reviews/${r.key}/files`, { path: 'src/types/payment.ts', override: 'boring' })
  assert.equal(cls('src/types/payment.ts').class, 'boring')
  assert.equal(cls('src/types/payment.ts').classSource, 'human')

  const fv = await s.api<FileView>('GET', `/api/reviews/${r.key}/file?path=src/billing/charge.ts`)
  assert.ok(fv.addedLines.length > 5)
  assert.equal(fv.symbols.find((x) => x.name === 'chargeCard')?.change, 'changed')
  assert.ok(fv.knownSymbols.includes('shouldRetry'))

  // Label from the separate pass, cached; and an on-demand label for an unchanged symbol.
  const h = await s.api<HoverInfo>('GET', `/api/reviews/${r.key}/hover?file=src/billing/charge.ts&symbol=chargeCard`)
  assert.equal(h.label?.source, 'pass')
  assert.equal(h.label?.word, 'does')
  const before = await s.api<HoverInfo>('GET', `/api/reviews/${r.key}/hover?file=src/billing/stripe.ts&symbol=GatewayError`)
  assert.equal(before.label, undefined)
  const gen = await s.api<HoverInfo>('GET', `/api/reviews/${r.key}/hover?file=src/billing/stripe.ts&symbol=GatewayError&generate=1`)
  assert.equal(gen.label?.source, 'on_demand')
  assert.equal(gen.change, 'used')

  // Ask: saved as a note; the follow-up resumes the same agent session.
  let t = await s.api<AskThread>('POST', `/api/reviews/${r.key}/ask`, { file: 'src/billing/charge.ts', symbol: 'chargeCard', question: 'Why 3 retries?' })
  assert.equal(t.messages.length, 2)
  assert.match(t.messages[1].text, /retries/)
  t = await s.api<AskThread>('POST', `/api/reviews/${r.key}/ask`, { threadId: t.id, file: 'src/billing/charge.ts', symbol: 'chargeCard', question: 'And 5?' })
  assert.equal(t.messages.length, 4)
  const asks = s.calls().filter((c) => c.kind === 'ask')
  assert.equal(asks[1].resume, asks[0].session)
  assert.match(asks[0].prompt, /Callers:\n- src\/checkout\/checkout.ts/)
  assert.equal((await s.api<AskThread[]>('GET', `/api/reviews/${r.key}/threads`)).length, 1)

  // Flow: three real steps verified, the made-up refund step flagged.
  const f = await s.api<Flow>('POST', `/api/reviews/${r.key}/flows`, { question: 'What runs on checkout submit?' })
  assert.deepEqual(f.steps.map((x) => x.verified), [true, true, true, false])
  assert.match(f.steps[3].note!, /refundCharge/)

  // Approve needs every important file reviewed.
  const blocked = await s.raw('POST', `/api/reviews/${r.key}/decision`, { decision: 'approved' })
  assert.equal(blocked.status, 400)
  for (const file of r.files.filter((x) => x.class === 'important')) await s.api('PATCH', `/api/reviews/${r.key}/files`, { path: file.path, reviewed: true })
  r = await s.api<Review>('POST', `/api/reviews/${r.key}/decision`, { decision: 'approved' })
  assert.equal(r.approval?.decision, 'approved')
})

test('reviews survive a server restart', async () => {
  const s = await server()
  const repo = makeShop()
  const r = await s.api<Review>('POST', '/api/reviews', { repo, base: 'main', head: 'factory/retry-charges' })
  await s.api('PATCH', `/api/reviews/${r.key}/files`, { path: 'src/billing/charge.ts', reviewed: true })
  await s.stop()
  const s2 = await server({ FACTORY_DATA_DIR: s.dataDir })
  const again = await s2.api<Review>('GET', `/api/reviews/${r.key}`)
  assert.equal(again.files.find((f) => f.path === 'src/billing/charge.ts')?.reviewed, true)
})

test('gates.code_review: all requires every changed file to be reviewed', async () => {
  const s = await server()
  const repo = makeShop()
  // The config is read from the repo's working tree (an uncommitted edit counts).
  const file = `${repo}/factory.yaml`
  writeFileSync(file, readFileSync(file, 'utf8').replace('code_review: important_only', 'code_review: all'))
  const r = await s.api<Review>('POST', '/api/reviews', { repo, base: 'main', head: 'factory/retry-charges' })
  assert.equal(r.gate, 'all')
  const res = await s.raw('POST', `/api/reviews/${r.key}/decision`, { decision: 'approved' })
  assert.match(res.body.error, /charge\.test\.ts/)
})

test('bad input is rejected with 400, not 500', async () => {
  const s = await server()
  assert.equal((await s.raw('POST', '/api/reviews', { repo: '/nope', head: 'x' })).status, 400)
  const repo = makeShop()
  assert.equal((await s.raw('POST', '/api/reviews', { repo, head: 'no-such-branch' })).status, 400)
  assert.equal((await s.raw('GET', '/api/reviews/deadbeef')).status, 404)
})

test('GitHub PR review through the GitHost interface (fake GitHub)', async () => {
  const repo = makeShop()
  const bare = addOrigin(repo)
  git(repo, 'push', '-q', 'origin', 'main', 'factory/retry-charges')
  const gh = await startFakeGitHub({ repos: { 'me/shop': bare }, token: 'test-token' })
  after(() => gh.close())
  gh.addPull('me/shop', { title: 'Retry charges', head: 'factory/retry-charges', base: 'main' })
  const s = await server({ FACTORY_GITHUB_API: gh.url, GITHUB_TOKEN: 'test-token' })

  const noSlug = await s.raw('POST', '/api/reviews/pull', { repo, number: 1 })
  assert.equal(noSlug.status, 400)
  const [repoRow] = await s.api('GET', '/api/repos')
  await s.api('PATCH', `/api/repos/${repoRow.id}`, { github: 'me/shop' })

  const r = await s.api<Review>('POST', '/api/reviews/pull', { repo, number: 1 })
  assert.equal(r.pr?.number, 1)
  assert.equal(r.headSha, git(repo, 'rev-parse', 'factory/retry-charges'))
  assert.ok(r.files.some((f) => f.path === 'src/billing/retry.ts'))
  assert.ok(gh.requests.every((q) => q.auth === 'Bearer test-token'))
  assert.equal((await s.raw('POST', '/api/reviews/pull', { repo, number: 99 })).status, 404)
})
