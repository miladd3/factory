// M1 review: diff → classify → AI overview + labels → hover / ask / flow.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import * as git from './git.ts'
import * as db from './db.ts'
import { classify, parseConfig, type ImportanceConfig } from './classify.ts'
import { extractDefs, languageOf, sliceLines, mentions, SymbolIndex, type Def } from './symbols.ts'
import { runAgent, models } from './agent.ts'
import type {
  AskThread, ChangeKind, ChangedFile, FileView, Flow, FlowStep, HoverInfo, Review, ReviewRef, SymbolInfo, SymbolLabel,
} from '../shared/types.ts'

interface State {
  key: string
  ref: ReviewRef
  baseSha: string
  headSha: string
  commits: Review['commits']
  files: Omit<ChangedFile, 'class' | 'classSource' | 'reviewed' | 'summary' | 'aiReason'>[]
  cfg: ImportanceConfig
  index: SymbolIndex
  diff: string
  /** Changed symbols per file, with change kind. */
  changed: Map<string, SymbolInfo[]>
  aiStatus: Review['aiStatus']
  aiError?: string
  labelsStatus: Review['labelsStatus']
}

interface Overview {
  overall: string
  boringSummary: string
  files: { path: string; summary: string; risky: boolean; reason: string }[]
}

const states = new Map<string, State>()
const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16)
const MAX_DIFF = 150_000

export async function openReview(ref: ReviewRef): Promise<Review> {
  const repo = resolve(ref.repo)
  if (!existsSync(resolve(repo, '.git')) && !existsSync(resolve(repo, 'HEAD'))) throw new Error(`not a git repo: ${repo}`)
  const base = ref.base || (await git.defaultBranch(repo))
  const headSha = await git.resolveSha(repo, ref.head)
  const baseSha = await git.mergeBase(repo, await git.resolveSha(repo, base), headSha)
  const key = hash(`${repo}|${baseSha}|${headSha}`)
  db.touchRecent(repo, base, ref.head)
  if (!states.has(key)) states.set(key, await build(key, { repo, base, head: ref.head }, baseSha, headSha))
  return getReview(key)
}

async function build(key: string, ref: ReviewRef, baseSha: string, headSha: string): Promise<State> {
  const repo = ref.repo
  const [names, commits, diff, cfgText, tree] = await Promise.all([
    git.changedFiles(repo, baseSha, headSha),
    git.commits(repo, baseSha, headSha),
    git.unifiedDiff(repo, baseSha, headSha),
    git.fileAt(repo, headSha, 'factory.yaml'),
    git.listTree(repo, headSha),
  ])
  const index = new SymbolIndex()
  const codeFiles = tree.filter((p) => languageOf(p) !== 'text' && !p.includes('node_modules/')).slice(0, 4000)
  for (const [p, c] of await git.readMany(repo, headSha, codeFiles)) index.add(p, c)

  const cfg = parseConfig(cfgText)
  const files: State['files'] = []
  const changed = new Map<string, SymbolInfo[]>()
  for (const n of names) {
    const { addedLines, removed } = await git.lineChanges(repo, baseSha, headSha, n.path, n.oldPath)
    const deletions = removed.reduce((s, b) => s + b.lines.length, 0)
    const rule = classify(n.path, cfg)
    files.push({ path: n.path, oldPath: n.oldPath, status: n.status, language: languageOf(n.path),
      additions: addedLines.length, deletions, ruleClass: rule.class })
    if (n.status !== 'deleted') {
      const content = index.files.get(n.path) ?? (await git.fileAt(repo, headSha, n.path)) ?? ''
      const baseContent = n.status === 'added' ? '' : ((await git.fileAt(repo, baseSha, n.oldPath ?? n.path)) ?? '')
      changed.set(n.path, symbolChanges(n.path, content, baseContent, addedLines, removed).filter((s) => s.change !== 'used'))
    }
  }
  const st: State = { key, ref, baseSha, headSha, commits, files, cfg, index, diff, changed,
    aiStatus: 'pending', labelsStatus: 'pending' }
  void runOverview(st)
  void runLabels(st)
  return st
}

