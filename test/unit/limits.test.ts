import { test } from 'node:test'
import assert from 'node:assert/strict'
import { backoff, isLimitMessage, parseResetTime } from '../../server/agents/limits.ts'

const NOW = new Date('2026-12-05T10:00:00').getTime()

test('epoch seconds after a pipe', () => {
  assert.equal(parseResetTime('Claude AI usage limit reached|1796523000', NOW), 1796523000 * 1000)
})

test('relative times', () => {
  assert.equal(parseResetTime('Try again in 45 minutes.', NOW), NOW + 45 * 60_000)
  assert.equal(parseResetTime('resets in 2h 30m', NOW), NOW + 150 * 60_000)
})

test('clock times are the next occurrence, local time', () => {
  const t = new Date(parseResetTime("You've hit your limit · resets 2pm", NOW)!)
  assert.equal(t.getHours(), 14)
  assert.equal(t.getDate(), new Date(NOW).getDate())
  const early = new Date(parseResetTime('limit reached, resets at 9:15', NOW)!)
  assert.equal(early.getDate(), new Date(NOW).getDate() + 1)
  assert.equal(early.getMinutes(), 15)
})

test('ISO timestamps', () => {
  assert.equal(parseResetTime('limit; resets 2026-12-05T14:30:00Z', NOW), Date.parse('2026-12-05T14:30:00Z'))
})

test('no time given', () => {
  assert.equal(parseResetTime("You've hit your limit", NOW), undefined)
})

test('limit messages vs real errors', () => {
  assert.ok(isLimitMessage('Claude AI usage limit reached|1796523000'))
  assert.ok(isLimitMessage("You've hit your usage limit."))
  assert.ok(!isLimitMessage('ENOENT: no such file'))
})

test('backoff grows 15 → 30 → 60 → 120 min and stops growing', () => {
  const base = 15 * 60_000
  assert.deepEqual([0, 1, 2, 3, 4].map((s) => backoff(s, base) / 60_000), [15, 30, 60, 120, 120])
})
