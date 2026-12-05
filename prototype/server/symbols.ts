// Prototype code intel: regex + brace/indent scanning. Stands in for tree-sitter/LSP (SPEC §10).
// Good enough to find definitions, their line ranges, and "does A's body mention B".
import type { Language } from '../shared/types.ts'

export interface Def {
  name: string
  kind: string
  file: string
  startLine: number
  endLine: number
}

export function languageOf(path: string): Language {
  if (/\.(ts|tsx|mts|cts)$/.test(path)) return 'typescript'
  if (/\.(js|jsx|mjs|cjs|vue)$/.test(path)) return 'javascript'
  if (/\.py$/.test(path)) return 'python'
  if (/\.rs$/.test(path)) return 'rust'
  return 'text'
}

const ID = '([A-Za-z_$][\\w$]*)'
const NOT_METHODS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'constructor', 'super', 'new', 'await', 'typeof'])

const TS_PATTERNS: [RegExp, string][] = [
  [new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\*?\\s+${ID}`), 'function'],
  [new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:abstract\\s+)?class\\s+${ID}`), 'class'],
  [new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?interface\\s+${ID}`), 'interface'],
  [new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?type\\s+${ID}\\s*[=<]`), 'type'],
  [new RegExp(`^\\s*(?:export\\s+)?(?:const\\s+)?enum\\s+${ID}`), 'enum'],
  [new RegExp(`^(?:export\\s+)?(?:const|let|var)\\s+${ID}\\s*(?::[^=]+)?=`), 'const'],
]
const TS_METHOD = new RegExp(`^\\s+(?:(?:public|private|protected|static|async|readonly|override|get|set)\\s+)*${ID}\\s*(?:<[^>]*>)?\\s*\\(`)

const PY_PATTERNS: [RegExp, string][] = [
  [new RegExp(`^\\s*(?:async\\s+)?def\\s+${ID}`), 'function'],
  [new RegExp(`^\\s*class\\s+${ID}`), 'class'],
]

const RS_PATTERNS: [RegExp, string][] = [
  [new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?(?:const\\s+)?(?:async\\s+)?(?:unsafe\\s+)?(?:extern\\s+"\\w+"\\s+)?fn\\s+${ID}`), 'function'],
  [new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?struct\\s+${ID}`), 'struct'],
  [new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?enum\\s+${ID}`), 'enum'],
  [new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?trait\\s+${ID}`), 'trait'],
  [new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?(?:const|static)\\s+${ID}\\s*:`), 'const'],
  [new RegExp(`^\\s*(?:pub(?:\\([^)]*\\))?\\s+)?type\\s+${ID}`), 'type'],
]

function stripNoise(line: string): string {
  return line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(/\/\/.*$/, '')
}

/** End line (1-based) of a brace-language definition starting at `start` (0-based index). */
function braceEnd(lines: string[], start: number): number {
  let depth = 0
  let sawBlock = false
  for (let i = start; i < lines.length; i++) {
    const l = stripNoise(lines[i])
    for (const ch of l) {
      if (ch === '{' || ch === '(' || ch === '[') {
        depth++
        if (ch === '{') sawBlock = true
      } else if (ch === '}' || ch === ')' || ch === ']') depth--
    }
    const t = l.trimEnd()
    const continues = /[,=(:|&]$|=>$/.test(t) || t === ''
    if (depth <= 0 && (sawBlock || !continues)) return i + 1
  }
  return lines.length
}

function indentOf(line: string): number {
  return line.match(/^\s*/)![0].length
}

function indentEnd(lines: string[], start: number): number {
  const base = indentOf(lines[start])
  let last = start
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim() === '') continue
    if (indentOf(lines[i]) <= base) break
    last = i
  }
  return last + 1
}

export function extractDefs(file: string, content: string, lang = languageOf(file)): Def[] {
  if (lang === 'text') return []
  const lines = content.split('\n')
  const defs: Def[] = []
  const patterns = lang === 'python' ? PY_PATTERNS : lang === 'rust' ? RS_PATTERNS : TS_PATTERNS
  const classRanges: [number, number][] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    let matched = false
    for (const [re, kind] of patterns) {
      const m = line.match(re)
      if (!m) continue
      let k = kind
      if (k === 'const' && /=>|function\b/.test(line)) k = 'function'
      const end = lang === 'python' ? indentEnd(lines, i) : braceEnd(lines, i)
      defs.push({ name: m[1], kind: k, file, startLine: i + 1, endLine: end })
      if (k === 'class') classRanges.push([i + 1, end])
      matched = true
      break
    }
    // TS/JS class methods
    if (!matched && (lang === 'typescript' || lang === 'javascript')) {
      const inClass = classRanges.some(([s, e]) => i + 1 > s && i + 1 < e)
      const m = inClass && line.match(TS_METHOD)
      if (m && !NOT_METHODS.has(m[1]) && /\{\s*$|\)\s*:\s*[^=]+\{\s*$/.test(stripNoise(line))) {
        defs.push({ name: m[1], kind: 'method', file, startLine: i + 1, endLine: braceEnd(lines, i) })
      }
    }
  }
  return defs
}

export function sliceLines(content: string, start: number, end: number): string {
  return content.split('\n').slice(start - 1, end).join('\n')
}

export function mentions(body: string, name: string): boolean {
  const esc = name.replace(/[$]/g, '\\$')
  return new RegExp(`(^|[^\\w$])${esc}($|[^\\w$])`).test(body)
}

/** Repo-wide definition index at one commit. */
export class SymbolIndex {
  byName = new Map<string, Def[]>()
  files = new Map<string, string>()

  add(file: string, content: string) {
    this.files.set(file, content)
    for (const d of extractDefs(file, content)) {
      const list = this.byName.get(d.name) ?? []
      list.push(d)
      this.byName.set(d.name, list)
    }
  }

  find(name: string, file?: string): Def | undefined {
    const list = this.byName.get(name)
    if (!list) return undefined
    return (file && list.find((d) => d.file === file)) || list[0]
  }

  body(d: Def): string {
    return sliceLines(this.files.get(d.file) ?? '', d.startLine, d.endLine)
  }

  /** Definitions whose body mentions `name` (approximate callers). */
  callers(name: string, limit = 8): Def[] {
    const out: Def[] = []
    for (const defs of this.byName.values()) {
      for (const d of defs) {
        if (d.name === name || d.kind === 'class') continue
        if (mentions(this.body(d), name)) out.push(d)
        if (out.length >= limit) return out
      }
    }
    return out
  }

  /** Known definitions mentioned in `d`'s body (approximate callees). */
  callees(d: Def, limit = 12): Def[] {
    const body = this.body(d)
    const out: Def[] = []
    for (const [name, defs] of this.byName) {
      if (name === d.name || name.length < 3) continue
      if (mentions(body, name)) out.push(defs[0])
      if (out.length >= limit) break
    }
    return out
  }
}