function symbolChanges(file: string, content: string, baseContent: string, added: number[], removed: { beforeLine: number }[]): SymbolInfo[] {
  const addedSet = new Set(added)
  const baseNames = new Set(extractDefs(file, baseContent).map((d) => d.name))
  return extractDefs(file, content).map((d) => {
    let change: ChangeKind = 'used'
    if (!baseNames.has(d.name)) change = 'added'
    else {
      for (let l = d.startLine; l <= d.endLine; l++) if (addedSet.has(l)) change = 'changed'
      if (removed.some((b) => b.beforeLine > d.startLine && b.beforeLine <= d.endLine)) change = 'changed'
    }
    return { name: d.name, kind: d.kind, file, startLine: d.startLine, endLine: d.endLine, change }
  })
}

function state(key: string): State {
  const st = states.get(key)
  if (!st) throw Object.assign(new Error('review not open (server restarted?) — open it again'), { status: 404 })
  return st
}

export function getReview(key: string): Review {
  const st = state(key)
  const ov = db.cacheGet<Overview>(`overview:${key}`)
  const fs = db.fileStates(key)
  const files: ChangedFile[] = st.files.map((f) => {
    const ai = ov?.files.find((x) => x.path === f.path)
    let cls = f.ruleClass
    let source: ChangedFile['classSource'] = classify(f.path, st.cfg).source
    let aiReason: string | undefined
    if (ai?.risky && st.cfg.aiFlags && cls === 'boring') {
      cls = 'important'
      source = 'ai'
      aiReason = ai.reason
    }
    const s = fs.get(f.path)
    if (s?.override && s.override !== cls) {
      cls = s.override
      source = 'human'
    }
    return { ...f, class: cls, classSource: source, aiReason: aiReason ?? (ai?.risky ? ai.reason : undefined),
      summary: ai?.summary, reviewed: s?.reviewed ?? false }
  })
  return {
    key, ref: st.ref, baseSha: st.baseSha, headSha: st.headSha, commits: st.commits, files,
    overview: ov ? { overall: ov.overall, boringSummary: ov.boringSummary } : undefined,
    aiStatus: ov ? 'done' : st.aiStatus, aiError: st.aiError, labelsStatus: st.labelsStatus,
    approval: db.lastApproval(key),
  }
}

function intent(st: State): string {
  return st.commits.map((c) => `- ${c.subject}${c.body ? `\n  ${c.body.replace(/\n/g, '\n  ')}` : ''}`).join('\n') || '(no commit messages)'
}

async function runOverview(st: State) {
  if (db.cacheGet(`overview:${st.key}`)) return
  try {
    const { data } = await runAgent<Overview>({
      priority: 'background',
      model: models.fast,
      cwd: st.ref.repo,
      prompt: `You are helping a human review a code change. Be short and concrete, plain words.

Intent (commit messages):
${intent(st)}

Changed files and the class given by the repo's rules:
${st.files.map((f) => `- ${f.path} (${f.status}, +${f.additions} -${f.deletions}, rule: ${f.ruleClass})`).join('\n')}

Diff:
${st.diff.slice(0, MAX_DIFF)}

Return:
- overall: 1-2 sentences on what this change does.
- boringSummary: one line summarizing all files classed boring, e.g. "added 3 DTOs, updated 2 tests".
- files: for EVERY changed file: summary (max 12 words), risky (true only if a reviewer must look: security/auth, money, data loss, public API change, behaviour change not described in the intent), reason (short, empty if not risky).`,
      schema: {
        type: 'object', required: ['overall', 'boringSummary', 'files'],
        properties: {
          overall: { type: 'string' }, boringSummary: { type: 'string' },
          files: { type: 'array', items: { type: 'object', required: ['path', 'summary', 'risky', 'reason'],
            properties: { path: { type: 'string' }, summary: { type: 'string' }, risky: { type: 'boolean' }, reason: { type: 'string' } } } },
        },
      },
    })
    db.cacheSet(`overview:${st.key}`, data)
    st.aiStatus = 'done'
  } catch (e) {
    st.aiStatus = 'error'
    st.aiError = (e as Error).message
    console.error('[overview]', e)
  }
}

