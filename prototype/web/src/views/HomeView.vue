<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { getJson, query } from '@/lib/http'
import BaseButton from '@/components/BaseButton.vue'

interface Recent { repo: string; base: string; head: string; at: string }

const router = useRouter()
const repo = ref('')
const base = ref('')
const head = ref('')
const branches = ref<string[]>([])
const branchError = ref<string | null>(null)
const recent = ref<Recent[]>([])

async function loadBranches() {
  branchError.value = null
  if (!repo.value.trim()) return
  try {
    const r = await getJson<{ branches: string[]; default: string }>(`/branches?${query({ repo: repo.value })}`)
    branches.value = r.branches
    if (!base.value) base.value = r.default
    if (!head.value) head.value = r.branches.find((b) => b !== r.default) ?? ''
  } catch (e) {
    branches.value = []
    branchError.value = (e as Error).message
  }
}

function openReview(r: { repo: string; base: string; head: string }) {
  router.push({ name: 'review', query: { repo: r.repo, base: r.base, head: r.head } })
}

onMounted(async () => {
  recent.value = await getJson<Recent[]>('/recent').catch(() => [])
  repo.value = recent.value[0]?.repo ?? ''
  if (repo.value) loadBranches()
})
</script>

<template>
  <div class="home-view">
    <div class="home-view-card">
      <h1 class="home-view-title">Review a branch</h1>
      <p class="home-view-lead">Important code shown in full, boring code summarized, and every symbol explained on hover.</p>

      <form class="home-view-form" @submit.prevent="openReview({ repo, base, head })">
        <label class="home-view-field">
          <span>Repository path</span>
          <input v-model="repo" placeholder="/home/you/code/project" required @change="loadBranches" />
        </label>
        <p v-if="branchError" class="home-view-error">{{ branchError }}</p>
        <div class="home-view-row">
          <label class="home-view-field">
            <span>Base</span>
            <input v-model="base" list="home-view-branches" placeholder="main" />
          </label>
          <label class="home-view-field">
            <span>Head (branch to review)</span>
            <input v-model="head" list="home-view-branches" placeholder="feature-branch" required />
          </label>
        </div>
        <datalist id="home-view-branches">
          <option v-for="b in branches" :key="b" :value="b" />
        </datalist>
        <BaseButton type="submit" variant="primary" class="home-view-submit">Open review</BaseButton>
      </form>

      <section v-if="recent.length" class="home-view-recent">
        <h2 class="home-view-recent-title">Recent</h2>
        <button v-for="r in recent" :key="r.repo + r.head" class="home-view-recent-item" type="button" @click="openReview(r)">
          <code>{{ r.head }}</code>
          <span>{{ r.repo }}</span>
        </button>
      </section>
    </div>
  </div>
</template>

<style scoped>
.home-view { min-height: 100%; display: grid; place-items: center; padding: var(--space-6) var(--space-4); }
.home-view-card { width: min(560px, 100%); display: flex; flex-direction: column; gap: var(--space-4); }
.home-view-title { margin: 0; font-family: var(--font-name); font-size: 34px; font-weight: 600; letter-spacing: -0.02em; }
.home-view-lead { margin: 0; color: var(--color-text-muted); }
.home-view-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}
.home-view-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-3); }
.home-view-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--text-sm);
  font-weight: 500;

  & input {
    padding: 8px 10px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-bg);
    font-family: var(--font-code);
    font-size: var(--text-sm);
  }
}
.home-view-error { margin: 0; color: var(--color-important); font-size: var(--text-sm); }
.home-view-submit { align-self: flex-end; }
.home-view-recent { display: flex; flex-direction: column; gap: 2px; }
.home-view-recent-title { margin: 0 0 4px; font-size: var(--text-sm); font-weight: 700; }
.home-view-recent-item {
  display: flex;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 6px var(--space-2);
  border: none;
  border-radius: var(--radius-sm);
  background: none;
  text-align: left;
  cursor: pointer;
  font-size: var(--text-sm);
  &:hover { background: var(--color-surface-2); }
  & code { font-family: var(--font-code); }
  & span { color: var(--color-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
}
</style>
