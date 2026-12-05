#!/usr/bin/env node
// Fake `codex app-server` for tests: the JSON-RPC protocol from docs/notes/codex-app-server-protocol.md.
// Answers come from fake-claude.ts (same FAKE_AGENT_DIR script), so one test script drives both providers.
// FAKE_CODEX_LOGGED_OUT=1 makes account/read report no account.
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log('codex-cli 0.0.0-fake')
  process.exit(0)
}
if (args[0] !== 'app-server') process.exit(2)

const send = (m: unknown) => process.stdout.write(JSON.stringify(m) + '\n')
const resumed = new Set<string>()
let limited = false

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  const msg = JSON.parse(line)
  const { id, method, params } = msg
  if (method === 'initialize') return send({ id, result: { userAgent: 'fake', codexHome: '/tmp', platformFamily: 'unix', platformOs: 'linux' } })
  if (method === 'initialized') return
  if (method === 'account/read') return send({ id, result: process.env.FAKE_CODEX_LOGGED_OUT ? { account: null, requiresOpenaiAuth: true } : { account: { type: 'chatgpt', email: 'x', planType: 'plus' }, requiresOpenaiAuth: true } })
  if (method === 'account/rateLimits/read') {
    return send({ id, result: { rateLimits: { primary: { usedPercent: limited ? 100 : 10, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 2 }, secondary: null, rateLimitReachedType: limited ? 'rate_limit_reached' : null } } })
  }
  if (method === 'thread/start') {
    const tid = randomUUID()
    send({ id, result: { thread: { id: tid, status: { type: 'idle' } }, sandbox: params.sandbox, approvalPolicy: params.approvalPolicy } })
    return send({ method: 'thread/started', params: { thread: { id: tid } } })
  }
  if (method === 'thread/resume') {
    resumed.add(params.threadId)
    return send({ id, result: { thread: { id: params.threadId } } })
  }
  if (method === 'turn/start') {
    const turnId = randomUUID()
    const threadId = params.threadId
    send({ id, result: { turn: { id: turnId, status: 'inProgress', items: [] } } })
    // An approval request despite approvalPolicy=never: the client must answer it.
    send({ id: 900, method: 'item/commandExecution/requestApproval', params: { threadId, turnId, itemId: 'x', command: 'rm -rf /' } })
    const fakeArgs = ['-p']
    if (params.outputSchema) fakeArgs.push('--json-schema', JSON.stringify(params.outputSchema))
    if (resumed.has(threadId)) fakeArgs.push('--resume', threadId)
    const r = spawnSync(process.execPath, [join(import.meta.dirname, 'fake-claude.ts'), ...fakeArgs], {
      input: params.input?.[0]?.text ?? '', env: { ...process.env, FAKE_PROVIDER: 'codex' }, encoding: 'utf8', cwd: process.cwd(),
    })
    const events = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l))
    const result = events.find((e) => e.type === 'result')
    if (!result || result.is_error) {
      limited = !!result
      send({ method: 'error', params: { threadId, turnId, willRetry: false, error: { message: result?.result ?? 'fake failure' } } })
      return send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'failed',
        error: { message: result ? "You've hit your usage limit." : 'fake failure', codexErrorInfo: result ? 'usageLimitExceeded' : 'other' } } } })
    }
    send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'commandExecution', command: 'ls' } } })
    send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', id: 'm1', text: result.result, phase: 'final_answer' } } })
    send({ method: 'thread/tokenUsage/updated', params: { threadId, turnId, tokenUsage: { total: { totalTokens: 321 } } } })
    send({ method: 'account/rateLimits/updated', params: { rateLimits: { primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3600 } } } })
    return send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed', error: null, items: [] } } })
  }
  if (id !== undefined && method) return send({ id, error: { code: -32601, message: `fake: ${method} not supported` } })
  // replies to our server→client requests are ignored
})
