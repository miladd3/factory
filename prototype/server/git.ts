// Thin wrapper around the git CLI. The only module that runs `git`.
import { execFile, spawn } from 'node:child_process'
import type { FileStatus, RemovedBlock } from '../shared/types.ts'

function git(repo: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', repo, ...args], { maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`git ${args[0]} failed: ${stderr || err.message}`))
      else resolve(stdout)
    })
  })
}

export async function resolveSha(repo: string, ref: string): Promise<string> {
  return (await git(repo, ['rev-parse', '--verify', `${ref}^{commit}`])).trim()
}

export async function mergeBase(repo: string, a: string, b: string): Promise<string> {
  return (await git(repo, ['merge-base', a, b])).trim()
}

export async function listBranches(repo: string): Promise<string[]> {
  const out = await git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'])
  return out.split('\n').filter(Boolean)
}

export async function defaultBranch(repo: string): Promise<string> {
  const branches = await listBranches(repo)
  for (const b of ['main', 'master', 'origin/main', 'origin/master']) if (branches.includes(b)) return b
  return branches[0] ?? 'HEAD'
}

export async function commits(repo: string, from: string, to: string) {
  const out = await git(repo, ['log', '--format=%H%x1f%s%x1f%b%x1e', `${from}..${to}`])
  return out
    .split('\x1e')
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => {
      const [sha, subject, body] = r.split('\x1f')
      return { sha, subject, body: (body ?? '').trim() }
    })
}

export interface NameStatus {
  path: string
  oldPath?: string
  status: FileStatus
}

export async function changedFiles(repo: string, from: string, to: string): Promise<NameStatus[]> {
  const parts = (await git(repo, ['diff', '--name-status', '-M', '-z', from, to])).split('\0')
  const files: NameStatus[] = []
  for (let i = 0; i < parts.length - 1; ) {
    const code = parts[i++]
    if (code.startsWith('R')) {
      const oldPath = parts[i++]
      files.push({ path: parts[i++], oldPath, status: 'renamed' })
    } else {
      const status: FileStatus = code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified'
      files.push({ path: parts[i++], status })
    }
  }
  return files
}

export async function fileAt(repo: string, sha: string, path: string): Promise<string | null> {
  try {
    return await git(repo, ['show', `${sha}:${path}`])
  } catch {
    return null
  }
}

export async function unifiedDiff(repo: string, from: string, to: string, context = 3): Promise<string> {
  return git(repo, ['diff', '-M', `-U${context}`, from, to])
}

/** Added line numbers (in the new file) and removed blocks, from a zero-context diff. */
export async function lineChanges(repo: string, from: string, to: string, path: string, oldPath?: string) {
  const paths = oldPath ? [oldPath, path] : [path]
  const out = await git(repo, ['diff', '-M', '-U0', from, to, '--', ...paths])
  const addedLines: number[] = []
  const removed: RemovedBlock[] = []
  let newLine = 0
  let block: RemovedBlock | null = null
  for (const line of out.split('\n')) {
    const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/)
    if (h) {
      const start = Number(h[1])
      const count = h[2] === undefined ? 1 : Number(h[2])
      newLine = start
      block = { beforeLine: count === 0 ? start + 1 : start, lines: [] }
      removed.push(block)
      continue
    }
    if (!block) continue
    if (line.startsWith('-') && !line.startsWith('---')) block.lines.push(line.slice(1))
    else if (line.startsWith('+') && !line.startsWith('+++')) addedLines.push(newLine++)
  }
  return { addedLines, removed: removed.filter((b) => b.lines.length > 0) }
}

export async function listTree(repo: string, sha: string): Promise<string[]> {
  return (await git(repo, ['ls-tree', '-r', '--name-only', sha])).split('\n').filter(Boolean)
}

/** Read many files at one commit with a single `git cat-file --batch`. */
export function readMany(repo: string, sha: string, paths: string[]): Promise<Map<string, string>> {
  return new Promise((resolve, reject) => {
    const proc = spawn('git', ['-C', repo, 'cat-file', '--batch'])
    const chunks: Buffer[] = []
    proc.stdout.on('data', (c: Buffer) => chunks.push(c))
    proc.on('error', reject)
    proc.on('close', () => {
      const buf = Buffer.concat(chunks)
      const result = new Map<string, string>()
      let pos = 0
      for (const p of paths) {
        const nl = buf.indexOf(10, pos)
        if (nl < 0) break
        const header = buf.subarray(pos, nl).toString()
        pos = nl + 1
        const m = header.match(/^\S+ (\w+) (\d+)$/)
        if (!m) continue // "missing"
        const size = Number(m[2])
        if (m[1] === 'blob') result.set(p, buf.subarray(pos, pos + size).toString('utf8'))
        pos += size + 1
      }
      resolve(result)
    })
    proc.stdin.end(paths.map((p) => `${sha}:${p}`).join('\n') + '\n')
  })
}
