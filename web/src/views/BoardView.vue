<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import AppBar from '@/components/AppBar.vue'
import BaseButton from '@/components/BaseButton.vue'
import TabBar from '@/components/TabBar.vue'
import TaskCard from '@/components/TaskCard.vue'
import { useRepos } from '@/composables/useRepos'
import { useTasks } from '@/composables/useTasks'
import { NEEDS_YOU } from '@/lib/format'
import type { TaskState } from '@shared/types'

const COLUMNS: { id: string; label: string; states: TaskState[] }[] = [
  { id: 'backlog', label: 'Backlog', states: ['backlog'] },
  { id: 'spec', label: 'Spec', states: ['speccing', 'awaiting_spec_approval'] },
  { id: 'build', label: 'Build', states: ['implementing', 'verifying', 'blocked', 'failed'] },
  { id: 'review', label: 'Review', states: ['awaiting_review'] },
  { id: 'merge', label: 'Merge', states: ['ready_to_merge'] },
  { id: 'done', label: 'Done', states: ['done'] },
]

const { repos, current, load: loadRepos, select, add } = useRepos()
const repoId = computed(() => current.value?.id ?? null)
const { tasks, error, create } = useTasks(repoId)

const columns = computed(() => COLUMNS.map((c) => ({ ...c, tasks: tasks.value.filter((t) => c.states.includes(t.state)) })))
// Phones show one column at a time; start on the first that needs the human.
const chosen = ref<string | null>(null)
const activeColumn = computed({
  get: () => chosen.value ?? columns.value.find((c) => c.tasks.some((t) => NEEDS_YOU.includes(t.state)))?.id ?? 'backlog',
  set: (v: string) => (chosen.value = v),
})
const tabs = computed(() => columns.value.map((c) => ({ id: c.id, label: c.label, count: c.tasks.length })))

const title = ref('')
const body = ref('')
const busy = ref(false)
const formError = ref<string | null>(null)
async function submit(start: boolean) {
  if (!title.value.trim() || busy.value) return
  busy.value = true
  formError.value = null
  try {
    await create({ title: title.value, body: body.value, start })
    title.value = ''
    body.value = ''
    if (start) chosen.value = 'spec'
  } catch (e) {
    formError.value = (e as Error).message
  } finally {
    busy.value = false
  }
}

const addingRepo = ref(false)
const repoPath = ref('')
const repoError = ref<string | null>(null)
async function addRepo() {
  repoError.value = null
  try {
    await add(repoPath.value)
    repoPath.value = ''
    addingRepo.value = false
  } catch (e) {
    repoError.value = (e as Error).message
  }
}

onMounted(loadRepos)
</script>

<template>
  <div class="board-view">
    <AppBar :settings-to="current ? `/repos/${current.id}/settings` : undefined" />

    <main class="board-view-main">
      <section v-if="repos.length === 0 || addingRepo" class="board-view-onboard">
        <h1 class="board-view-title">{{ repos.length ? 'Add a repository' : 'Start with a repository' }}</h1>
        <p class="board-view-lead">A local git clone on this machine. Agents work in their own worktrees; your checkout is not touched.</p>
        <form class="board-view-repo-form" @submit.prevent="addRepo">
          <label class="board-view-field">
            <span>Repository path</span>
            <input v-model="repoPath" placeholder="/home/you/code/project" required />
          </label>
          <p v-if="repoError" class="board-view-error">{{ repoError }}</p>
          <div class="board-view-actions">
            <BaseButton v-if="repos.length" @click="addingRepo = false">Cancel</BaseButton>
            <BaseButton type="submit" variant="primary">Add repository</BaseButton>
          </div>
        </form>
      </section>

      <template v-else-if="current">
        <div class="board-view-top">
          <label class="board-view-repo">
            <span class="board-view-repo-label">Repository</span>
            <select :value="current.id" @change="select(Number(($event.target as HTMLSelectElement).value))">
              <option v-for="r in repos" :key="r.id" :value="r.id">{{ r.name }}</option>
            </select>
          </label>
          <button class="board-view-link" type="button" @click="addingRepo = true">Add repository</button>
        </div>

        <form class="board-view-new" @submit.prevent="submit(true)">
          <label class="board-view-field board-view-new-title">
            <span>New task</span>
            <input v-model="title" placeholder="What should be built or fixed?" />
          </label>
          <label class="board-view-field board-view-new-body">
            <span>Details (optional)</span>
            <textarea v-model="body" rows="2" placeholder="Context, constraints, links" />
          </label>
          <div class="board-view-actions">
            <BaseButton :disabled="busy || !title.trim()" @click="submit(false)">Add to backlog</BaseButton>
            <BaseButton type="submit" variant="primary" :disabled="busy || !title.trim()">Create and start</BaseButton>
          </div>
          <p v-if="formError" class="board-view-error">{{ formError }}</p>
        </form>

        <p v-if="error" class="board-view-error">{{ error }}</p>

        <section class="board-view-board" aria-label="Tasks">
          <div class="board-view-switch">
            <TabBar v-model="activeColumn" class="board-view-tabs" :tabs="tabs" />
          </div>
          <div class="board-view-columns">
            <section
              v-for="c in columns"
              :key="c.id"
              class="board-view-column"
              :class="{ 'board-view-column--active': c.id === activeColumn }"
              :aria-label="c.label"
            >
              <h2 class="board-view-column-title">{{ c.label }} <span>{{ c.tasks.length }}</span></h2>
              <p v-if="c.tasks.length === 0" class="board-view-empty">Nothing here.</p>
              <TaskCard v-for="t in c.tasks" :key="t.id" :task="t" />
            </section>
          </div>
        </section>
      </template>
    </main>
  </div>
