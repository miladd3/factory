<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AppBar from '@/components/AppBar.vue'
import BaseButton from '@/components/BaseButton.vue'
import StageStrip from '@/components/StageStrip.vue'
import SpecPanel from '@/components/SpecPanel.vue'
import VerifyPanel from '@/components/VerifyPanel.vue'
import RunList from '@/components/RunList.vue'
import { useTask, type TaskAction } from '@/composables/useTask'
import { STATE_LABEL, NEEDS_YOU, ago, clock } from '@/lib/format'
import type { Gate } from '@shared/types'

const route = useRoute()
const router = useRouter()
const taskId = computed(() => Number(route.params.id))

const {
  task, loadError, loading, stages, busy, actionError, mergeByHand,
  start, approveSpec, requestSpecChanges, answer, retry, merge, remove,
  logs, logErrors, openRuns, toggleRun,
} = useTask(() => taskId.value)

const AI_DOING: Partial<Record<string, string>> = {
  speccing: 'The AI is writing the spec. You will be asked to approve it.',
  implementing: 'The AI is writing the code.',
  verifying: 'The AI is running the checks and reviewing the code.',
}
const GATE: Record<Gate, string> = { spec_approval: 'Spec', code_review: 'Code review', merge: 'Merge' }

const needsYou = computed(() => !!task.value && NEEDS_YOU.includes(task.value.state))

// Local form state for the gates.
const changesOpen = ref(false)
const changesText = ref('')
const answerText = ref('')
const confirmDelete = ref(false)
watch(() => task.value?.state, () => {
  changesOpen.value = false
  confirmDelete.value = false
})

function errorFor(action: TaskAction): string | null {
  return actionError.value?.action === action ? actionError.value.message : null
}

async function sendChanges() {
  const comment = changesText.value.trim()
  if (!comment) return
  if (await requestSpecChanges(comment)) {
    changesText.value = ''
    changesOpen.value = false
  }
}

async function sendAnswer() {
  const text = answerText.value.trim()
  if (!text) return
  if (await answer(text)) answerText.value = ''
}

async function doDelete() {
  if (await remove()) router.push('/')
}
</script>

