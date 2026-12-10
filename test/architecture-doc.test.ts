import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

const root = join(import.meta.dirname, '..')
const html = readFileSync(join(root, 'docs/architecture.html'), 'utf8')

const files = [
  ...readdirSync(join(root, 'server')).filter((f) => f.endsWith('.ts')).map((f) => `server/${f}`),
  ...readdirSync(join(root, 'server/agents')).filter((f) => f.endsWith('.ts')).map((f) => `server/agents/${f}`),
]
const idOf = (f: string) => f.replace(/^server\//, '').replace(/\.ts$/, '')

test('every server module is in the module graph and role table', () => {
  for (const f of files) {
    const id = idOf(f)
    assert.ok(html.includes(`data-module="${id}"`), `${f} missing from graph`)
    assert.ok(html.includes(`data-module-row="${id}"`), `${f} missing from table`)
  }
})

test('graph edges match real imports', () => {
  const real = new Set<string>()
  for (const f of files) {
    const src = readFileSync(join(root, f), 'utf8')
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;\n]*?from\s+'(\.[^']+)'/g)) {
      const target = normalize(join(dirname(f), m[1]!))
      if (files.includes(target)) real.add(`${idOf(f)}>${idOf(target)}`)
    }
  }
  const doc = new Set([...html.matchAll(/data-from="([^"]+)" data-to="([^"]+)"/g)].map((m) => `${m[1]}>${m[2]}`))
  assert.deepEqual([...real].sort(), [...doc].sort())
})

test('page is self-contained and has the required graphs', () => {
  assert.ok(!/(src|href)\s*=\s*["']?(https?:)?\/\//i.test(html), 'external resource reference')
  assert.ok(!/url\(\s*["']?https?:/i.test(html), 'external css url')
  assert.ok(!/<script/i.test(html), 'no scripts needed')
  assert.ok((html.match(/<svg\b/g) ?? []).length >= 4)
  assert.match(html, /name="viewport"/)
})

test('README links to the page', () => {
  assert.match(readFileSync(join(root, 'README.md'), 'utf8'), /docs\/architecture\.html/)
})
