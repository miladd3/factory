import { test, before } from 'node:test'
import assert from 'node:assert/strict'
import { tmp } from '../helpers.ts'

process.env.FACTORY_DATA_DIR = tmp('factory-unit-')
const { initCodeIntel, extractDefs, regexDefs, SymbolIndex } = await import('../../server/codeintel.ts')
const { verifySteps } = await import('../../server/review.ts')

before(() => initCodeIntel())

const TS = `import { x } from './x'
export class Circle {
  constructor(private r: number) {}
  area(): number {
    return square(this.r) * Math.PI
  }
}
export const double = (n: number) => helper(n) * 2
export function square(n: number) {
  return n * n
}
function helper(n: number) { return n }
export interface Shape { area(): number }
export const LIMIT = 3
`

test('TypeScript: definitions with ranges and calls', () => {
  const defs = extractDefs('src/geo.ts', TS)
  const by = (n: string) => defs.find((d) => d.name === n)!
  assert.equal(by('Circle').kind, 'class')
  assert.equal(by('area').kind, 'method')
  assert.deepEqual([by('area').startLine, by('area').endLine], [4, 6])
  assert.equal(by('double').kind, 'function')
  assert.ok(by('double').calls!.has('helper'))
  assert.ok(by('area').calls!.has('square'))
  assert.equal(by('Shape').kind, 'interface')
  assert.equal(by('LIMIT').kind, 'const')
})

test('Python: methods and calls', () => {
  const defs = extractDefs('app/repo.py', `class Repo:
    def save(self, item):
        return inner(item)

def inner(x):
    return x
`)
  const save = defs.find((d) => d.name === 'save')!
  assert.equal(save.kind, 'method')
  assert.ok(save.calls!.has('inner'))
  assert.equal(defs.find((d) => d.name === 'inner')!.kind, 'function')
})

test('Rust: impl methods, structs and calls', () => {
  const defs = extractDefs('src/lib.rs', `pub struct Point { x: i32 }
impl Point {
    pub fn new(x: i32) -> Self {
        validate(x);
        Point { x }
    }
}
fn validate(x: i32) {}
`)
  assert.equal(defs.find((d) => d.name === 'Point' && d.kind === 'struct')?.kind, 'struct')
  const n = defs.find((d) => d.name === 'new')!
  assert.equal(n.kind, 'method')
  assert.ok(n.calls!.has('validate'))
})

test('regex fallback still finds definitions', () => {
  const defs = regexDefs('src/geo.ts', TS)
  assert.ok(defs.some((d) => d.name === 'square' && d.kind === 'function'))
  assert.ok(defs.every((d) => d.calls === undefined))
})

test('flow steps are verified against the code (SPEC §6.4)', () => {
  const index = new SymbolIndex()
  index.add('src/checkout.ts', `import { charge } from './charge'
export function submit() {
  return charge(1)
}
`)
  index.add('src/charge.ts', `export function charge(n: number) {
  return gateway(n)
}
export function gateway(n: number) { return n }
export function unrelated() { return 0 }
`)
  const steps = verifySteps(index, [
    { text: 'submit', file: 'src/checkout.ts', symbol: 'submit' },
    { text: 'charge', file: './src/charge.ts', symbol: 'charge()' },
    { text: 'gateway', file: 'src/charge.ts', symbol: 'Charge.gateway' },
    { text: 'wrong file', file: 'src/checkout.ts', symbol: 'gateway' },
    { text: 'not called', file: 'src/charge.ts', symbol: 'unrelated' },
    { text: 'made up', file: 'src/charge.ts', symbol: 'refund' },
  ])
  assert.deepEqual(steps.map((s) => s.verified), [true, true, true, false, false, false])
  assert.equal(steps[1].line, 1)
  assert.match(steps[3].note!, /defined in src\/charge.ts/)
  assert.match(steps[4].note!, /no earlier step calls/)
  assert.match(steps[5].note!, /not found/)
})

test("flow: calls from a file's top level (tests, scripts) make the next step reachable", () => {
  const index = new SymbolIndex()
  index.add('src/math.js', 'export function add(a, b) {\n  return a + b\n}\nexport function unused() {}\n')
  index.add('src/math.test.js', "import { test } from 'node:test'\nimport { add } from './math.js'\ntest('add', () => add(1, 2))\n")
  const steps = verifySteps(index, [
    { text: 'the test runs', file: 'src/math.test.js', symbol: 'test' },
    { text: 'add is called', file: 'src/math.js', symbol: 'add' },
    { text: 'unused is not', file: 'src/math.js', symbol: 'unused' },
  ])
  assert.deepEqual(steps.map((s) => [s.exists, s.verified]), [[false, false], [true, true], [true, false]])
})