<template>
  <div class="task-view">
    <AppBar :settings-to="task ? `/repos/${task.repo.id}/settings` : undefined" />

    <main class="task-view-main">
      <p v-if="loading" class="task-view-status">Loading task…</p>
      <p v-else-if="loadError && !task" class="task-view-status task-view-status--error">
        Could not load task #{{ taskId }}: {{ loadError }}
      </p>

      <template v-if="task">
        <header class="task-view-header">
          <h1 class="task-view-title">
            <span class="task-view-id">#{{ task.id }}</span>
            {{ task.title }}
          </h1>
          <div class="task-view-meta">
            <span
              class="task-view-state"
              :class="{
                'task-view-state--needs-you': needsYou && task.state !== 'failed',
                'task-view-state--failed': task.state === 'failed',
                'task-view-state--done': task.state === 'done',
              }"
            >{{ STATE_LABEL[task.state] }}</span>
            <span class="task-view-repo">{{ task.repo.name }}</span>
            <code v-if="task.branch" class="task-view-branch">{{ task.branch }}</code>
            <a v-if="task.pr" class="task-view-pr" :href="task.pr.url" target="_blank" rel="noopener">PR #{{ task.pr.number }}</a>
          </div>
        </header>

        <StageStrip class="task-view-stages" :stages="stages" />

        <p v-if="task.limitUntil" class="task-view-limit" role="status">
          Paused for the plan limit until {{ clock(task.limitUntil) }}. It resumes by itself.
        </p>

        <!-- What happens next: the one place to act. -->
        <section
          class="task-view-action"
          :class="{ 'task-view-action--needs-you': needsYou }"
          aria-labelledby="task-view-action-title"
        >
          <template v-if="task.state === 'backlog'">
            <h2 id="task-view-action-title" class="task-view-action-title">Not started</h2>
            <p class="task-view-action-text">Start it and the AI writes a spec for you to approve.</p>
            <div class="task-view-buttons">
              <BaseButton variant="primary" class="task-view-button" :disabled="!!busy" @click="start">Start</BaseButton>
            </div>
            <p v-if="errorFor('start')" class="task-view-error" role="alert">{{ errorFor('start') }}</p>
          </template>

          <template v-else-if="AI_DOING[task.state]">
            <h2 id="task-view-action-title" class="task-view-action-title">{{ STATE_LABEL[task.state] }}</h2>
            <p class="task-view-action-text">{{ AI_DOING[task.state] }}</p>
          </template>

          <template v-else-if="task.state === 'awaiting_spec_approval'">
            <h2 id="task-view-action-title" class="task-view-action-title">Approve the spec</h2>
            <p class="task-view-action-text">Read the spec below. Approve it to start the build, or ask for changes.</p>
            <div class="task-view-buttons">
              <BaseButton variant="primary" class="task-view-button" :disabled="!!busy" @click="approveSpec">Approve spec</BaseButton>
              <BaseButton
                class="task-view-button"
                :disabled="!!busy"
                :aria-expanded="changesOpen"
                @click="changesOpen = !changesOpen"
              >Request changes</BaseButton>
            </div>
            <form v-if="changesOpen" class="task-view-form" @submit.prevent="sendChanges">
              <label class="task-view-label" for="task-view-changes">What should change?</label>
              <textarea
                id="task-view-changes"
                v-model="changesText"
                class="task-view-textarea"
                rows="4"
                required
              />
              <div class="task-view-buttons">
                <BaseButton type="submit" variant="primary" class="task-view-button" :disabled="!!busy || !changesText.trim()">Send</BaseButton>
                <BaseButton class="task-view-button" @click="changesOpen = false">Cancel</BaseButton>
              </div>
            </form>
            <p v-if="errorFor('spec')" class="task-view-error" role="alert">{{ errorFor('spec') }}</p>
          </template>

          <template v-else-if="task.state === 'blocked'">
            <h2 id="task-view-action-title" class="task-view-action-title">The agent has a question</h2>
            <p class="task-view-question">{{ task.question || 'The agent stopped and needs input.' }}</p>
            <form class="task-view-form" @submit.prevent="sendAnswer">
              <label class="task-view-label" for="task-view-answer">Your answer</label>
              <textarea id="task-view-answer" v-model="answerText" class="task-view-textarea" rows="4" required />
              <div class="task-view-buttons">
                <BaseButton type="submit" variant="primary" class="task-view-button" :disabled="!!busy || !answerText.trim()">Send answer</BaseButton>
              </div>
            </form>
            <p v-if="errorFor('answer')" class="task-view-error" role="alert">{{ errorFor('answer') }}</p>
          </template>

          <template v-else-if="task.state === 'awaiting_review'">
            <h2 id="task-view-action-title" class="task-view-action-title">Review the code</h2>
            <p class="task-view-action-text">The checks passed. Review the important files, then approve or ask for changes.</p>
            <div class="task-view-buttons">
              <RouterLink
                v-if="task.reviewKey"
                class="task-view-link-button"
                :to="`/review?key=${encodeURIComponent(task.reviewKey)}`"
              >Open review</RouterLink>
              <span v-else class="task-view-action-text">The review is being prepared.</span>
            </div>
          </template>

          <template v-else-if="task.state === 'ready_to_merge'">
            <h2 id="task-view-action-title" class="task-view-action-title">Ready to merge</h2>
            <p class="task-view-action-text">
              The code is approved.
              <template v-if="task.pr">
                Merge <a class="task-view-pr" :href="task.pr.url" target="_blank" rel="noopener">PR #{{ task.pr.number }}</a> here or on GitHub.
              </template>
              <template v-else>Merge branch <code class="task-view-branch">{{ task.branch }}</code> into <code class="task-view-branch">{{ task.base }}</code>.</template>
            </p>
            <div class="task-view-buttons">
              <BaseButton variant="primary" class="task-view-button" :disabled="!!busy" @click="merge()">Merge</BaseButton>
            </div>
            <div v-if="mergeByHand" class="task-view-merge-hand" role="alert">
              <p class="task-view-action-text">Factory could not merge this branch itself:</p>
              <p class="task-view-command">{{ mergeByHand }}</p>
              <div class="task-view-buttons">
                <BaseButton class="task-view-button" :disabled="!!busy" @click="merge(true)">I merged it myself</BaseButton>
              </div>
            </div>
            <p v-if="errorFor('merge')" class="task-view-error" role="alert">{{ errorFor('merge') }}</p>
          </template>

          <template v-else-if="task.state === 'failed'">
            <h2 id="task-view-action-title" class="task-view-action-title">Failed</h2>
            <p class="task-view-failure">{{ task.error || 'The run failed without an error message.' }}</p>
            <div class="task-view-buttons">
              <BaseButton variant="primary" class="task-view-button" :disabled="!!busy" @click="retry">Retry</BaseButton>
            </div>
            <p v-if="errorFor('retry')" class="task-view-error" role="alert">{{ errorFor('retry') }}</p>
          </template>

          <template v-else-if="task.state === 'done'">
            <h2 id="task-view-action-title" class="task-view-action-title">Merged</h2>
            <p class="task-view-action-text">
              <template v-if="task.pr">
                <a class="task-view-pr" :href="task.pr.url" target="_blank" rel="noopener">PR #{{ task.pr.number }}</a> is merged.
              </template>
              <template v-else>
                <code class="task-view-branch">{{ task.branch }}</code> is merged into <code class="task-view-branch">{{ task.base }}</code>.
              </template>
            </p>
          </template>

          <div v-if="task.state !== 'done'" class="task-view-delete">
            <BaseButton
              v-if="!confirmDelete"
              variant="ghost"
              class="task-view-button task-view-delete-button"
              :disabled="!!busy"
              @click="confirmDelete = true"
            >Delete</BaseButton>
            <template v-else>
              <span class="task-view-delete-ask">Delete this task and its branch work?</span>
              <BaseButton variant="danger" class="task-view-button" :disabled="!!busy" @click="doDelete">Yes, delete</BaseButton>
              <BaseButton class="task-view-button" @click="confirmDelete = false">Cancel</BaseButton>
            </template>
            <p v-if="errorFor('delete')" class="task-view-error" role="alert">{{ errorFor('delete') }}</p>
          </div>
        </section>

        <section v-if="task.body" class="task-view-section" aria-labelledby="task-view-body-title">
          <h2 id="task-view-body-title" class="task-view-section-title">Task</h2>
          <p class="task-view-body">{{ task.body }}</p>
        </section>

        <SpecPanel v-if="task.spec" class="task-view-panel" :spec="task.spec" />

        <section v-if="task.feedback.length" class="task-view-section" aria-labelledby="task-view-feedback-title">
          <h2 id="task-view-feedback-title" class="task-view-section-title">Feedback</h2>
          <p class="task-view-action-text">The next run will get this feedback:</p>
          <ul class="task-view-list">
            <li v-for="(f, i) in task.feedback" :key="i" class="task-view-list-item task-view-feedback">{{ f }}</li>
          </ul>
        </section>

        <VerifyPanel v-if="task.verify" class="task-view-panel" :report="task.verify" />

        <RunList
          class="task-view-panel"
          :runs="task.runs"
          :open="openRuns"
          :logs="logs"
          :log-errors="logErrors"
          @toggle="toggleRun"
        />

        <section v-if="task.approvals.length" class="task-view-section" aria-labelledby="task-view-approvals-title">
          <h2 id="task-view-approvals-title" class="task-view-section-title">Approvals</h2>
          <ul class="task-view-list">
            <li v-for="(a, i) in task.approvals" :key="i" class="task-view-list-item task-view-approval">
              <span class="task-view-approval-gate">{{ GATE[a.gate] }}</span>
              <span
                class="task-view-approval-decision"
                :class="`task-view-approval-decision--${a.decision}`"
              >{{ a.decision === 'approved' ? 'Approved' : 'Changes requested' }}</span>
              <span class="task-view-approval-time">{{ ago(a.at) }}</span>
              <p v-if="a.comment" class="task-view-approval-comment">{{ a.comment }}</p>
            </li>
          </ul>
        </section>
      </template>
    </main>
  </div>