</template>

<style scoped>
.board-view { min-height: 100dvh; display: flex; flex-direction: column; }
.board-view-main { flex: 1; display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-4); min-width: 0; }
.board-view-onboard { width: min(560px, 100%); margin: var(--space-6) auto; display: flex; flex-direction: column; gap: var(--space-3); }
.board-view-title { margin: 0; font-family: var(--font-name); font-size: 28px; font-weight: 600; letter-spacing: -0.02em; }
.board-view-lead { margin: 0; color: var(--color-text-muted); }
.board-view-repo-form, .board-view-new {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}
.board-view-new { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; align-items: end; }
.board-view-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--text-sm);
  font-weight: 500;
  & input, & textarea, & select {
    padding: 8px 10px;
    border: 1px solid var(--color-border);
    background: var(--color-bg);
    font-size: var(--text-sm);
    min-height: 36px;
    &:focus { outline: none; border-color: var(--color-select); box-shadow: inset 0 0 0 1px var(--color-select); }
  }
  & textarea { resize: vertical; }
}
.board-view-new-title input { font-family: var(--font-name); }
.board-view-actions { display: flex; gap: var(--space-2); justify-content: flex-end; flex-wrap: wrap; }
.board-view-error { margin: 0; color: var(--color-important); font-size: var(--text-sm); grid-column: 1 / -1; }
.board-view-top { display: flex; align-items: end; gap: var(--space-3); flex-wrap: wrap; }
.board-view-repo { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-sm); font-weight: 500;
  & select { min-height: 36px; padding: 0 var(--space-2); border: 1px solid var(--color-border); background: var(--color-surface); font-family: var(--font-name); }
}
.board-view-link { min-height: 36px; padding: 0; border: none; background: none; font-size: var(--text-sm); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
.board-view-switch { display: none; }
.board-view-columns { display: grid; grid-template-columns: repeat(6, minmax(200px, 1fr)); gap: var(--space-3); overflow-x: auto; padding-bottom: var(--space-2); }
.board-view-column { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
.board-view-column-title {
  margin: 0;
  padding-bottom: var(--space-2);
  border-bottom: 2px solid var(--color-text);
  font-family: var(--font-name);
  font-size: var(--text-sm);
  font-weight: 700;
  & span { font-weight: 400; color: var(--color-text-muted); margin-left: 4px; }
}
.board-view-empty { margin: 0; font-size: var(--text-sm); color: var(--color-text-muted); }

@media (max-width: 900px) {
  .board-view-new { grid-template-columns: 1fr; }
}
/* Phones: one column at a time, picked with the switch above it. */
@media (max-width: 760px) {
  .board-view-main { padding: var(--space-3); }
  .board-view-switch { display: block; overflow-x: auto; }
  .board-view-tabs { min-width: max-content; }
  .board-view-tabs :deep(.tab-bar-tab) { min-height: 36px; padding: 0 var(--space-3); }
  .board-view-columns { display: block; overflow: visible; }
  .board-view-column { display: none; }
  .board-view-column--active { display: flex; }
  .board-view-column-title { display: none; }
}
</style>
