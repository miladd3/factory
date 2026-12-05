import { getJson, query } from '@/lib/http'
import type { HoverInfo } from '@shared/types'

/** Hover info per symbol. Cached labels come back instantly; missing ones are generated on demand. */
export function useHover(key: () => string | undefined) {
  const cache = new Map<string, Promise<HoverInfo | null>>()

  function get(file: string, symbol: string, generate: boolean): Promise<HoverInfo | null> {
    const k = `${file}|${symbol}|${generate}`
    if (!cache.has(k)) {
      const p = getJson<HoverInfo | null>(`/reviews/${key()}/hover?${query({ file, symbol, generate: generate ? 1 : undefined })}`)
      p.catch(() => cache.delete(k))
      cache.set(k, p)
    }
    return cache.get(k)!
  }

  function clear() {
    cache.clear()
  }

  return { get, clear }
}
