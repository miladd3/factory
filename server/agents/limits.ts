// Reading reset times out of plan-limit messages (SPEC §8.2 step 1).

// Plan-limit wording only. A bare "429" or "quota" also shows up in unrelated errors (file names, line numbers).
const LIMIT_RE = /usage limit|limit reached|hit your (usage )?limit|rate limit reached|out of (extra )?usage/i

export function isLimitMessage(text: string): boolean {
  return LIMIT_RE.test(text)
}

/**
 * Reset time (epoch ms) from a limit message, or undefined when none is given. Understands
 * "…|1796523000" (epoch seconds), ISO timestamps, "resets in 2h 30m", "try again in 45 minutes"
 * and "resets 2pm" / "resets at 14:30" (next occurrence, local time).
 */
export function parseResetTime(text: string, now = Date.now()): number | undefined {
  const epoch = text.match(/\|(\d{10})(?:\D|$)/) ?? text.match(/resets?(?:_at|At)?["':\s]+(\d{10})\b/)
  if (epoch) return Number(epoch[1]) * 1000

  const iso = text.match(/\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)/)
  if (iso) {
    const t = Date.parse(iso[1])
    if (!Number.isNaN(t)) return t
  }

  const rel = text.match(/\bin\s+((?:\d+\s*(?:d|h|m|s|days?|hours?|hrs?|minutes?|mins?|seconds?|secs?)\s*)+)/i)
  if (rel) {
    let ms = 0
    for (const [, n, unit] of rel[1].matchAll(/(\d+)\s*([a-z]+)/gi)) {
      const u = unit.toLowerCase()
      const k = u.startsWith('d') ? 86_400_000 : u.startsWith('h') ? 3_600_000 : u.startsWith('m') ? 60_000 : 1000
      ms += Number(n) * k
    }
    if (ms > 0) return now + ms
  }

  const clock = text.match(/resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
  if (clock) {
    let h = Number(clock[1])
    const m = Number(clock[2] ?? 0)
    const ap = clock[3]?.toLowerCase()
    if (ap === 'pm' && h < 12) h += 12
    if (ap === 'am' && h === 12) h = 0
    if (h < 24 && m < 60) {
      const d = new Date(now)
      d.setHours(h, m, 0, 0)
      if (d.getTime() <= now) d.setDate(d.getDate() + 1)
      return d.getTime()
    }
  }
  return undefined
}

/** Waits with growing gaps when no reset time is given: base, 2×base, 4×base … capped at 8×base. */
export function backoff(step: number, baseMs: number): number {
  return baseMs * 2 ** Math.min(step, 3)
}
