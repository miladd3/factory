// factory.yaml `importance` rules (SPEC §7). First matching rule wins.
import { matchesGlob } from 'node:path'
import { parse } from 'yaml'
import type { FileClass } from '../shared/types.ts'

export interface ImportanceConfig {
  rules: { path: string; class: FileClass }[]
  fallback: FileClass
  aiFlags: boolean
}

export const DEFAULT_CONFIG: ImportanceConfig = {
  rules: [
    { path: '**/auth/**', class: 'important' },
    { path: '**/billing/**', class: 'important' },
    { path: '**/migrations/**', class: 'important' },
    { path: '**/*.test.*', class: 'boring' },
    { path: '**/*.spec.*', class: 'boring' },
    { path: '**/generated/**', class: 'boring' },
  ],
  fallback: 'boring',
  aiFlags: true,
}

export function parseConfig(yamlText: string | null): ImportanceConfig {
  if (!yamlText) return DEFAULT_CONFIG
  let doc: any
  try {
    doc = parse(yamlText) ?? {}
  } catch (e) {
    console.warn('[factory.yaml] invalid, using defaults:', (e as Error).message.split('\n')[0])
    return DEFAULT_CONFIG
  }
  const list: unknown[] = Array.isArray(doc.importance) ? doc.importance : []
  const cfg: ImportanceConfig = { rules: [], fallback: 'boring', aiFlags: true }
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    if (typeof r.path === 'string' && (r.class === 'important' || r.class === 'boring')) {
      cfg.rules.push({ path: r.path, class: r.class })
    }
    if (r.default === 'important' || r.default === 'boring') cfg.fallback = r.default
    if (typeof r.ai_flags === 'boolean') cfg.aiFlags = r.ai_flags
  }
  if (cfg.rules.length === 0) cfg.rules = DEFAULT_CONFIG.rules
  return cfg
}

export function classify(path: string, cfg: ImportanceConfig): { class: FileClass; source: 'rule' | 'default' } {
  for (const r of cfg.rules) if (matchesGlob(path, r.path)) return { class: r.class, source: 'rule' }
  return { class: cfg.fallback, source: 'default' }
}
