import { computed, ref } from 'vue'
import { getJson, postJson } from '@/lib/http'
import type { AskThread } from '@shared/types'

type Target = { file: string; symbol: string }
/** A question sent for one name: waiting for its answer, or failed with `error`. */
type Pending = { question: string; error: string | null }

const targetKey = (t: Target) => `${t.file}|${t.symbol}`

export function useAsk(key: () => string | undefined) {
  const threads = ref<AskThread[]>([])
  const active = ref<Target | null>(null)
  /** Pending questions per name, so opening another name doesn't show this one's question. */
  const pending = ref(new Map<string, Pending>())
  /** Bumped on every "ask about X" click, so the panel focuses its input even if X is already open. */
  const focusRequest = ref(0)

  const thread = computed(() =>
    active.value ? threads.value.find((t) => t.file === active.value!.file && t.symbol === active.value!.symbol) : undefined)
  const activePending = computed(() => (active.value ? pending.value.get(targetKey(active.value)) : undefined))
  /** The active name's question is waiting for an answer. */
  const sending = computed(() => !!activePending.value && !activePending.value.error)
  const pendingQuestion = computed(() => activePending.value?.question ?? null)
  const sendError = computed(() => activePending.value?.error ?? null)

  async function load() {
    if (key()) threads.value = await getJson<AskThread[]>(`/reviews/${key()}/threads`)
  }

  function focus(file: string, symbol: string) {
    active.value = { file, symbol }
    focusRequest.value++
  }

  async function send(question: string) {
    const target = active.value
    if (!target || sending.value) return
    const k = targetKey(target)
    const threadId = thread.value?.id
    pending.value.set(k, { question, error: null })
    try {
      const t = await postJson<AskThread>(`/reviews/${key()}/ask`, {
        threadId, file: target.file, symbol: target.symbol, question,
      })
      threads.value = [t, ...threads.value.filter((x) => x.id !== t.id)]
      pending.value.delete(k)
    } catch (e) {
      pending.value.set(k, { question, error: (e as Error).message })
    }
  }

  return { threads, active, thread, sending, pendingQuestion, sendError, focusRequest, load, focus, send }
}
