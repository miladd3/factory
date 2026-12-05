// SQLite storage (node:sqlite, no extra dependency).
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type { AskMessage, AskThread, FileClass, Flow, FlowStep } from '../shared/types.ts'

const file = resolve(process.env.FACTORY_DATA ?? '.factory/factory.db')
mkdirSync(dirname(file), { recursive: true })
const db = new DatabaseSync(file)

db.exec(`
  CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS file_state (
    review_key TEXT, path TEXT, class_override TEXT, reviewed INTEGER DEFAULT 0,
    PRIMARY KEY (review_key, path));
  CREATE TABLE IF NOT EXISTS approvals (
    id INTEGER PRIMARY KEY, review_key TEXT, gate TEXT, decision TEXT, at TEXT);
  CREATE TABLE IF NOT EXISTS ask_threads (
    id INTEGER PRIMARY KEY, review_key TEXT, file TEXT, symbol TEXT,
    session_id TEXT, messages TEXT NOT NULL, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS flows (
    id INTEGER PRIMARY KEY, review_key TEXT, question TEXT, steps TEXT, at TEXT);
  CREATE TABLE IF NOT EXISTS recent (
    repo TEXT, base TEXT, head TEXT, at TEXT, PRIMARY KEY (repo, base, head));
`)

const now = () => new Date().toISOString()

export function cacheGet<T>(key: string): T | undefined {
  const row = db.prepare('SELECT value FROM cache WHERE key = ?').get(key) as { value: string } | undefined
  return row ? (JSON.parse(row.value) as T) : undefined
}

export function cacheSet(key: string, value: unknown) {
  db.prepare('INSERT OR REPLACE INTO cache (key, value) VALUES (?, ?)').run(key, JSON.stringify(value))
}

export function fileStates(reviewKey: string) {
  const rows = db
    .prepare('SELECT path, class_override, reviewed FROM file_state WHERE review_key = ?')
    .all(reviewKey) as { path: string; class_override: FileClass | null; reviewed: number }[]
  return new Map(rows.map((r) => [r.path, { override: r.class_override ?? undefined, reviewed: !!r.reviewed }]))
}

export function setFileState(reviewKey: string, path: string, patch: { override?: FileClass | null; reviewed?: boolean }) {
  db.prepare('INSERT OR IGNORE INTO file_state (review_key, path) VALUES (?, ?)').run(reviewKey, path)
  if (patch.override !== undefined)
    db.prepare('UPDATE file_state SET class_override = ? WHERE review_key = ? AND path = ?').run(patch.override, reviewKey, path)
  if (patch.reviewed !== undefined)
    db.prepare('UPDATE file_state SET reviewed = ? WHERE review_key = ? AND path = ?').run(patch.reviewed ? 1 : 0, reviewKey, path)
}

export function addApproval(reviewKey: string, decision: 'approved' | 'changes_requested') {
  db.prepare('INSERT INTO approvals (review_key, gate, decision, at) VALUES (?, ?, ?, ?)').run(reviewKey, 'code_review', decision, now())
}

export function lastApproval(reviewKey: string) {
  return db
    .prepare('SELECT decision, at FROM approvals WHERE review_key = ? ORDER BY id DESC LIMIT 1')
    .get(reviewKey) as { decision: 'approved' | 'changes_requested'; at: string } | undefined
}

interface ThreadRow { id: number; file: string; symbol: string; session_id: string | null; messages: string; updated_at: string }
const toThread = (r: ThreadRow): AskThread & { sessionId?: string } => ({
  id: r.id, file: r.file, symbol: r.symbol, messages: JSON.parse(r.messages), updatedAt: r.updated_at,
  sessionId: r.session_id ?? undefined,
})

export function threads(reviewKey: string): AskThread[] {
  const rows = db.prepare('SELECT * FROM ask_threads WHERE review_key = ? ORDER BY updated_at DESC').all(reviewKey) as unknown as ThreadRow[]
  return rows.map((r) => {
    const { sessionId: _s, ...t } = toThread(r)
    return t
  })
}

export function thread(id: number) {
  const r = db.prepare('SELECT * FROM ask_threads WHERE id = ?').get(id) as ThreadRow | undefined
  return r ? toThread(r) : undefined
}

export function createThread(reviewKey: string, file: string, symbol: string): number {
  const res = db
    .prepare('INSERT INTO ask_threads (review_key, file, symbol, messages, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(reviewKey, file, symbol, '[]', now())
  return Number(res.lastInsertRowid)
}

export function saveThread(id: number, messages: AskMessage[], sessionId?: string) {
  db.prepare('UPDATE ask_threads SET messages = ?, session_id = COALESCE(?, session_id), updated_at = ? WHERE id = ?')
    .run(JSON.stringify(messages), sessionId ?? null, now(), id)
}

export function flows(reviewKey: string): Flow[] {
  const rows = db.prepare('SELECT * FROM flows WHERE review_key = ? ORDER BY id DESC').all(reviewKey) as {
    id: number; question: string; steps: string; at: string
  }[]
  return rows.map((r) => ({ id: r.id, question: r.question, steps: JSON.parse(r.steps) as FlowStep[], at: r.at }))
}

export function saveFlow(reviewKey: string, question: string, steps: FlowStep[]): Flow {
  const at = now()
  const res = db.prepare('INSERT INTO flows (review_key, question, steps, at) VALUES (?, ?, ?, ?)')
    .run(reviewKey, question, JSON.stringify(steps), at)
  return { id: Number(res.lastInsertRowid), question, steps, at }
}

export function touchRecent(repo: string, base: string, head: string) {
  db.prepare('INSERT OR REPLACE INTO recent (repo, base, head, at) VALUES (?, ?, ?, ?)').run(repo, base, head, now())
}

export function recent() {
  return db.prepare('SELECT repo, base, head, at FROM recent ORDER BY at DESC LIMIT 10').all() as {
    repo: string; base: string; head: string; at: string
  }[]
}