</template>

<style scoped>
.task-view { min-height: 100%; background: var(--color-bg); }
.task-view-main {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 1000px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
  min-width: 0;
}
.task-view-status { margin: 0; color: var(--color-text-muted); }
.task-view-status--error { color: var(--color-important); }

.task-view-header { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
.task-view-title {
  margin: 0;
  font-family: var(--font-name);
  font-size: 22px;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.task-view-id { color: var(--color-text-muted); font-weight: 400; }
.task-view-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
}
.task-view-state {
  padding: 2px var(--space-2);
  border: 1px solid var(--color-text);
  font-weight: 700;
}
.task-view-state--needs-you { background: var(--color-accent); border-color: var(--color-accent); color: var(--color-accent-text); }
.task-view-state--failed { border-color: var(--color-important); color: var(--color-important); background: var(--color-important-soft); }
.task-view-state--done { border-color: var(--color-ok); color: var(--color-ok); background: var(--color-ok-soft); }
.task-view-repo { color: var(--color-text-muted); }
.task-view-branch { font-family: var(--font-name); font-size: var(--text-sm); overflow-wrap: anywhere; }
.task-view-pr { color: var(--color-text); font-weight: 600; }

.task-view-limit {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--color-warn);
  background: var(--color-warn-soft);
  color: var(--color-text);
  font-weight: 600;
}

