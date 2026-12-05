// Live updates from the server (Server-Sent Events). One shared connection for the whole app.
import type { ServerEvent } from '@shared/types'

type Listener = (e: ServerEvent) => void
const listeners = new Set<Listener>()
let source: EventSource | null = null

function connect() {
  source = new EventSource('/api/events')
  source.onmessage = (m) => {
    const e = JSON.parse(m.data) as ServerEvent
    for (const l of listeners) l(e)
  }
  // EventSource reconnects by itself after network errors.
}

export function onServerEvent(l: Listener): () => void {
  if (!source) connect()
  listeners.add(l)
  return () => listeners.delete(l)
}
