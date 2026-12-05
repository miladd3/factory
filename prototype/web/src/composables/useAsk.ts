import { computed, ref } from 'vue'
import { getJson, postJson } from '@/lib/http'
import type { AskThread } from '@shared/types'

export function useAsk(key: () => string | undefined) {
  const threads = ref<AskThread[]>([])
  const active = ref<{ file: string; symbol: string } | null>(null)
  const sending = ref(false)
  const pendingQuestion = ref<string | null>(null)
  /** Bumped on every "ask about X" click, so the panel focuses its input even if X is already open. */
  const focusRequest = ref(0)

  const thread = computed(() =>
    active.value ? threads.value.find((t) => t.file === active.value!.file && t.symbol === active.value!.symbol) : undefined)

  async function load() {
    if (key()) threads.value = await getJson<AskThread[]>(`/reviews/${key()}/threads`)
  }

  function focus(file: string, symbol: string) {
    active.value = { file, symbol }
    focusRequest.value++
  }

  async function send(question: string) {
    if (!active.value || sending.value) return
    sending.value = true
    pendingQuestion.value = question
    try {
      const t = await postJson<AskThread>(`/reviews/${key()}/ask`, {
        threadId: thread.value?.id, file: active.value.file, symbol: active.value.symbol, question,
      })
      threads.value = [t, ...threads.value.filter((x) => x.id !== t.id)]
    } finally {
      sending.value = false
      pendingQuestion.value = null
    }
  }

  return { threads, active, thread, sending, pendingQuestion, focusRequest, load, focus, send }
}