.task-view-action {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}
.task-view-action--needs-you { border: 2px solid var(--color-text); }
.task-view-action-title { margin: 0; font-size: var(--text-lg); }
.task-view-action-text { margin: 0; overflow-wrap: anywhere; }
.task-view-buttons { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.task-view-button { min-height: 36px; padding: 0 var(--space-4); font-size: var(--text-md); }
.task-view-link-button {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 var(--space-4);
  border: 1px solid var(--color-accent);
  background: var(--color-accent);
  color: var(--color-accent-text);
  font-weight: 500;
  text-decoration: none;
  &:hover { background: color-mix(in srgb, var(--color-accent) 88%, black); }
}
.task-view-question {
  margin: 0;
  padding: var(--space-3) var(--space-4);
  border-left: 4px solid var(--color-text);
  background: var(--color-surface-2);
  font-size: var(--text-lg);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.task-view-form { display: flex; flex-direction: column; gap: var(--space-2); }
.task-view-label { font-weight: 600; font-size: var(--text-sm); }
.task-view-textarea {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  border-radius: 0;
  background: var(--color-surface);
  resize: vertical;
  &:focus { border-color: var(--color-text); }
}
.task-view-error, .task-view-failure {
  margin: 0;
  color: var(--color-important);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.task-view-failure { padding: var(--space-3); border: 1px solid var(--color-important); background: var(--color-important-soft); }
.task-view-merge-hand {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border: 1px solid var(--color-warn);
  background: var(--color-warn-soft);
}
.task-view-command {
  margin: 0;
  font-family: var(--font-code);
  font-size: var(--text-sm);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.task-view-delete {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding-top: var(--space-3);
  border-top: 1px solid var(--color-border);
}
.task-view-delete-button { color: var(--color-important); padding: 0 var(--space-2); }
.task-view-delete-ask { font-size: var(--text-sm); flex-basis: 100%; }
.task-view-delete .task-view-error { flex-basis: 100%; }

.task-view-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}
.task-view-section-title { margin: 0; font-size: var(--text-lg); }
.task-view-body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.task-view-list { margin: 0; padding: 0; list-style: none; border: 1px solid var(--color-border); }
.task-view-list-item {
  padding: var(--space-2) var(--space-3);
  overflow-wrap: anywhere;
  & + & { border-top: 1px solid var(--color-border); }
}
.task-view-feedback { white-space: pre-wrap; }
.task-view-approval { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--space-1) var(--space-3); }
.task-view-approval-gate { font-weight: 600; }
.task-view-approval-decision--approved { color: var(--color-ok); }
.task-view-approval-decision--changes_requested { color: var(--color-important); }
.task-view-approval-time { margin-left: auto; font-size: var(--text-sm); color: var(--color-text-muted); }
.task-view-approval-comment { margin: 0; flex-basis: 100%; white-space: pre-wrap; color: var(--color-text-muted); }

@media (max-width: 760px) {
  .task-view-main { padding: var(--space-4) var(--space-4) var(--space-6); gap: var(--space-3); }
  .task-view-title { font-size: var(--text-lg); }
  .task-view-action, .task-view-section { padding: var(--space-3); }
  .task-view-button, .task-view-link-button { min-height: 40px; }
}
</style>
