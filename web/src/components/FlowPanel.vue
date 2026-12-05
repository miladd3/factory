<script setup lang="ts">
import { computed, ref } from 'vue'
import BaseButton from './BaseButton.vue'
import type { Flow, FlowStep } from '@shared/types'

const props = defineProps<{ flows: Flow[]; tracing: boolean; error: string | null }>()
const emit = defineEmits<{ trace: [question: string]; goto: [step: FlowStep] }>()

const question = ref('')
const openId = ref<number | null>(null)
const shown = computed(() => props.flows.find((f) => f.id === openId.value) ?? props.flows[0])
const verifiedCount = (f: Flow) => f.steps.filter((s) => s.verified).length

function submit() {
  const q = question.value.trim()
  if (!q || props.tracing) return
  emit('trace', q)
  openId.value = null
  question.value = ''
}
</script>

<template>
  <section class="flow-panel">
    <p v-if="flows.length === 0 && !tracing" class="flow-panel-hint">
      Ask what runs when something happens. You get the path through the code, with each step checked against it.
    </p>
    <form class="flow-panel-form" @submit.prevent="submit">
      <input
        v-model="question"
        class="flow-panel-input"
        placeholder="What runs when…"
        aria-label="Question about how the code runs"
      />
      <BaseButton type="submit" variant="primary" :disabled="tracing || !question.trim()">
        {{ tracing ? 'Tracing…' : 'Trace' }}
      </BaseButton>
    </form>
    <p v-if="error" class="flow-panel-error">{{ error }}</p>

    <div v-if="shown" class="flow-panel-flow">
      <p class="flow-panel-question">“{{ shown.question }}”</p>
      <ol class="flow-panel-steps">
        <li
          v-for="s in shown.steps"
          :key="s.n"
          class="flow-panel-step"
          :class="{ 'flow-panel-step--bad': !s.verified }"
        >
          <button class="flow-panel-step-button" type="button" :disabled="!s.exists" @click="emit('goto', s)">
            <span class="flow-panel-step-n">{{ s.n }}</span>
            <span class="flow-panel-step-body">
              <span class="flow-panel-step-text">{{ s.text }}</span>
              <code class="flow-panel-step-cite">{{ s.symbol }} in {{ s.file.split('/').pop() }}</code>
              <span v-if="s.note" class="flow-panel-step-note">⚠ {{ s.note }}</span>
            </span>
            <span class="flow-panel-step-mark">{{ s.verified ? '✓' : '⚠' }}</span>
          </button>
        </li>
      </ol>
      <p class="flow-panel-meta">{{ verifiedCount(shown) }} of {{ shown.steps.length }} steps checked against the code</p>
    </div>

    <details v-if="flows.length > 1" class="flow-panel-history">
      <summary>Earlier flows ({{ flows.length - 1 }})</summary>
      <button
        v-for="f in flows"
        :key="f.id"
        class="flow-panel-history-item"
        type="button"
        @click="openId = f.id"
      >{{ f.question }}</button>
    </details>
  </section>
</template>

<style scoped>
.flow-panel { display: flex; flex-direction: column; gap: var(--space-2); padding: 0 var(--space-3); }
.flow-panel-hint { margin: 0; font-size: var(--text-sm); color: var(--color-text-muted); }
.flow-panel-form { display: flex; gap: var(--space-2); }
.flow-panel-input {
  flex: 1;
  min-width: 0;
  padding: 6px var(--space-2);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  font-size: var(--text-sm);
}
.flow-panel-error { margin: 0; color: var(--color-important); font-size: var(--text-sm); }
.flow-panel-question { margin: var(--space-2) 0 0; font-size: var(--text-sm); font-style: italic; color: var(--color-text-muted); }
.flow-panel-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.flow-panel-step-button {
  display: flex;
  gap: var(--space-2);
  width: 100%;
  padding: 6px;
  border: none;
  border-radius: var(--radius-sm);
  background: none;
  text-align: left;
  cursor: pointer;

  &:hover:not(:disabled) { background: var(--color-surface-2); }
  &:disabled { cursor: default; }
}
.flow-panel-step-n {
  flex: none;
  width: 20px;
  height: 20px;
  border: 1px solid var(--color-text);
  font-family: var(--font-name);
  font-size: var(--text-xs);
  font-weight: 700;
  display: grid;
  place-items: center;
}
.flow-panel-step-body { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.flow-panel-step-text { font-size: var(--text-sm); line-height: 1.35; }
.flow-panel-step-cite { font-size: var(--text-xs); color: var(--color-text-muted); }
.flow-panel-step-note { font-size: var(--text-xs); color: var(--color-warn); }
.flow-panel-step-mark { flex: none; font-weight: 700; color: var(--color-ok); }
.flow-panel-step--bad .flow-panel-step-mark { color: var(--color-warn); }
.flow-panel-step--bad .flow-panel-step-n { border-color: var(--color-warn); color: var(--color-warn); }
.flow-panel-meta { margin: 0; font-size: var(--text-xs); color: var(--color-text-muted); }
.flow-panel-history { font-size: var(--text-sm); color: var(--color-text-muted); }
.flow-panel-history-item {
  display: block;
  width: 100%;
  padding: 4px 0;
  border: none;
  background: none;
  text-align: left;
  color: var(--color-text);
  cursor: pointer;
  &:hover { color: var(--color-accent); }
}
</style>
