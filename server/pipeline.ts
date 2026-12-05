// The pipeline (SPEC §5): task states, AI stage runs, gates, PRs and merge.
// Runs go through the queue as background work and survive limit pauses and server restarts (SPEC §8.2).
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import * as db from './db.ts'
import * as git from './git.ts'
import * as repos from './repos.ts'
import * as review from './review.ts'
import * as usage from './usage.ts'
import { env } from './env.ts'
import { emit, notify } from './events.ts'
import { HttpError } from './repos.ts'
import { classify } from './config.ts'
import { schedule } from './queue.ts'
import { safeEnv } from './childenv.ts'
import { providers } from './agents/index.ts'
import { LimitError, type AgentRequest } from './agents/types.ts'
import { host as defaultHost, type GitHost } from './github.ts'
import type {
  Approval, Decision, FactoryConfig, Gate, ProviderName, Run, RunEvent, RunStage, Task, TaskDetail, TaskSpec, TaskState,
  VerifyReport, VerifyResult,
} from '../shared/types.ts'

let gitHost: GitHost = defaultHost
/** Tests swap in a host pointed at the fake GitHub. */
export function setGitHost(h: GitHost) {
  gitHost = h
}

// ---------------------------------------------------------------- rows

interface TaskRow {
  id: number; repo_id: number; title: string; body: string; state: TaskState; base: string; branch: string | null
  worktree: string | null; limit_until: number | null; question: string | null; error: string | null; attempts: number
  pr_number: number | null; pr_url: string | null; review_key: string | null; feedback: string; created_at: string; updated_at: string
}
interface RunRow {
  id: number; task_id: number; stage: RunStage; agent: ProviderName; status: Run['status']; session_id: string | null
  tokens: number; cost_usd: number; attempt: number; resume_at: number | null; error: string | null; started_at: string; finished_at: string | null
}

const toTask = (r: TaskRow): Task => ({
  id: r.id, repoId: r.repo_id, title: r.title, body: r.body, state: r.state, base: r.base,
  branch: r.branch ?? undefined, worktree: r.worktree ?? undefined, limitUntil: r.limit_until && r.limit_until > Date.now() ? r.limit_until : undefined,
  question: r.question ?? undefined, error: r.error ?? undefined, attempts: r.attempts,
  pr: r.pr_number ? { number: r.pr_number, url: r.pr_url ?? '' } : undefined, reviewKey: r.review_key ?? undefined,
  createdAt: r.created_at, updatedAt: r.updated_at,
})
const toRun = (r: RunRow): Run => ({
  id: r.id, taskId: r.task_id, stage: r.stage, agent: r.agent, status: r.status, sessionId: r.session_id ?? undefined,
  tokens: r.tokens, costUsd: r.cost_usd, attempt: r.attempt, resumeAt: r.resume_at ?? undefined, error: r.error ?? undefined,
  startedAt: r.started_at, finishedAt: r.finished_at ?? undefined,
})

function taskRow(id: number): TaskRow {
  const r = db.get<TaskRow>('SELECT * FROM tasks WHERE id = ?', id)
  if (!r) throw new HttpError(404, `task ${id} not found`)
  return r
}
function runRow(id: number): RunRow {
  return db.get<RunRow>('SELECT * FROM runs WHERE id = ?', id)!
}

function patchTask(id: number, patch: Partial<Omit<TaskRow, 'id'>>) {
  const keys = Object.keys(patch)
  if (keys.length === 0) return
  db.run(`UPDATE tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
    ...keys.map((k) => (patch as Record<string, string | number | null>)[k]), db.now(), id)
  emit({ type: 'task', taskId: id })
}
function setState(id: number, state: TaskState, extra: Partial<Omit<TaskRow, 'id'>> = {}) {
  patchTask(id, { state, ...extra })
}
function patchRun(id: number, patch: Partial<Omit<RunRow, 'id'>>) {
  const keys = Object.keys(patch)
  db.run(`UPDATE runs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
    ...keys.map((k) => (patch as Record<string, string | number | null>)[k]), id)
  emit({ type: 'run', taskId: runRow(id).task_id, runId: id })
}
function log(runId: number, kind: RunEvent['kind'], text: string) {
  const at = db.now()
  const t = text.length > 4000 ? text.slice(0, 4000) + '…' : text
  const id = db.run('INSERT INTO run_events (run_id, at, kind, text) VALUES (?, ?, ?, ?)', runId, at, kind, t)
  emit({ type: 'run_log', taskId: runRow(runId).task_id, runId, event: { id, runId, at, kind, text: t } })
}

function addFeedback(id: number, text: string) {
  const list: string[] = JSON.parse(taskRow(id).feedback)
  list.push(text)
  patchTask(id, { feedback: JSON.stringify(list) })
}
function peekFeedback(id: number): string[] {
  return JSON.parse(taskRow(id).feedback)
}
/** Drop feedback a run has used. Kept until the run succeeds, so a failed or switched run doesn't lose it. */
function dropFeedback(id: number, used: number) {
  if (!used) return
  const list: string[] = JSON.parse(taskRow(id).feedback)
  patchTask(id, { feedback: JSON.stringify(list.slice(used)) })
}
const usedFeedback = new Map<number, number>()

