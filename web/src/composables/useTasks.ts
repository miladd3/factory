import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import { getJson, postJson, query } from '@/lib/http'
import { useServerEvents } from './useServerEvents'
import type { Task } from '@shared/types'

/** Tasks of one repo (or of every repo, with `all`), kept fresh by server events. */
export function useTasks(repoId: Ref<number | null>, opts: { all?: boolean } = {}) {
  const tasks = ref<Task[]>([])
  const error = ref<string | null>(null)
  let pending: ReturnType<typeof setTimeout> | undefined

  async function load() {
    if (!repoId.value && !opts.all) return void (tasks.value = [])
    try {
      tasks.value = await getJson<Task[]>(opts.all ? '/tasks' : `/tasks?${query({ repo: repoId.value! })}`)
      error.value = null
    } catch (e) {
      error.value = (e as Error).message
    }
  }
  watch(repoId, load, { immediate: true })
  useServerEvents((e) => {
    if (e.type !== 'task' && e.type !== 'run') return
    clearTimeout(pending)
    pending = setTimeout(load, 150)
  })
  // "Paused until" times pass without an event; re-read now and then.
  const tick = setInterval(load, 60_000)
  onUnmounted(() => clearInterval(tick))

  async function create(input: { title: string; body: string; start: boolean; repoId?: number }) {
    const t = await postJson<Task>('/tasks', { repoId: input.repoId ?? repoId.value, ...input })
    await load()
    return t
  }

  return { tasks, error, load, create, count: computed(() => tasks.value.length) }
}
