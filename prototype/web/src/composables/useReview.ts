import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { getJson, patchJson, postJson, query } from '@/lib/http'
import type { FileClass, FileView, Review, ReviewRef } from '@shared/types'

export function useReview() {
  const review = ref<Review | null>(null)
  const error = ref<string | null>(null)
  const loading = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  const important = computed(() => review.value?.files.filter((f) => f.class === 'important') ?? [])
  const boring = computed(() => review.value?.files.filter((f) => f.class === 'boring') ?? [])
  const reviewedCount = computed(() => important.value.filter((f) => f.reviewed).length)
  const canApprove = computed(() => important.value.length === reviewedCount.value)

  function poll() {
    clearTimeout(timer)
    const r = review.value
    if (!r || (r.aiStatus !== 'pending' && r.labelsStatus !== 'pending')) return
    timer = setTimeout(async () => {
      review.value = await getJson<Review>(`/reviews/${r.key}`)
      poll()
    }, 2000)
  }
  onUnmounted(() => clearTimeout(timer))

  async function open(refIn: ReviewRef) {
    loading.value = true
    error.value = null
    try {
      review.value = await postJson<Review>('/reviews', refIn)
      poll()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  async function update(patch: { path: string; override?: FileClass | null; reviewed?: boolean }) {
    review.value = await patchJson<Review>(`/reviews/${review.value!.key}/files`, patch)
  }

  async function decide(decision: 'approved' | 'changes_requested') {
    review.value = await postJson<Review>(`/reviews/${review.value!.key}/decision`, { decision })
  }

  async function retryAi() {
    review.value = await postJson<Review>(`/reviews/${review.value!.key}/retry`)
    poll()
  }

  return { review, error, loading, important, boring, reviewedCount, canApprove, open, update, decide, retryAi }
}

export function useFileView(key: () => string | undefined) {
  const cache = new Map<string, FileView>()
  const view = shallowRef<FileView | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function load(path: string) {
    const k = key()
    if (!k) return
    error.value = null
    if (cache.has(path)) return void (view.value = cache.get(path)!)
    loading.value = true
    try {
      const v = await getJson<FileView>(`/reviews/${k}/file?${query({ path })}`)
      cache.set(path, v)
      view.value = v
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }
  return { view, loading, error, load }
}