/** One human action per task at a time (double clicks, two devices). */
const busy = new Set<number>()
async function exclusive<T>(id: number, fn: () => Promise<T>): Promise<T> {
  if (busy.has(id)) throw new HttpError(409, 'another action on this task is still running')
  busy.add(id)
  try {
    return await fn()
  } finally {
    busy.delete(id)
  }
}

/** Refuse to start AI work on a factory.yaml with problems (e.g. verify commands silently ignored). */
async function assertConfigOk(repoPath: string) {
  const doc = await repos.readConfig(repoPath)
  if (doc.problems.length) throw new HttpError(400, `fix factory.yaml first (Settings): ${doc.problems.join('; ')}`)
}

function addApproval(taskId: number, gate: Gate, decision: Decision, comment?: string) {
  db.run('INSERT INTO approvals (task_id, gate, decision, comment, at) VALUES (?, ?, ?, ?, ?)', taskId, gate, decision, comment?.trim() || null, db.now())
}

function spec(taskId: number): TaskSpec | undefined {
  const r = db.get<{ goal: string; criteria: string; touch_map: string; updated_at: string }>('SELECT * FROM specs WHERE task_id = ?', taskId)
  return r ? { goal: r.goal, criteria: JSON.parse(r.criteria), touchMap: JSON.parse(r.touch_map), updatedAt: r.updated_at } : undefined
}

function specText(taskId: number): string | undefined {
  const s = spec(taskId)
  if (!s) return undefined
  return `Task: ${taskRow(taskId).title}
Spec (approved by the human):
Goal: ${s.goal}
Acceptance criteria:
${s.criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}
Touch map:
${s.touchMap.map((t) => `- ${t.path} (${t.class}): ${t.why}`).join('\n')}`
}

// ---------------------------------------------------------------- read API

export function list(repoId?: number): Task[] {
  const rows = repoId
    ? db.all<TaskRow>('SELECT * FROM tasks WHERE repo_id = ? ORDER BY updated_at DESC', repoId)
    : db.all<TaskRow>('SELECT * FROM tasks ORDER BY updated_at DESC')
  return rows.map(toTask)
}

export function detail(id: number): TaskDetail {
  const r = taskRow(id)
  const t = toTask(r)
  const approvals = db.all<{ gate: Gate; decision: Decision; comment: string | null; at: string }>(
    'SELECT gate, decision, comment, at FROM approvals WHERE task_id = ? ORDER BY id', id,
  ).map((a): Approval => ({ gate: a.gate, decision: a.decision, comment: a.comment ?? undefined, at: a.at }))
  const v = db.get<{ report: string }>('SELECT report FROM verify_reports WHERE task_id = ?', id)
  return {
    ...t, repo: repos.byId(r.repo_id), spec: spec(id), approvals,
    runs: db.all<RunRow>('SELECT * FROM runs WHERE task_id = ? ORDER BY id DESC', id).map(toRun),
    verify: v ? (JSON.parse(v.report) as VerifyReport) : undefined,
    feedback: JSON.parse(r.feedback),
  }
}

export function runEvents(runId: number, after = 0): RunEvent[] {
  return db.all<{ id: number; run_id: number; at: string; kind: RunEvent['kind']; text: string }>(
    'SELECT * FROM run_events WHERE run_id = ? AND id > ? ORDER BY id LIMIT 1000', runId, after,
  ).map((e) => ({ id: e.id, runId: e.run_id, at: e.at, kind: e.kind, text: e.text }))
}

// ---------------------------------------------------------------- human actions

function expect(id: number, states: TaskState[]): TaskRow {
  const r = taskRow(id)
  if (!states.includes(r.state)) throw new HttpError(409, `task ${id} is ${r.state.replace(/_/g, ' ')}; this needs ${states.map((s) => s.replace(/_/g, ' ')).join(' or ')}`)
  return r
}

export async function create(input: { repoId: number; title: string; body?: string; base?: string; start?: boolean }): Promise<Task> {
  if (typeof input.title !== 'string' || !input.title.trim()) throw new HttpError(400, 'title is required')
  const repo = repos.byId(Number(input.repoId))
  const base = input.base?.trim() || repo.defaultBranch
  if (!(await git.tryResolve(repo.path, base))) throw new HttpError(400, `unknown base branch: ${base}`)
  const id = db.run('INSERT INTO tasks (repo_id, title, body, state, base, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    repo.id, input.title.trim(), (input.body ?? '').trim(), 'backlog', base, db.now(), db.now())
  emit({ type: 'task', taskId: id })
  if (input.start) await start(id)
  return toTask(taskRow(id))
}

export async function start(id: number): Promise<Task> {
  const r = expect(id, ['backlog'])
  await assertConfigOk(repos.byId(r.repo_id).path)
  setState(id, 'speccing', { error: null })
  await startRun(id, 'spec')
  return toTask(taskRow(id))
}

export function specDecision(id: number, decision: Decision, comment?: string): Promise<Task> {
  return exclusive(id, async () => {
    expect(id, ['awaiting_spec_approval'])
    if (decision !== 'approved' && decision !== 'changes_requested') throw new HttpError(400, 'decision must be approved or changes_requested')
    if (decision === 'changes_requested' && !comment?.trim()) throw new HttpError(400, 'say what to change')
    addApproval(id, 'spec_approval', decision, comment)
    if (decision === 'approved') {
      await beginImplement(id)
    } else {
      addFeedback(id, `Spec change requested: ${comment!.trim()}`)
      setState(id, 'speccing')
      await startRun(id, 'spec')
    }
    return toTask(taskRow(id))
  })
}

export function answer(id: number, text: string): Promise<Task> {
  return exclusive(id, () => answerNow(id, text))
}
async function answerNow(id: number, text: string): Promise<Task> {
  expect(id, ['blocked'])
  if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'answer is required')
  const q = taskRow(id).question
  addFeedback(id, `You asked: ${q}\nThe human answered: ${text.trim()}`)
  setState(id, 'implementing', { question: null })
  await startRun(id, 'implement')
  return toTask(taskRow(id))
}

