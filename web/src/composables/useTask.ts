// One pipeline task: load it, act on its gates, follow its runs live (SPEC §5).
import { computed, reactive, ref, watch } from 'vue'
import { deleteJson, getJson, HttpError, postJson } from '@/lib/http'
import { useServerEvents } from '@/composables/useServerEvents'
import { NEEDS_YOU } from '@/lib/format'
import type { RunEvent, RunStage, TaskDetail, TaskState } from '@shared/types'

export type StageStatus = 'done' | 'current' | 'waiting' | 'failed'
export interface StageItem {
  id: 'spec' | 'build' | 'verify' | 'review' | 'merge'
  label: string
  status: StageStatus
  /** The current stage waits for the human. */
  needsYou: boolean
}

export type TaskAction = 'start' | 'spec' | 'answer' | 'retry' | 'merge' | 'delete'

const STAGES: { id: StageItem['id']; label: string }[] = [
  { id: 'spec', label: 'Spec' },
  { id: 'build', label: 'Build' },
  { id: 'verify', label: 'Verify' },
  { id: 'review', label: 'Review' },
  { id: 'merge', label: 'Merge' },
]

/** Index of the stage each state sits in; -1 = not started, 5 = all done. */
const STATE_STAGE: Record<Exclude<TaskState, 'failed'>, number> = {
  backlog: -1,
  speccing: 0,
  awaiting_spec_approval: 0,
  implementing: 1,
  blocked: 1,
  verifying: 2,
  awaiting_review: 3,
  ready_to_merge: 4,
  done: 5,
}
const RUN_STAGE_INDEX: Record<RunStage, number> = { spec: 0, implement: 1, verify: 2 }

export function stagesFor(task: TaskDetail): StageItem[] {
  const state = task.state
  const failed = state === 'failed'
  const at = state === 'failed'
    ? (task.runs[0] ? RUN_STAGE_INDEX[task.runs[0].stage] : 1)
    : STATE_STAGE[state]
  const needsYou = NEEDS_YOU.includes(task.state) && !failed
  return STAGES.map((s, i) => ({
    ...s,
    status: i < at ? 'done' : i > at ? 'waiting' : failed ? 'failed' : 'current',
    needsYou: i === at && needsYou,
  }))
}

export function useTask(id: () => number) {
  const task = ref<TaskDetail | null>(null)
  const loadError = ref<string | null>(null)
  const loading = ref(false)

  /** Which action is in flight, and the error of the last one that failed. */
  const busy = ref<TaskAction | null>(null)
  const actionError = ref<{ action: TaskAction; message: string } | null>(null)
  /** Local repo without a PR: the server asks the human to merge by hand. */
  const mergeByHand = ref<string | null>(null)

  const stages = computed(() => (task.value ? stagesFor(task.value) : []))

  let loadSeq = 0
  async function load() {
    const seq = ++loadSeq
    const taskId = id()
    loading.value = !task.value
    try {
      const t = await getJson<TaskDetail>(`/tasks/${taskId}`)
      if (seq !== loadSeq) return
      task.value = t
      loadError.value = null
      autoOpen(t)
    } catch (e) {
      if (seq === loadSeq) loadError.value = (e as Error).message
    } finally {
      if (seq === loadSeq) loading.value = false
    }
  }

  async function act(action: TaskAction, fn: () => Promise<unknown>): Promise<boolean> {
    busy.value = action
    actionError.value = null
    try {
      await fn()
      await load()
      return true
    } catch (e) {
      actionError.value = { action, message: (e as Error).message }
      return false
    } finally {
      busy.value = null
    }
  }

  const base = () => `/tasks/${id()}`
  const start = () => act('start', () => postJson(`${base()}/start`))
  const approveSpec = () => act('spec', () => postJson(`${base()}/spec`, { decision: 'approved' }))
  const requestSpecChanges = (comment: string) =>
    act('spec', () => postJson(`${base()}/spec`, { decision: 'changes_requested', comment }))
  const answer = (text: string) => act('answer', () => postJson(`${base()}/answer`, { answer: text }))
  const retry = () => act('retry', () => postJson(`${base()}/retry`))
  const remove = () => act('delete', () => deleteJson(base()))

  async function merge(force = false) {
    busy.value = 'merge'
    actionError.value = null
    try {
      await postJson(`${base()}/merge`, force ? { force: true } : {})
      mergeByHand.value = null
      await load()
      return true
    } catch (e) {
      const message = (e as Error).message
      if (!force && e instanceof HttpError && e.status === 409 && task.value?.state === 'ready_to_merge' && !task.value.pr) {
        mergeByHand.value = message
      } else {
        actionError.value = { action: 'merge', message }
      }
      return false
    } finally {
      busy.value = null
    }
  }

  // ------------------------------------------------------------ run logs

  const logs = reactive(new Map<number, RunEvent[]>())
  const logErrors = reactive(new Map<number, string>())
  const openRuns = reactive(new Set<number>())
  const autoOpened = new Set<number>()

  async function loadLog(runId: number) {
    const have = logs.get(runId) ?? []
    const after = have.length ? have[have.length - 1].id : 0
    try {
      const more = await getJson<RunEvent[]>(`/runs/${runId}/events?after=${after}`)
      logErrors.delete(runId)
      append(runId, more)
    } catch (e) {
      logErrors.set(runId, (e as Error).message)
    }
  }

  function append(runId: number, events: RunEvent[]) {
    const list = logs.get(runId) ?? []
    let last = list.length ? list[list.length - 1].id : 0
    const add = events.filter((ev) => ev.id > last && ((last = ev.id), true))
    if (add.length || !logs.has(runId)) logs.set(runId, [...list, ...add])
  }

  function toggleRun(runId: number) {
    if (openRuns.has(runId)) return void openRuns.delete(runId)
    openRuns.add(runId)
    void loadLog(runId)
  }

  /** Open the newest running run once, so the live log shows without a tap. */
  function autoOpen(t: TaskDetail) {
    const running = t.runs.find((r) => r.status === 'running')
    if (!running || autoOpened.has(running.id)) return
    autoOpened.add(running.id)
    if (!openRuns.has(running.id)) toggleRun(running.id)
  }

  // ------------------------------------------------------------ live updates

  useServerEvents((e) => {
    if (!('taskId' in e) || e.taskId !== id()) return
    if (e.type === 'task' || e.type === 'run') void load()
    else if (e.type === 'run_log' && logs.has(e.runId)) append(e.runId, [e.event])
  })

  watch(id, () => {
    task.value = null
    loadError.value = null
    actionError.value = null
    mergeByHand.value = null
    logs.clear()
    logErrors.clear()
    openRuns.clear()
    autoOpened.clear()
    void load()
  }, { immediate: true })

  return {
    task, loadError, loading, stages,
    busy, actionError, mergeByHand,
    load, start, approveSpec, requestSpecChanges, answer, retry, merge, remove,
    logs, logErrors, openRuns, toggleRun,
  }
}
