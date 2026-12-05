<script setup lang="ts">
import { computed } from 'vue'
import { NEEDS_YOU, STATE_LABEL, clock } from '@/lib/format'
import type { Task } from '@shared/types'

const props = defineProps<{ task: Task }>()
const needsYou = computed(() => NEEDS_YOU.includes(props.task.state))
</script>

<template>
  <RouterLink
    :to="`/tasks/${task.id}`"
    class="task-card"
    :class="{ 'task-card--needs-you': needsYou, 'task-card--failed': task.state === 'failed', 'task-card--done': task.state === 'done' }"
  >
    <span class="task-card-top">
      <span class="task-card-id">#{{ task.id }}</span>
      <span class="task-card-state">{{ STATE_LABEL[task.state] }}</span>
    </span>
    <span class="task-card-title">{{ task.title }}</span>
    <span v-if="task.limitUntil" class="task-card-paused">Paused until {{ clock(task.limitUntil) }}</span>
    <span v-if="needsYou" class="task-card-needs">Needs you</span>
  </RouterLink>
</template>

<style scoped>
.task-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-3);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  text-decoration: none;
  &:hover { border-color: var(--color-select); }
  &:focus-visible { outline-offset: 0; }
}
.task-card--needs-you { border-color: var(--color-text); box-shadow: inset 3px 0 0 var(--color-text); }
.task-card--failed { border-color: var(--color-important); box-shadow: inset 3px 0 0 var(--color-important); }
.task-card--done { color: var(--color-text-muted); }
.task-card-top { display: flex; justify-content: space-between; gap: var(--space-2); font-size: var(--text-xs); }
.task-card-id { font-family: var(--font-name); color: var(--color-text-muted); }
.task-card-state { color: var(--color-text-muted); }
.task-card--failed .task-card-state { color: var(--color-important); font-weight: 700; }
.task-card-title { font-family: var(--font-name); font-size: var(--text-sm); font-weight: 600; overflow-wrap: anywhere; }
.task-card-paused { font-size: var(--text-xs); font-weight: 700; color: var(--color-warn); }
.task-card-needs { align-self: flex-start; padding: 1px 6px; background: var(--color-text); color: var(--color-bg); font-size: var(--text-xs); font-weight: 700; }
</style>