/** Failed task: try the failed stage again with a fresh retry budget. */
export function retry(id: number): Promise<Task> {
  return exclusive(id, () => retryNow(id))
}
async function retryNow(id: number): Promise<Task> {
  const t = expect(id, ['failed'])
  await assertConfigOk(repos.byId(t.repo_id).path)
  const last = db.get<RunRow>('SELECT * FROM runs WHERE task_id = ? ORDER BY id DESC LIMIT 1', id)
  const stage: RunStage = last?.stage ?? 'spec'
  const state: TaskState = stage === 'spec' ? 'speccing' : stage === 'implement' ? 'implementing' : 'verifying'
  setState(id, state, { error: null, attempts: 0 })
  await startRun(id, stage)
  return toTask(taskRow(id))
}

export function merge(id: number, input: { force?: boolean } = {}): Promise<Task> {
  return exclusive(id, () => mergeNow(id, input))
}
async function mergeNow(id: number, input: { force?: boolean }): Promise<Task> {
  const r = expect(id, ['ready_to_merge'])
  const repo = repos.byId(r.repo_id)
  if (r.pr_number && repo.github) {
    await gitHost.mergePull(repo.github, r.pr_number)
  } else if (!(await git.isAncestor(repo.path, r.branch!, r.base))) {
    // Local repo without a host: merge into base only when base is checked out and clean, like a human would.
    const current = (await git.git(repo.path, ['symbolic-ref', '--short', 'HEAD']).catch(() => '')).trim()
    const dirty = (await git.status(repo.path)).split('\n').some((l) => l && !l.startsWith('??'))
    if (current !== r.base || dirty) {
      if (!input.force) throw new HttpError(409, `merge it yourself: git -C ${repo.path} checkout ${r.base} && git merge --no-ff ${r.branch} (base must be checked out and clean for Factory to merge)`)
    } else {
      try {
        await git.git(repo.path, ['-c', 'user.name=Factory', '-c', 'user.email=factory@localhost', 'merge', '--no-ff', '-m', `Merge ${r.branch}: ${r.title}`, r.branch!])
      } catch (e) {
        // Leave the human's checkout as it was, not half-merged.
        await git.git(repo.path, ['merge', '--abort']).catch(() => {})
        throw new HttpError(409, `merge failed (conflicts?), nothing changed: ${(e as Error).message}`)
      }
    }
  }
  addApproval(id, 'merge', 'approved', input.force ? 'merged by hand' : undefined)
  await finish(id)
  return toTask(taskRow(id))
}

async function finish(id: number) {
  const r = taskRow(id)
  if (r.worktree) await git.removeWorktree(repos.byId(r.repo_id).path, r.worktree)
  setState(id, 'done', { worktree: null, limit_until: null })
  notify('Merged', `#${id} ${r.title}`, id)
}

export async function remove(id: number) {
  const r = taskRow(id)
  for (const run of db.all<RunRow>("SELECT * FROM runs WHERE task_id = ? AND status IN ('queued', 'running', 'waiting_limit')", id)) {
    aborts.get(run.id)?.abort()
    patchRun(run.id, { status: 'cancelled', finished_at: db.now() })
  }
  const repoPath = repos.byId(r.repo_id).path
  if (r.worktree) await git.removeWorktree(repoPath, r.worktree)
  // The task's branch goes too, unless its work was merged (then it's history worth keeping).
  if (r.branch && r.state !== 'done') await git.deleteBranch(repoPath, r.branch)
  db.tx(() => {
    db.run('DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE task_id = ?)', id)
    db.run('DELETE FROM runs WHERE task_id = ?', id)
    db.run('DELETE FROM specs WHERE task_id = ?', id)
    db.run('DELETE FROM verify_reports WHERE task_id = ?', id)
    db.run('DELETE FROM approvals WHERE task_id = ?', id)
    db.run('DELETE FROM tasks WHERE id = ?', id)
  })
  emit({ type: 'task', taskId: id })
}

// ---------------------------------------------------------------- code review gate (from review.ts)

