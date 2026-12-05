import { ref } from 'vue'
import { getJson, postJson } from '@/lib/http'
import type { Flow } from '@shared/types'

export function useFlows(key: () => string | undefined) {
  const flows = ref<Flow[]>([])
  const tracing = ref(false)
  const error = ref<string | null>(null)

  async function load() {
    if (key()) flows.value = await getJson<Flow[]>(`/reviews/${key()}/flows`)
  }

  async function trace(question: string) {
    tracing.value = true
    error.value = null
    try {
      const f = await postJson<Flow>(`/reviews/${key()}/flows`, { question })
      flows.value = [f, ...flows.value]
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      tracing.value = false
    }
  }

  return { flows, tracing, error, load, trace }
}
