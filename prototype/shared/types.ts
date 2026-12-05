// Types shared by the server and the web UI.

export type FileClass = 'important' | 'boring'
export type ClassSource = 'rule' | 'default' | 'ai' | 'human'
export type FileStatus = 'added' | 'modified' | 'deleted' | 'renamed'
export type ChangeKind = 'added' | 'changed' | 'used'
export type Language = 'typescript' | 'javascript' | 'python' | 'rust' | 'text'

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

export interface Review {
  key: string
  ref: ReviewRef
  baseSha: string
  headSha: string
  commits: { sha: string; subject: string; body: string }[]
  files: ChangedFile[]
  overview?: { overall: string; boringSummary: string }
  /** 'pending' while the AI overview pass is running. */
  aiStatus: 'pending' | 'done' | 'error'
  aiError?: string
  labelsStatus: 'pending' | 'done' | 'error'
  approval?: { decision: 'approved' | 'changes_requested'; at: string }
}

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
}

export interface SymbolLabel {
  file: string
  symbol: string
  word: string
  sentence: string
  change: ChangeKind
  source: 'pass' | 'on_demand'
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