function labelKey(st: State, d: { file: string; startLine: number; endLine: number; name: string }) {
  const body = sliceLines(st.index.files.get(d.file) ?? '', d.startLine, d.endLine)
  return `label:${d.file}:${d.name}:${hash(body)}`
}

const LABEL_SCHEMA = {
  type: 'object', required: ['labels'],
  properties: { labels: { type: 'array', items: { type: 'object', required: ['file', 'symbol', 'word', 'sentence'],
    properties: { file: { type: 'string' }, symbol: { type: 'string' }, word: { type: 'string' }, sentence: { type: 'string' } } } } },
}
const LABEL_RULES = `For each symbol give:
- word: ONE lowercase verb or noun saying what it does (e.g. pays, validates, retries, config, dto).
- sentence: one plain sentence (max 20 words) on what it does. No filler, no "This function".`

/** Separate pass over the diff that labels every added/changed symbol (SPEC §6.3 MVP note). */
async function runLabels(st: State) {
  const todo = [...st.changed.values()].flat().filter((s) => !db.cacheGet(labelKey(st, s)))
  if (todo.length === 0) return void (st.labelsStatus = 'done')
  try {
    const code = todo.slice(0, 80).map((s) =>
      `### ${s.file} :: ${s.name} (${s.kind}, ${s.change})\n${sliceLines(st.index.files.get(s.file) ?? '', s.startLine, Math.min(s.endLine, s.startLine + 60))}`).join('\n\n')
    const { data } = await runAgent<{ labels: { file: string; symbol: string; word: string; sentence: string }[] }>({
      priority: 'background', model: models.fast, cwd: st.ref.repo, schema: LABEL_SCHEMA,
      prompt: `Label symbols touched by a code change so a reviewer can skim it.\n\nIntent:\n${intent(st)}\n\n${LABEL_RULES}\n\nSymbols:\n\n${code}`,
    })
    for (const l of data.labels) {
      const s = todo.find((t) => t.file === l.file && t.name === l.symbol)
      if (s) db.cacheSet(labelKey(st, s), { ...l, change: s.change, source: 'pass' } satisfies SymbolLabel)
    }
    st.labelsStatus = 'done'
  } catch (e) {
    st.labelsStatus = 'error'
    console.error('[labels]', e)
  }
}

export async function fileView(key: string, path: string): Promise<FileView> {
  const st = state(key)
  const f = st.files.find((x) => x.path === path) ??
    (st.index.files.has(path) ? { path, status: 'unchanged' as const, language: languageOf(path) } : undefined)
  if (!f) throw Object.assign(new Error(`file not found at head: ${path}`), { status: 404 })
  if (f.status === 'deleted') {
    const old = (await git.fileAt(st.ref.repo, st.baseSha, path)) ?? ''
    return { path, language: f.language, content: '', addedLines: [], removed: [{ beforeLine: 1, lines: old.split('\n') }], symbols: [], knownSymbols: [] }
  }
  const content = st.index.files.get(path) ?? (await git.fileAt(st.ref.repo, st.headSha, path)) ?? ''
  const { addedLines, removed } = f.status === 'unchanged'
    ? { addedLines: [], removed: [] }
    : await git.lineChanges(st.ref.repo, st.baseSha, st.headSha, path, 'oldPath' in f ? f.oldPath : undefined)
  const changed = st.changed.get(path) ?? []
  const symbols: SymbolInfo[] = extractDefs(path, content).map((d) => ({
    name: d.name, kind: d.kind, file: path, startLine: d.startLine, endLine: d.endLine,
    change: changed.find((c) => c.name === d.name)?.change ?? 'used',
  }))
  const words = new Set(content.match(/[A-Za-z_$][\w$]{2,}/g) ?? [])
  const knownSymbols = [...words].filter((w) => st.index.byName.has(w))
  return { path, language: f.language, content, addedLines, removed, symbols, knownSymbols }
}

