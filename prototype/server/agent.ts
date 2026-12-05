// Runs the official `claude` CLI (SPEC §8.1). No tokens are read or stored here.
// A small queue keeps interactive requests (hover, ask, flow) ahead of background passes.
import { spawn } from 'node:child_process'

export type Priority = 'interactive' | 'background'

export interface AgentCall {
  prompt: string
  cwd: string
  model?: string
  /** Built-in tools to allow. Empty = no tools (fast, context is in the prompt). */
  tools?: string[]
  schema?: object
  resume?: string
  systemPrompt?: string
  priority: Priority
  /** Keep the session so a follow-up can `--resume` it. */
  persist?: boolean
}

export interface AgentResult<T = unknown> {
  text: string
  data: T
  sessionId: string
  tokens: number
}

export class LimitError extends Error {}

const MODELS = {
  fast: process.env.FACTORY_MODEL_FAST ?? 'haiku',
  smart: process.env.FACTORY_MODEL_SMART ?? 'sonnet',
}
export const models = MODELS

const MAX_PARALLEL = Number(process.env.FACTORY_MAX_PARALLEL ?? 3)
let running = 0
const waiting: { priority: Priority; start: () => void }[] = []

function pump() {
  while (running < MAX_PARALLEL && waiting.length) {
    const i = waiting.findIndex((w) => w.priority === 'interactive')
    const [next] = waiting.splice(i >= 0 ? i : 0, 1)
    running++
    next.start()
  }
}

export function queueStats() {
  return { running, waiting: waiting.length }
}

export function runAgent<T = unknown>(call: AgentCall): Promise<AgentResult<T>> {
  return new Promise((resolve, reject) => {
    waiting.push({
      priority: call.priority,
      start: () =>
        exec<T>(call)
          .then(resolve, reject)
          .finally(() => {
            running--
            pump()
          }),
    })
    pump()
  })
}

function exec<T>(call: AgentCall): Promise<AgentResult<T>> {
  const args = [
    '-p',
    '--output-format', 'json',
    '--model', call.model ?? MODELS.smart,
    '--setting-sources', '',
    '--strict-mcp-config',
    '--tools', (call.tools ?? []).join(','),
  ]
  if (call.tools?.length) args.push('--allowedTools', ...call.tools)
  if (call.schema) args.push('--json-schema', JSON.stringify(call.schema))
  if (call.resume) args.push('--resume', call.resume)
  if (call.systemPrompt) args.push('--append-system-prompt', call.systemPrompt)
  if (!call.persist && !call.resume) args.push('--no-session-persistence')

  const env = { ...process.env }
  delete env.CLAUDECODE // allow running when the server itself was started from Claude Code

  return new Promise((resolve, reject) => {
    const started = Date.now()
    const proc = spawn(process.env.FACTORY_CLAUDE_BIN ?? 'claude', args, { cwd: call.cwd, env })
    let out = ''
    let err = ''
    proc.stdout.on('data', (c) => (out += c))
    proc.stderr.on('data', (c) => (err += c))
    proc.on('error', (e) => reject(new Error(`could not start claude: ${e.message}`)))
    proc.on('close', (code) => {
      const ms = Date.now() - started
      let parsed: Record<string, any>
      try {
        parsed = JSON.parse(out)
      } catch {
        return reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 500)}`))
      }
      const text: string = parsed.result ?? ''
      if (parsed.is_error) {
        const msg = text || parsed.subtype || 'unknown error'
        if (/limit|quota|rate/i.test(msg)) return reject(new LimitError(`Plan limit reached: ${msg}`))
        return reject(new Error(`claude error: ${msg}`))
      }
      const u = parsed.usage ?? {}
      const tokens = (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
      console.log(`[agent] ${call.model ?? MODELS.smart} ${call.priority} ${ms}ms ${tokens} tok`)
      let data = parsed.structured_output
      if (call.schema && data === undefined) {
        try {
          data = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, ''))
        } catch {
          return reject(new Error('claude did not return structured output'))
        }
      }
      resolve({ text, data: data as T, sessionId: parsed.session_id, tokens })
    })
    proc.stdin.end(call.prompt)
  })
}
