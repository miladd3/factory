<script setup lang="ts">
import type { ChangeKind, HoverInfo } from '@shared/types'

defineProps<{ symbol: string; info: HoverInfo | null; loading: boolean; labeling: boolean }>()
const emit = defineEmits<{ ask: []; fix: [] }>()

const CHANGE_TEXT: Record<ChangeKind, string> = { added: 'added by this change', changed: 'changed by this change', used: 'only used here' }
</script>

<template>
  <div class="symbol-hover-card">
    <header class="symbol-hover-card-header">
      <span v-if="info?.label" class="symbol-hover-card-word">{{ info.label.word }}</span>
      <span v-else-if="labeling || loading" class="symbol-hover-card-word symbol-hover-card-word--loading">…</span>
      <code class="symbol-hover-card-name">{{ symbol }}</code>
    </header>
    <p v-if="info?.label" class="symbol-hover-card-sentence">{{ info.label.sentence }}</p>
    <p v-else-if="labeling" class="symbol-hover-card-sentence symbol-hover-card-sentence--muted">Labeling…</p>
    <footer v-if="info" class="symbol-hover-card-footer">
      <span class="symbol-hover-card-change" :class="`symbol-hover-card-change--${info.change}`">{{ CHANGE_TEXT[info.change] }}</span>
      <span v-if="info.definedIn" class="symbol-hover-card-where">{{ info.definedIn.file }}:{{ info.definedIn.line }}</span>
    </footer>
    <div class="symbol-hover-card-actions">
      <button class="symbol-hover-card-ask" type="button" @click="emit('ask')">Ask about this</button>
      <button class="symbol-hover-card-ask" type="button" @click="emit('fix')">Fix this…</button>
    </div>
  </div>
</template>

<style scoped>
.symbol-hover-card {
  width: 330px;
  padding: var(--space-3) var(--space-4);
  background: var(--color-select);
  color: var(--color-select-text);
  font-family: var(--font-ui);
  font-size: var(--text-sm);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.symbol-hover-card-header { display: flex; align-items: baseline; gap: var(--space-2); }
.symbol-hover-card-word {
  font-family: var(--font-name);
  font-size: var(--text-lg);
  font-weight: 700;
}
.symbol-hover-card-word--loading { opacity: 0.6; }
.symbol-hover-card-name { font-family: var(--font-name); opacity: 0.75; }
.symbol-hover-card-sentence { margin: 0; font-size: var(--text-md); line-height: 1.5; }
.symbol-hover-card-sentence--muted { opacity: 0.7; }
.symbol-hover-card-footer {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  padding-top: var(--space-2);
  border-top: 1px solid var(--color-select-divider);
  font-size: var(--text-xs);
}
.symbol-hover-card-change { font-weight: 700; }
.symbol-hover-card-where { font-family: var(--font-name); opacity: 0.75; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.symbol-hover-card-actions { display: flex; gap: var(--space-4); }
.symbol-hover-card-ask {
  padding: 0;
  border: none;
  background: none;
  color: inherit;
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
</style>
