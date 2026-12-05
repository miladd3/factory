// Small display helpers.
import type { TaskState } from '@shared/types'

export function clock(ms: number): string {
  const d = new Date(ms)
  const sameDay = d.toDateString() === new Date().toDateString()
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  return sameDay ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`
}

export function ago(iso: string): string {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export const STATE_LABEL: Record<TaskState, string> = {
  backlog: 'Backlog',
  speccing: 'Writing spec',
  awaiting_spec_approval: 'Spec to approve',
  implementing: 'Implementing',
  verifying: 'Verifying',
  awaiting_review: 'Ready for review',
  ready_to_merge: 'Ready to merge',
  done: 'Done',
  blocked: 'Question for you',
  failed: 'Failed',
}

/** States where the task waits for the human. */
export const NEEDS_YOU: TaskState[] = ['awaiting_spec_approval', 'blocked', 'awaiting_review', 'ready_to_merge', 'failed']