review.setTaskContext((taskId) => specText(taskId))
review.setDecisionHandler((taskId, reviewKey, decision, comment) => exclusive(taskId, async () => {
  const r = expect(taskId, ['awaiting_review'])
  // An old tab can show a review of an earlier version: only the current review counts for the gate.
  if (r.review_key !== reviewKey) throw new HttpError(409, 'this review is out of date: the agent changed the code since. Open the current review from the task.')
  if (decision === 'approved') return openPullRequest(taskId)
  const notes = r.review_key
    ? db.all<{ file: string; symbol: string; messages: string }>('SELECT file, symbol, messages FROM ask_threads WHERE review_key = ?', r.review_key)
      .map((t) => `- ${t.symbol} in ${t.file}: ${JSON.parse(t.messages)[0]?.text ?? ''}`)
    : []
  addFeedback(taskId, `Code review: changes requested.${comment?.trim() ? `\n${comment.trim()}` : ''}${notes.length ? `\nReviewer questions while reviewing:\n${notes.join('\n')}` : ''}`)
  setState(taskId, 'implementing')
  await startRun(taskId, 'implement')
}))

async function openPullRequest(id: number) {
  const r = taskRow(id)
  const repo = repos.byId(r.repo_id)
  const cfg = await repos.config(repo.path)
  if (cfg.git.host === 'github' && repo.github) {
    await git.push(repo.path, r.branch!, env.github.token)
    const s = spec(id)
    const body = [
      s ? `## Goal\n${s.goal}\n\n## Acceptance criteria\n${s.criteria.map((c) => `- [x] ${c}`).join('\n')}` : r.body,
      `\nOpened by Factory (task #${id}) after human review.`,
    ].join('\n')
    const pr = (await gitHost.findOpenPull(repo.github, r.branch!)) ??
      (await gitHost.createPull(repo.github, { title: r.title, body, head: r.branch!, base: r.base.replace(/^origin\//, '') }))
    setState(id, 'ready_to_merge', { pr_number: pr.number, pr_url: pr.url })
    notify('Pull request ready', `#${id} ${r.title}: ${pr.url}`, id)
  } else {
    setState(id, 'ready_to_merge')
    notify('Ready to merge', `#${id} ${r.title} (local branch ${r.branch})`, id)
  }
}

/** Notice PRs merged on GitHub. */
export async function pollMerged() {
  for (const r of db.all<TaskRow>("SELECT * FROM tasks WHERE state = 'ready_to_merge' AND pr_number IS NOT NULL")) {
    const repo = repos.byId(r.repo_id)
    if (!repo.github) continue
    try {
      const pr = await gitHost.getPull(repo.github, r.pr_number!)
      if (pr.merged) {
        addApproval(r.id, 'merge', 'approved', 'merged on GitHub')
        await finish(r.id)
      } else if (pr.state === 'closed') {
        setState(r.id, 'failed', { error: `PR #${r.pr_number} was closed on GitHub without merging. Retry runs the checks again and opens a new PR after review.` })
        notify('PR closed', `#${r.id} ${r.title}: PR #${r.pr_number} closed without merging`, r.id)
      }
    } catch (e) {
      console.warn(`[pipeline] could not check PR #${r.pr_number}:`, (e as Error).message)
    }
  }
}

// ---------------------------------------------------------------- stage runs

const aborts = new Map<number, AbortController>()

function providerFor(cfg: FactoryConfig, stage: RunStage): ProviderName {
  return stage === 'spec' ? cfg.agents.spec : stage === 'implement' ? cfg.agents.implement : cfg.agents.review
}

async function startRun(taskId: number, stage: RunStage, opts: { agent?: ProviderName } = {}) {
  const t = taskRow(taskId)
  const cfg = await repos.config(repos.byId(t.repo_id).path)
  const agent = opts.agent ?? (await chooseAgent(cfg, providerFor(cfg, stage)))
  const runId = db.run('INSERT INTO runs (task_id, stage, agent, status, session_id, attempt, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    taskId, stage, agent, 'queued', null, 0, db.now())
  emit({ type: 'run', taskId, runId })
  enqueue(runId)
}

/** While a provider is paused for its limit, on_limit: switch_agent sends new stages to the other one. */
async function chooseAgent(cfg: FactoryConfig, preferred: ProviderName): Promise<ProviderName> {
  if (cfg.limits.on_limit !== 'switch_agent' || !usage.pausedUntil(preferred)) return preferred
  const other: ProviderName = preferred === 'claude' ? 'codex' : 'claude'
  return !usage.pausedUntil(other) && (await providers[other].available()) ? other : preferred
}

/** While claude is paused, on_limit: api_key runs on the key (up to the monthly cap). */
function useApiKey(cfg: FactoryConfig, agent: ProviderName): boolean {
  return cfg.limits.on_limit === 'api_key' && agent === 'claude' && !!env.anthropicApiKey &&
    !!usage.pausedUntil('claude') && usage.apiSpendThisMonth() < cfg.limits.api_key_monthly_cap
}

/** Queue a run (new, retried or resumed). Its session id, if any, is resumed. */
function enqueue(runId: number, opts: { apiKey?: boolean } = {}) {
  const r = runRow(runId)
  const t = taskRow(r.task_id)
  void repos.config(repos.byId(t.repo_id).path).then((cfg) => {
    if (useApiKey(cfg, r.agent)) opts = { apiKey: true }
    return schedule({
      priority: 'background', provider: r.agent, maxParallel: cfg.limits.max_parallel_runs,
      reserve: cfg.limits.reserve_for_review, onApiKey: opts.apiKey,
      start: () => execute(runId, cfg, opts),
    })
  }).catch((e) => {
    // Could not even queue it (repo gone, config unreadable): fail visibly instead of staying queued forever.
    console.error(`[run ${runId}]`, e)
    if (runRow(runId)?.status === 'queued') {
      patchRun(runId, { status: 'failed', error: (e as Error).message, finished_at: db.now() })
      setState(t.id, 'failed', { error: `could not start ${r.stage}: ${(e as Error).message}` })
    }
  })
}

async function execute(runId: number, cfg: FactoryConfig, opts: { apiKey?: boolean }) {
  let r = runRow(runId)
  if (r.status === 'cancelled') return
  const t = taskRow(r.task_id)
  const repo = repos.byId(t.repo_id)
  const resuming = !!r.session_id
  patchRun(runId, { status: 'running', resume_at: null })
  patchTask(t.id, { limit_until: null })
  log(runId, 'status', `${resuming ? 'Resuming' : 'Starting'} ${r.stage} on ${r.agent}${opts.apiKey ? ' (API key)' : ''}`)
  const abort = new AbortController()
  aborts.set(runId, abort)
  try {
    if (r.stage === 'verify') return await executeVerify(runId, cfg, abort.signal)
    const req = await buildRequest(r, t, repo.path, cfg)
    const result = await providers[r.agent].run<any>({
      ...req,
      resume: r.session_id ?? undefined,
      prompt: resuming ? `${CONTINUE}\n\n${req.prompt}` : req.prompt,
      persist: true,
      apiKey: opts.apiKey ? env.anthropicApiKey : undefined,
      signal: abort.signal,
      onSession: (id) => db.run('UPDATE runs SET session_id = ? WHERE id = ?', id, runId),
      onLog: (kind, text) => log(runId, kind, text),
    })
    if (opts.apiKey) usage.addApiSpend(result.costUsd)
    else usage.succeeded(r.agent)
    patchRun(runId, { status: 'done', tokens: r.tokens + result.tokens, cost_usd: r.cost_usd + result.costUsd, session_id: result.sessionId, finished_at: db.now() })
    dropFeedback(t.id, usedFeedback.get(runId) ?? 0)
    usedFeedback.delete(runId)
    r = runRow(runId)
    if (r.stage === 'spec') await afterSpec(t.id, result.data, cfg)
    else await afterImplement(t.id, runId, result.data, result.text)
  } catch (e) {
    if (runRow(runId).status === 'cancelled') return
    if (e instanceof LimitError) return onLimit(runId, e, cfg, opts)
    await onError(runId, e as Error, cfg)
  } finally {
    aborts.delete(runId)
  }
}

const CONTINUE = 'You were paused by a usage limit and are now resumed. Continue where you stopped; do not redo finished work. When done, give the final answer in the required format.'

async function buildRequest(r: RunRow, t: TaskRow, repoPath: string, cfg: FactoryConfig): Promise<AgentRequest> {
  const feedback = peekFeedback(t.id)
  usedFeedback.set(r.id, feedback.length)
  for (const f of feedback) log(r.id, 'status', `Feedback for this run: ${f}`)
  const fb = feedback.length ? `\n\nFeedback to address:\n${feedback.map((f) => `- ${f.replace(/\n/g, '\n  ')}`).join('\n')}` : ''
  if (r.stage === 'spec') {
    const prev = spec(t.id)
    return {
      cwd: repoPath, tools: 'read', schema: SPEC_SCHEMA,
      system: 'You write short specs for coding tasks so a human can catch a wrong direction before code is written. Read the repo to ground the spec. Never edit files.',
      prompt: `Task: ${t.title}\n${t.body ? `\nDetails:\n${t.body}\n` : ''}${prev ? `\nPrevious spec draft:\nGoal: ${prev.goal}\nCriteria: ${prev.criteria.join('; ')}\nTouch map: ${prev.touchMap.map((x) => x.path).join(', ')}\n` : ''}${fb}

Write the spec:
- goal: one or two sentences.
- criteria: a short checklist of acceptance criteria (each testable).
- touchMap: the files the implementation will change or add (repo-relative paths), each with a few words on why. Include tests.`,
    }
  }
  // implement: one worktree per task (SPEC §4)
  const wt = await ensureWorktree(t, repoPath, cfg)
  return {
    cwd: wt, tools: 'edit', schema: IMPLEMENT_SCHEMA,
    system: 'You implement an approved spec in a git worktree on its own branch. Stay inside the worktree. Do not commit, push or switch branches: Factory commits your changes. If something blocks you that only the human can decide, stop and ask one clear question.',
    prompt: `${specText(t.id) ?? `Task: ${t.title}\n${t.body}`}${fb}

Implement it. Run the project's tests if there are any.${cfg.verify.commands.length ? ` Factory will run these checks afterwards: ${cfg.verify.commands.join('; ')}.` : ''}
Final answer:
- status: "done", or "question" if you need the human to decide something (then put it in question).
- summary: 1-3 sentences on what you changed.
- labels: for every function, method or class you added or changed: file, symbol (name as defined), word (ONE lowercase word for what it does, e.g. pays, validates, retries), sentence (one plain sentence, max 20 words).`,
  }
}

async function ensureWorktree(t: TaskRow, repoPath: string, cfg: FactoryConfig): Promise<string> {
  if (t.worktree && existsSync(t.worktree)) return t.worktree
  const slug = t.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
  const branch = t.branch ?? `${cfg.git.branch_prefix}${t.id}-${slug}`
  const dir = resolve(env.worktreeDir, `task-${t.id}`)
  mkdirSync(env.worktreeDir, { recursive: true })
  if (existsSync(dir)) await git.removeWorktree(repoPath, dir)
  await git.addWorktree(repoPath, dir, branch, t.base)
  patchTask(t.id, { branch, worktree: dir })
  return dir
}

const SPEC_SCHEMA = {
  type: 'object', required: ['goal', 'criteria', 'touchMap'],
  properties: {
    goal: { type: 'string' },
    criteria: { type: 'array', items: { type: 'string' } },
    touchMap: { type: 'array', items: { type: 'object', required: ['path', 'why'], properties: { path: { type: 'string' }, why: { type: 'string' } } } },
  },
}
const IMPLEMENT_SCHEMA = {
  type: 'object', required: ['status', 'summary', 'labels'],
  properties: {
    status: { type: 'string', enum: ['done', 'question'] },
    question: { type: 'string' },
    summary: { type: 'string' },
    labels: { type: 'array', items: { type: 'object', required: ['file', 'symbol', 'word', 'sentence'],
      properties: { file: { type: 'string' }, symbol: { type: 'string' }, word: { type: 'string' }, sentence: { type: 'string' } } } },
  },
}
const REVIEW_SCHEMA = {
  type: 'object', required: ['pass', 'summary', 'issues'],
  properties: {
    pass: { type: 'boolean' },
    summary: { type: 'string' },
    issues: { type: 'array', items: { type: 'object', required: ['file', 'severity', 'text'],
      properties: { file: { type: 'string' }, line: { type: 'number' }, severity: { type: 'string', enum: ['blocker', 'minor'] }, text: { type: 'string' } } } },
  },
}

async function afterSpec(id: number, data: any, cfg: FactoryConfig) {
  // Validate at the boundary: the agent's answer.
  if (!data || typeof data.goal !== 'string' || !Array.isArray(data.criteria) || !Array.isArray(data.touchMap)) throw new Error('spec agent returned an invalid spec')
  const touchMap = data.touchMap
    .filter((x: any) => x && typeof x.path === 'string')
    .map((x: any) => ({ path: x.path.replace(/^\.?\//, ''), why: String(x.why ?? ''), class: classify(x.path.replace(/^\.?\//, ''), cfg).class }))
  db.run('INSERT OR REPLACE INTO specs (task_id, goal, criteria, touch_map, updated_at) VALUES (?, ?, ?, ?, ?)',
    id, data.goal, JSON.stringify(data.criteria.map(String)), JSON.stringify(touchMap), db.now())
  if (cfg.gates.spec_approval) {
    setState(id, 'awaiting_spec_approval')
    notify('Spec ready for approval', `#${id} ${taskRow(id).title}`, id)
  } else await beginImplement(id)
}

async function beginImplement(id: number) {
  setState(id, 'implementing')
  await startRun(id, 'implement')
}

async function afterImplement(id: number, runId: number, data: any, text: string) {
  const t = taskRow(id)
  if (data?.status === 'question' && data.question) {
    setState(id, 'blocked', { question: String(data.question) })
    notify('Agent has a question', `#${id} ${t.title}: ${data.question}`, id)
    return
  }
  const repo = repos.byId(t.repo_id)
  if (data?.summary) log(runId, 'text', String(data.summary))
  const sha = await git.commitAll(t.worktree!, `${t.title}\n\n${data?.summary ?? text.slice(0, 500)}\n\nFactory task #${id}`)
  if (sha) log(runId, 'status', `Committed ${sha.slice(0, 10)}`)
  const head = await git.resolveSha(t.worktree!, 'HEAD')
  if (head === (await git.resolveSha(repo.path, t.base))) throw new Error('the agent finished without changing any files')
  if (Array.isArray(data?.labels)) await review.storeAgentLabels(repo.path, head, data.labels.filter((l: any) => l && typeof l.file === 'string'))
  setState(id, 'verifying')
  await startRun(id, 'verify')
}

/**
 * Run one verify command. It runs agent-written code, so it gets no Factory secrets, and it runs in its own
 * process group: a timeout or a cancel kills everything it started (test runners, servers), not just `sh`.
 */
function sh(cmd: string, cwd: string, signal: AbortSignal): Promise<VerifyResult> {
  return new Promise((resolve) => {
    const p = spawn('sh', ['-c', cmd], { cwd, detached: true, env: safeEnv({ CI: '1' }) })
    let out = ''
    let timedOut = false
    const add = (c: Buffer) => (out = (out + c).slice(-20_000))
    p.stdout.on('data', add)
    p.stderr.on('data', add)
    const killGroup = () => {
      try {
        process.kill(-p.pid!, 'SIGKILL')
      } catch { /* already gone */ }
    }
    const timer = setTimeout(() => {
      timedOut = true
      killGroup()
    }, env.verifyTimeoutMs)
    signal.addEventListener('abort', killGroup, { once: true })
    p.on('error', (e) => { out += `\n${e.message}` })
    p.on('exit', () => {
      // Grandchildren may still hold the pipes open; the group is done once sh exits or was killed.
      setTimeout(() => {
        p.stdout.destroy()
        p.stderr.destroy()
      }, 2000).unref()
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', killGroup)
      if (timedOut) out += `\n(timed out after ${Math.round(env.verifyTimeoutMs / 1000)} s)`
      resolve({ command: cmd, ok: code === 0 && !timedOut, exitCode: code ?? -1, output: out.slice(-6000) })
    })
  })
}

async function executeVerify(runId: number, cfg: FactoryConfig, signal: AbortSignal) {
  const r = runRow(runId)
  const t = taskRow(r.task_id)
  const wt = t.worktree!
  const commands: VerifyResult[] = []
  for (const c of cfg.verify.commands) {
    log(runId, 'tool', `$ ${c}`)
    const res = await sh(c, wt, signal)
    log(runId, res.ok ? 'text' : 'error', `${res.ok ? 'passed' : `failed (exit ${res.exitCode})`}: ${c}`)
    commands.push(res)
    if (!res.ok) break
  }
  let ai: VerifyReport['ai']
  if (commands.every((c) => c.ok)) {
    const diff = await git.unifiedDiff(wt, t.base, 'HEAD')
    const res = await providers[r.agent].run<{ pass: boolean; summary: string; issues: any[] }>({
      cwd: wt, tools: 'read', schema: REVIEW_SCHEMA, signal, persist: true, resume: r.session_id ?? undefined,
      onSession: (id) => db.run('UPDATE runs SET session_id = ? WHERE id = ?', id, runId),
      onLog: (kind, text) => log(runId, kind, text),
      system: 'You review a change written by another AI agent, as a second opinion. Read the code. Never edit files.',
      prompt: `${specText(t.id) ?? `Task: ${t.title}`}

Review this diff against the spec. pass = true unless there is a blocker: a bug, a missing acceptance criterion, a security problem, or data loss. Minor issues don't fail the review. Keep issue texts short.

Diff:
${diff.slice(0, 120_000)}`,
    })
    usage.succeeded(r.agent)
    const d = res.data
    if (!d || typeof d.pass !== 'boolean') throw new Error('review agent returned an invalid review')
    ai = { provider: r.agent, pass: d.pass, summary: String(d.summary ?? ''), issues: (d.issues ?? []).filter((i: any) => i && i.text) }
    patchRun(runId, { tokens: r.tokens + res.tokens, cost_usd: r.cost_usd + res.costUsd, session_id: res.sessionId })
  }
  const report: VerifyReport = { at: db.now(), commands, ai, ok: commands.every((c) => c.ok) && (ai?.pass ?? false) }
  db.run('INSERT OR REPLACE INTO verify_reports (task_id, report) VALUES (?, ?)', t.id, JSON.stringify(report))
  patchRun(runId, { status: 'done', finished_at: db.now() })

  if (!report.ok) {
    const failed = commands.find((c) => !c.ok)
    const why = failed
      ? `Check failed: \`${failed.command}\` (exit ${failed.exitCode}). Output:\n${failed.output.slice(-3000)}`
      : `AI review found blockers: ${ai!.summary}\n${ai!.issues.filter((i) => i.severity === 'blocker').map((i) => `${i.file}${i.line ? `:${i.line}` : ''}: ${i.text}`).join('\n')}`
    const attempts = t.attempts + 1
    if (attempts > cfg.limits.max_retries) {
      setState(t.id, 'failed', { attempts, error: `Verify failed ${attempts} times. ${why.split('\n')[0]}` })
      notify('Task failed', `#${t.id} ${t.title}: verify kept failing`, t.id)
      return
    }
    addFeedback(t.id, why)
    setState(t.id, 'implementing', { attempts })
    // A fresh implement run with the failure as feedback; the worktree keeps the previous attempt's commits.
    await startRun(t.id, 'implement')
    return
  }
  const repo = repos.byId(t.repo_id)
  const rv = await review.openReview({ repo: repo.path, base: t.base, head: t.branch!, taskId: t.id })
  setState(t.id, 'awaiting_review', { review_key: rv.key, attempts: 0 })
  if (cfg.gates.code_review === 'off') {
    try {
      await openPullRequest(t.id)
      addApproval(t.id, 'code_review', 'approved', 'gate off')
    } catch (e) {
      // The checks passed: don't redo them. The human can open the review and approve to try the PR again.
      patchTask(t.id, { error: `Opening the PR failed: ${(e as Error).message}` })
      notify('PR failed', `#${t.id} ${t.title}: ${(e as Error).message}`, t.id)
    }
  } else notify('Ready for review', `#${t.id} ${t.title}`, t.id)
}

// ---------------------------------------------------------------- limits and errors

async function onLimit(runId: number, e: LimitError, cfg: FactoryConfig, opts: { apiKey?: boolean }) {
  const r = runRow(runId)
  const t = taskRow(r.task_id)
  if (e.sessionId) db.run('UPDATE runs SET session_id = ? WHERE id = ?', e.sessionId, runId)
  if (opts.apiKey) {
    // The API key's own limit: no more fallbacks, wait for the plan.
    log(runId, 'error', `API key run stopped: ${e.message}`)
  }
  const until = usage.pause(r.agent, e.resetAt)
  log(runId, 'status', `${e.message}. Paused until ${new Date(until).toISOString()}.`)

  if (!opts.apiKey && cfg.limits.on_limit === 'switch_agent') {
    const other: ProviderName = r.agent === 'claude' ? 'codex' : 'claude'
    if (!usage.pausedUntil(other) && (await providers[other].available())) {
      patchRun(runId, { status: 'cancelled', finished_at: db.now(), error: `switched to ${other} at the plan limit` })
      if (r.stage !== 'verify') addFeedback(t.id, `Another agent started this stage and stopped at a usage limit. Check the worktree (git status, git diff) and continue from there.`)
      log(runId, 'status', `Switching to ${other}`)
      await startRun(t.id, r.stage, { agent: other })
      return
    }
  }
  if (!opts.apiKey && cfg.limits.on_limit === 'api_key' && r.agent === 'claude' && env.anthropicApiKey &&
      usage.apiSpendThisMonth() < cfg.limits.api_key_monthly_cap) {
    log(runId, 'status', 'Continuing on the API key')
    patchRun(runId, { status: 'queued' })
    enqueue(runId, { apiKey: true })
    return
  }
  patchRun(runId, { status: 'waiting_limit', resume_at: until })
  patchTask(t.id, { limit_until: until })
  notify('Paused for plan limit', `#${t.id} ${t.title}: ${r.stage} paused until ${new Date(until).toLocaleString()}`, t.id)
  scheduleResume(runId, until)
}

const resumeTimers = new Map<number, ReturnType<typeof setTimeout>>()
function scheduleResume(runId: number, at: number) {
  clearTimeout(resumeTimers.get(runId))
  // setTimeout can't wait longer than ~24.8 days; re-arm in steps.
  const wait = Math.min(Math.max(0, at - Date.now()), 2 ** 31 - 1)
  resumeTimers.set(runId, setTimeout(() => {
    resumeTimers.delete(runId)
    const r = runRow(runId)
    if (!r || r.status !== 'waiting_limit') return
    if (Date.now() < at) return scheduleResume(runId, at)
    const t = taskRow(r.task_id)
    notify('Resumed', `#${t.id} ${t.title}: ${r.stage} continues on ${r.agent}`, t.id)
    patchRun(runId, { status: 'queued' })
    enqueue(runId)
  }, wait))
}

async function onError(runId: number, e: Error, cfg: FactoryConfig) {
  const r = runRow(runId)
  const t = taskRow(r.task_id)
  log(runId, 'error', e.message)
  const attempt = r.attempt + 1
  // The CLI no longer knows the session (deleted, other machine): retry with a fresh one.
  if (r.session_id && /no rollout found|no conversation found|session.*not found|could not find session/i.test(e.message)) {
    db.run('UPDATE runs SET session_id = NULL WHERE id = ?', runId)
    log(runId, 'status', 'The agent session is gone; the retry starts a new one')
  }
  if (attempt <= cfg.limits.max_retries) {
    // Real error: back off, then retry the same run (and session). No retry storms.
    const wait = env.retryBaseMs * 2 ** (attempt - 1)
    patchRun(runId, { status: 'queued', attempt, error: e.message })
    log(runId, 'status', `Retry ${attempt} of ${cfg.limits.max_retries} in ${Math.round(wait / 1000)}s`)
    setTimeout(() => runRow(runId)?.status === 'queued' && enqueue(runId), wait)
    return
  }
  patchRun(runId, { status: 'failed', attempt, error: e.message, finished_at: db.now() })
  setState(t.id, 'failed', { error: `${r.stage} failed: ${e.message}` })
  notify('Task failed', `#${t.id} ${t.title}: ${e.message}`, t.id)
}

/** After a restart: re-queue runs that were running or queued, and re-arm limit timers. */
export function recover() {
  for (const r of db.all<RunRow>("SELECT * FROM runs WHERE status IN ('queued', 'running', 'waiting_limit')")) {
    if (r.status === 'waiting_limit' && r.resume_at) scheduleResume(r.id, r.resume_at)
    else {
      patchRun(r.id, { status: 'queued' })
      enqueue(r.id)
    }
  }
  // A crash between two stages leaves an AI stage with no run: make it visible and retryable.
  for (const t of db.all<TaskRow>("SELECT * FROM tasks WHERE state IN ('speccing', 'implementing', 'verifying')")) {
    const active = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM runs WHERE task_id = ? AND status IN ('queued', 'running', 'waiting_limit')", t.id)
    if (!active?.n) setState(t.id, 'failed', { error: 'Factory stopped between two stages. Retry continues from here.' })
  }
}