function changeOf(st: State, d: Def): ChangeKind {
  return st.changed.get(d.file)?.find((s) => s.name === d.name)?.change ?? 'used'
}

export async function hover(key: string, file: string, name: string, generate: boolean): Promise<HoverInfo | null> {
  const st = state(key)
  const d = st.index.find(name, file)
  if (!d) return null
  const change = changeOf(st, d)
  const lk = labelKey(st, d)
  let label = db.cacheGet<SymbolLabel>(lk)
  if (!label && generate) {
    const { data } = await runAgent<{ labels: { word: string; sentence: string }[] }>({
      priority: 'interactive', model: models.fast, cwd: st.ref.repo, schema: LABEL_SCHEMA,
      prompt: `${LABEL_RULES}\n\nLabel this one symbol (${d.kind} ${d.name} in ${d.file}):\n\n${st.index.body(d).slice(0, 8000)}`,
    })
    const l = data.labels[0]
    if (l) {
      label = { file: d.file, symbol: d.name, word: l.word, sentence: l.sentence, change, source: 'on_demand' }
      db.cacheSet(lk, label)
    }
  }
  return { symbol: name, definedIn: { file: d.file, line: d.startLine }, change, label: label ? { ...label, change } : undefined }
}

/** Read-only checkout of the head commit so agents with file tools see the right code. */
function worktree(st: State): string {
  const dir = resolve(process.env.FACTORY_WORKTREES ?? '.factory/worktrees', st.headSha.slice(0, 12))
  if (!existsSync(dir)) {
    mkdirSync(resolve(dir, '..'), { recursive: true })
    execFileSync('git', ['-C', st.ref.repo, 'worktree', 'add', '--detach', dir, st.headSha], { stdio: 'ignore' })
  }
  return dir
}

const READ_TOOLS = ['Read', 'Grep', 'Glob']

function fileDiff(st: State, path: string): string {
  const parts = st.diff.split(/^(?=diff --git )/m)
  return parts.find((p) => p.startsWith(`diff --git a/`) && p.includes(` b/${path}\n`)) ?? ''
}

export function listThreads(key: string): AskThread[] {
  state(key)
  return db.threads(key)
}

export async function ask(key: string, input: { threadId?: number; file: string; symbol: string; question: string }): Promise<AskThread> {
  const st = state(key)
  const id = input.threadId ?? db.createThread(key, input.file, input.symbol)
  const t = db.thread(id)!
  const messages = [...t.messages, { role: 'user' as const, text: input.question, at: new Date().toISOString() }]
  db.saveThread(id, messages)

  let prompt = input.question
  if (!t.sessionId) {
    const d = st.index.find(input.symbol, input.file)
    const body = d ? st.index.body(d) : '(symbol not found by code intel)'
    const callers = d ? st.index.callers(d.name).map((c) => `- ${c.file}:${c.startLine} ${c.name}`).join('\n') : ''
    const callees = d ? st.index.callees(d).map((c) => `- ${c.file}:${c.startLine} ${c.name}`).join('\n') : ''
    prompt = `I'm reviewing a code change and have a question about \`${input.symbol}\` in ${input.file}.

Intent of the change (commit messages):
${intent(st)}

Code of ${input.symbol}${d ? ` (${d.file}:${d.startLine}-${d.endLine})` : ''}:
\`\`\`
${body.slice(0, 12000)}
\`\`\`

Callers:
${callers || '(none found)'}

Callees:
${callees || '(none found)'}

Diff of this file:
${fileDiff(st, input.file).slice(0, 20000) || '(file unchanged)'}

Question: ${input.question}`
  }
  try {
    const r = await runAgent({
      priority: 'interactive', model: models.smart, cwd: worktree(st), tools: READ_TOOLS, persist: true,
      resume: t.sessionId,
      systemPrompt: 'You answer a code reviewer. Be brief and concrete: plain words, short paragraphs or bullets, cite file:line. You can read the repo (it is checked out at the change). Never edit files.',
      prompt,
    })
    messages.push({ role: 'assistant', text: r.text, at: new Date().toISOString() })
    db.saveThread(id, messages, r.sessionId)
  } catch (e) {
    messages.push({ role: 'assistant', text: `⚠ ${(e as Error).message}`, at: new Date().toISOString() })
    db.saveThread(id, messages)
  }
  const { sessionId: _s, ...out } = db.thread(id)!
  return out
}

