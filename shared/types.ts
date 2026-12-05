// Types shared by the server and the web UI.

export type FileClass = 'important' | 'boring'
export type ClassSource = 'rule' | 'default' | 'ai' | 'human'
export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed'
export type ChangeKind = 'added' | 'changed' | 'used'
export type Language = 'typescript' | 'javascript' | 'python' | 'rust' | 'yaml' | 'text'
export type ProviderName = 'claude' | 'codex'

// ---------------------------------------------------------------- config (factory.yaml, SPEC §7)

export interface ImportanceRule {
  path: string
  class: FileClass
}

export interface FactoryConfig {
  version: 1
  agents: { default: ProviderName; spec: ProviderName; implement: ProviderName; review: ProviderName }
  limits: {
    max_parallel_runs: number
    /** 0..100, background runs stop at this plan usage. */
    reserve_for_review: number
    on_limit: 'wait' | 'switch_agent' | 'api_key'
    api_key_monthly_cap: number
    max_retries: number
  }
  importance: { rules: ImportanceRule[]; default: FileClass; ai_flags: boolean }
  gates: { spec_approval: boolean; code_review: 'all' | 'important_only' | 'off'; merge: 'human' }
  verify: { commands: string[] }
  git: { host: 'github' | 'none'; branch_prefix: string }
}

export interface ConfigDoc {
  /** Raw YAML as stored in the repo (or the default text when the file does not exist). */
  text: string
  config: FactoryConfig
  /** Where the config came from. */
  source: 'worktree' | 'head' | 'default'
  /** Problems found while reading; the config falls back to defaults for those parts. */
  problems: string[]
  /** git status of factory.yaml in the repo: '' = clean, 'M' modified, '?' untracked, 'missing'. */
  gitStatus: string
}

// ---------------------------------------------------------------- repos

export interface Repo {
  id: number
  path: string
  name: string
  /** "owner/name" on the git host, or null for local-only repos. */
  github: string | null
  defaultBranch: string
}

// ---------------------------------------------------------------- review (M1, SPEC §6)

export interface ReviewRef {
  repo: string
  base: string
  head: string
}

export interface ChangedFile {
  path: string
  oldPath?: string
  status: FileStatus
  language: Language
  additions: number
  deletions: number
  class: FileClass
  classSource: ClassSource
  /** Rule class before AI/human changes, so the UI can explain the decision. */
  ruleClass: FileClass
  aiReason?: string
  summary?: string
  reviewed: boolean
}

export type GateMode = FactoryConfig['gates']['code_review']

export interface Review {
  key: string
  ref: ReviewRef
  baseSha: string
  headSha: string
  /** Set when this review belongs to a pipeline task. */
  taskId?: number
  pr?: { number: number; url: string }
  commits: { sha: string; subject: string; body: string }[]
  files: ChangedFile[]
  overview?: { overall: string; boringSummary: string }
  aiStatus: 'pending' | 'done' | 'error'
  aiError?: string
  labelsStatus: 'pending' | 'done' | 'error'
  /** Which files must be marked reviewed before Approve (from gates.code_review). */
  gate: GateMode
  approval?: { decision: Decision; at: string; comment?: string }
}

export type Decision = 'approved' | 'changes_requested'

export interface SymbolInfo {
  name: string
  kind: string
  file: string
  /** 1-based, inclusive */
  startLine: number
  endLine: number
  change: ChangeKind
}

export interface RemovedBlock {
  /** Show the removed lines just before this 1-based line of the new file (lines+1 = at end). */
  beforeLine: number
  lines: string[]
}

export interface FileView {
  path: string
  language: Language
  content: string
  addedLines: number[]
  removed: RemovedBlock[]
  symbols: SymbolInfo[]
  /** Identifiers in this file that code intel can resolve (hoverable). */
  knownSymbols: string[]
  /** Binary content is not shown. */
  binary?: boolean
}

export interface SymbolLabel {
  file: string
  symbol: string
  word: string
  sentence: string
  change: ChangeKind
  /** pass = separate pass over the diff, agent = written by the implementing agent, on_demand = on hover. */
  source: 'pass' | 'agent' | 'on_demand'
}

export interface HoverInfo {
  symbol: string
  definedIn?: { file: string; line: number }
  change: ChangeKind
  label?: SymbolLabel
}