export function listFlows(key: string): Flow[] {
  state(key)
  return db.flows(key)
}

export async function flow(key: string, question: string): Promise<Flow> {
  const st = state(key)
  const { data } = await runAgent<{ steps: { text: string; file: string; symbol: string }[] }>({
    priority: 'interactive', model: models.smart, cwd: worktree(st), tools: READ_TOOLS,
    systemPrompt: 'You trace runtime flow through code for a reviewer. Read the code to be sure. Never edit files.',
    schema: {
      type: 'object', required: ['steps'],
      properties: { steps: { type: 'array', items: { type: 'object', required: ['text', 'file', 'symbol'],
        properties: { text: { type: 'string' }, file: { type: 'string' }, symbol: { type: 'string' } } } } },
    },
    prompt: `Question: ${question}

Answer as a short numbered path through the code (max 10 steps), in the order things run.
Rules:
- Every step cites file (repo-relative path) and symbol (the function/method/class name exactly as defined, no parentheses).
- Each step must be called by an earlier step's symbol, or be a return to an earlier step.
- text: one plain line, max 15 words, say what happens. No filler.
- Prefer the code as changed by this change.

Intent of the change:
${intent(st)}

Changed files: ${st.files.map((f) => f.path).join(', ')}`,
  })
  const steps: FlowStep[] = []
  const path: Def[] = [] // verified symbols so far: the call stack we can return to
  for (const [i, s] of data.steps.entries()) {
    const name = s.symbol.replace(/\(.*$/, '').split(/\.|::/).pop()!.trim()
    const file = s.file.replace(/^\.?\//, '')
    const here = st.index.byName.get(name)?.find((d) => d.file === file)
    const elsewhere = here ? undefined : st.index.find(name)
    const exists = !!here
    // Reachable: first step, a return to an earlier step, or called by an earlier step.
    const reachable = i === 0 || (!!here && path.some((d) => d === here || mentions(st.index.body(d), name)))
    let note: string | undefined
    if (!exists) note = elsewhere ? `\`${name}\` is defined in ${elsewhere.file}, not ${file}` : `\`${name}\` not found in ${file}`
    else if (!reachable) note = `no earlier step calls \`${name}\``
    steps.push({ n: i + 1, text: s.text, file, symbol: name, exists, reachable, verified: exists && reachable, line: here?.startLine, note })
    if (here && reachable) path.push(here)
  }
  return db.saveFlow(key, question, steps)
}

export function setFile(key: string, path: string, patch: { override?: 'important' | 'boring' | null; reviewed?: boolean }) {
  state(key)
  db.setFileState(key, path, patch)
  return getReview(key)
}

export function decide(key: string, decision: 'approved' | 'changes_requested') {
  const r = getReview(key)
  const pending = r.files.filter((f) => f.class === 'important' && !f.reviewed)
  if (decision === 'approved' && pending.length)
    throw Object.assign(new Error(`review these important files first: ${pending.map((f) => f.path).join(', ')}`), { status: 400 })
  db.addApproval(key, decision)
  return getReview(key)
}

export function retryAi(key: string) {
  const st = state(key)
  if (st.aiStatus === 'error') { st.aiStatus = 'pending'; void runOverview(st) }
  if (st.labelsStatus === 'error') { st.labelsStatus = 'pending'; void runLabels(st) }
  return getReview(key)
}

export async function branches(repo: string) {
  const r = resolve(repo)
  return { branches: await git.listBranches(r), default: await git.defaultBranch(r) }
}