export interface AskMessage {
  role: 'user' | 'assistant'
  text: string
  at: string
}

export interface AskThread {
  id: number
  file: string
  symbol: string
  messages: AskMessage[]
  updatedAt: string
}

export interface FlowStep {
  n: number
  text: string
  file: string
  symbol: string
  exists: boolean
  reachable: boolean
  verified: boolean
  line?: number
  note?: string
}

export interface Flow {
  id: number
  question: string
  steps: FlowStep[]
  at: string
}

// ---------------------------------------------------------------- pipeline (M3, SPEC §5)

export type TaskState =
  | 'backlog'
  | 'speccing'
  | 'awaiting_spec_approval'
  | 'implementing'
  | 'verifying'
  | 'awaiting_review'
  | 'ready_to_merge'
  | 'done'
  | 'blocked'
  | 'failed'

export const TASK_STATES: TaskState[] = [
  'backlog', 'speccing', 'awaiting_spec_approval', 'implementing', 'verifying',
  'awaiting_review', 'ready_to_merge', 'done', 'blocked', 'failed',
]

export interface TouchItem {
  path: string
  why: string
  class: FileClass
}

export interface TaskSpec {
  goal: string
  criteria: string[]
  touchMap: TouchItem[]
  updatedAt: string
}

export type Gate = 'spec_approval' | 'code_review' | 'merge'

export interface Approval {
  gate: Gate
  decision: Decision
  comment?: string
  at: string
}

export interface VerifyResult {
  command: string
  ok: boolean
  exitCode: number
  /** Last part of the output. */
  output: string
}

export interface AiReviewIssue {
  file: string
  line?: number
  severity: 'blocker' | 'minor'
  text: string
}

export interface VerifyReport {
  at: string
  commands: VerifyResult[]
  ai?: { provider: ProviderName; pass: boolean; summary: string; issues: AiReviewIssue[] }
  ok: boolean
}

export type RunStage = 'spec' | 'implement' | 'verify'
export type RunStatus = 'queued' | 'running' | 'waiting_limit' | 'done' | 'failed' | 'cancelled'

export interface Run {
  id: number
  taskId: number
  stage: RunStage
  agent: ProviderName
  status: RunStatus
  sessionId?: string
  tokens: number
  costUsd: number
  attempt: number
  /** When a run waits for the plan limit: epoch ms it resumes at. */
  resumeAt?: number
  error?: string
  startedAt: string
  finishedAt?: string
}

export interface RunEvent {
  id: number
  runId: number
  at: string
  kind: 'text' | 'tool' | 'status' | 'error'
  text: string
}

export interface Task {
  id: number
  repoId: number
  title: string
  body: string
  state: TaskState
  base: string
  branch?: string
  worktree?: string
  /** Set while an AI stage waits for the plan limit (epoch ms). */
  limitUntil?: number
  question?: string
  error?: string
  /** Implement attempts used (real errors and failed verifies), for max_retries. */
  attempts: number
  pr?: { number: number; url: string }
  reviewKey?: string
  createdAt: string
  updatedAt: string
}

export interface TaskDetail extends Task {
  repo: Repo
  spec?: TaskSpec
  approvals: Approval[]
  runs: Run[]
  verify?: VerifyReport
  /** Feedback the next implement run will get (request-changes comments, failed checks). */
  feedback: string[]
}

// ---------------------------------------------------------------- usage (SPEC §8.2)

export interface ProviderUsage {
  provider: ProviderName
  available: boolean
  /** 0..100 when known. */
  utilization?: number
  /** Where the number came from. */
  utilizationSource?: 'cli' | 'estimate'
  /** Epoch ms when the current window resets, when known. */
  resetsAt?: number
  /** Provider blocked for background work until (epoch ms). */
  pausedUntil?: number
  runningBackground: number
  runningInteractive: number
  queued: number
}

export interface UsageReport {
  providers: ProviderUsage[]
  reserveForReview: number
  apiKeySpendUsd: number
}

// ---------------------------------------------------------------- events (SSE)

export type ServerEvent =
  | { type: 'task'; taskId: number }
  | { type: 'run'; taskId: number; runId: number }
  | { type: 'run_log'; taskId: number; runId: number; event: RunEvent }
  | { type: 'usage' }
  | { type: 'notify'; title: string; body: string; taskId?: number }
