<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import BaseButton from './BaseButton.vue'
import { renderMarkdown } from '@/lib/markdown'
import type { AskThread } from '@shared/types'

const props = defineProps<{
  active: { file: string; symbol: string } | null
  thread?: AskThread
  threads: AskThread[]
  sending: boolean
  pendingQuestion: string | null
  /** Set when the pending question couldn't be sent. */
  sendError?: string | null
  /** Increments each time the user asks to focus the input. */
  focusRequest: number
  /** What the active symbol does, shown under its name (hover isn't available on touch screens). */
  label?: { word: string; sentence: string } | null
}>()
const emit = defineEmits<{ send: [question: string]; focus: [file: string, symbol: string]; close: []; dismiss: [] }>()

const SUGGESTIONS = ['What does this do, in plain words?', 'Why did this change?', 'What could break?']
const draft = ref('')
const input = ref<HTMLTextAreaElement>()
const scroller = ref<HTMLElement>()
/** Changes whenever a different name is opened, so the panel replays its entrance. */
const activeKey = computed(() => (props.active ? `${props.active.file}|${props.active.symbol}` : 'notes'))

function submit(q = draft.value) {
  const text = q.trim()
  if (!text || props.sending) return
  emit('send', text)
  draft.value = ''
}

watch(activeKey, () => (draft.value = ''))

const flash = ref(false)

/** Focus the input and flash it, so it's obvious where to type. */
function focusInput() {
  if (!input.value) return
  input.value.focus({ preventScroll: true })
  flash.value = false
  requestAnimationFrame(() => (flash.value = true))
}

// Same name re-clicked: no slide-in runs, so focus now. A new name focuses after its slide-in (@after-enter).
watch(() => props.focusRequest, async () => {
  await nextTick()
  if (input.value?.isConnected) focusInput()
})

watch(() => [props.thread?.messages.length, props.pendingQuestion, props.sendError], async () => {
  await nextTick()
  scroller.value?.scrollTo({ top: scroller.value.scrollHeight, behavior: 'smooth' })
})
</script>

<template>
  <aside class="ask-panel">
    <Transition name="ask-panel-swap" mode="out-in" @after-enter="focusInput">
      <div v-if="active" :key="activeKey" class="ask-panel-view">
        <header class="ask-panel-header">
          <div class="ask-panel-title">
            <span class="ask-panel-kicker">Ask about</span>
            <code class="ask-panel-symbol">{{ active.symbol }}</code>
            <span class="ask-panel-file">{{ active.file }}</span>
            <p v-if="label" class="ask-panel-label"><strong>{{ label.word }}</strong> {{ label.sentence }}</p>
          </div>
          <button class="ask-panel-close" type="button" aria-label="Back to notes" @click="emit('close')">✕</button>
        </header>

        <div ref="scroller" class="ask-panel-messages">
          <div
            v-for="(m, i) in thread?.messages ?? []"
            :key="i"
            class="ask-panel-message"
            :class="`ask-panel-message--${m.role}`"
          >
            <p v-if="m.role === 'user'" class="ask-panel-question">{{ m.text }}</p>
            <div v-else class="ask-panel-answer" v-html="renderMarkdown(m.text)" />
          </div>
          <p
            v-if="pendingQuestion && !thread?.messages.some((m) => m.text === pendingQuestion)"
            class="ask-panel-question"
          >{{ pendingQuestion }}</p>
          <p v-if="sendError" class="ask-panel-error">Could not ask: {{ sendError }}</p>
          <p v-if="sending" class="ask-panel-thinking">Reading the code…</p>
          <div v-if="!thread && !sending" class="ask-panel-suggestions">
            <button v-for="s in SUGGESTIONS" :key="s" class="ask-panel-suggestion" type="button" @click="submit(s)">{{ s }}</button>
          </div>
        </div>

        <form class="ask-panel-form" @submit.prevent="submit()">
          <textarea
            ref="input"
            v-model="draft"
            class="ask-panel-input"
            :class="{ 'ask-panel-input--flash': flash }"
            @animationend="flash = false"
            rows="2"
            :placeholder="thread ? 'Ask a follow-up' : `Ask anything about ${active.symbol}`"
            @keydown.enter.exact.prevent="submit()"
            @keydown.esc="emit('close')"
          />
          <BaseButton type="submit" variant="primary" :disabled="sending || !draft.trim()">Ask</BaseButton>
        </form>
      </div>

      <div v-else key="notes" class="ask-panel-view">
        <header class="ask-panel-header ask-panel-header--plain">
          <h2 class="ask-panel-heading">Review notes <span>{{ threads.length }}</span></h2>
          <button class="ask-panel-dismiss" type="button" aria-label="Close notes" @click="emit('dismiss')">✕</button>
        </header>
        <div class="ask-panel-messages ask-panel-messages--notes">
          <p v-if="threads.length === 0" class="ask-panel-hint">
            Hover an underlined name to see what it does. Click it to ask a question here. Answers are saved as notes.
          </p>
          <button
            v-for="t in threads"
            :key="t.id"
            class="ask-panel-note"
            type="button"
            @click="emit('focus', t.file, t.symbol)"
          >
            <code class="ask-panel-note-symbol">{{ t.symbol }}</code>
            <span class="ask-panel-note-q">{{ t.messages[0]?.text }}</span>
            <span class="ask-panel-note-meta">{{ t.file }}, {{ Math.ceil(t.messages.length / 2) }} {{ t.messages.length > 2 ? 'answers' : 'answer' }}</span>
          </button>
        </div>
      </div>
    </Transition>
  </aside>
</template>

<style scoped>
.ask-panel {
  min-height: 0;
  height: 100%;
  overflow: hidden;
  background: var(--color-surface);
}
.ask-panel-view { display: flex; flex-direction: column; height: 100%; min-height: 0; }

/* Entrance: slides in from the code side so the eye follows the click. */
.ask-panel-swap-enter-active { transition: transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.22s ease-out; }
.ask-panel-swap-leave-active { transition: opacity 0.08s linear; }
.ask-panel-swap-enter-from { transform: translateX(-28px); opacity: 0; }
.ask-panel-swap-leave-to { opacity: 0; }
.ask-panel-swap-enter-active .ask-panel-header:not(.ask-panel-header--plain) { animation: ask-panel-arrive 0.9s ease-out; }
@keyframes ask-panel-arrive {
  0% { box-shadow: inset 0 -3px 0 var(--color-select-text); }
  100% { box-shadow: inset 0 0 0 transparent; }
}

.ask-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  padding: var(--space-3) var(--space-4);
  background: var(--color-select);
  color: var(--color-select-text);
}
.ask-panel-header--plain {
  background: none;
  color: var(--color-text);
  border-bottom: 1px solid var(--color-border);
}
.ask-panel-title { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ask-panel-kicker { font-size: var(--text-sm); opacity: 0.8; }
.ask-panel-symbol { font-family: var(--font-name); font-size: var(--text-lg); font-weight: 700; }
.ask-panel-file { font-family: var(--font-name); font-size: var(--text-xs); opacity: 0.75; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ask-panel-label {
  margin: var(--space-2) 0 0;
  font-size: var(--text-sm);
  line-height: 1.45;

  & strong { font-family: var(--font-name); margin-right: 4px; }
}
.ask-panel-dismiss,
.ask-panel-close {
  padding: 2px 4px;
  border: none;
  background: none;
  color: inherit;
  cursor: pointer;
}
@media (max-width: 760px), (pointer: coarse) {
  .ask-panel-dismiss,
  .ask-panel-close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 36px;
    min-height: 36px;
    margin: -6px -8px -6px 0;
  }
}
.ask-panel-heading {
  margin: 0;
  font-family: var(--font-name);
  font-size: var(--text-sm);
  font-weight: 700;

  & span { font-weight: 400; color: var(--color-text-muted); margin-left: 4px; }
}
.ask-panel-messages {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.ask-panel-messages--notes { gap: 2px; padding: var(--space-2); }
.ask-panel-question {
  margin: 0;
  padding-left: var(--space-2);
  border-left: 2px solid var(--color-text);
  font-weight: 600;
}
.ask-panel-answer {
  font-size: var(--text-sm);
  line-height: 1.55;

  & :deep(p) { margin: 0 0 var(--space-2); }
  & :deep(ul) { margin: 0 0 var(--space-2); padding-left: 18px; }
  & :deep(code) { font-family: var(--font-code); font-size: 0.92em; padding: 0 3px; background: var(--color-surface-2); }
  & :deep(pre) { margin: 0 0 var(--space-2); padding: var(--space-2); background: var(--color-surface-2); overflow-x: auto; }
  & :deep(pre code) { padding: 0; background: none; }
}
.ask-panel-error { margin: 0; color: var(--color-important); font-size: var(--text-sm); }
.ask-panel-thinking { margin: 0; color: var(--color-text-muted); font-size: var(--text-sm); animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: 0.4; } }
.ask-panel-suggestions { display: flex; flex-direction: column; gap: var(--space-2); }
.ask-panel-suggestion {
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-border);
  background: none;
  text-align: left;
  font-size: var(--text-sm);
  cursor: pointer;
  &:hover { border-color: var(--color-select); background: var(--color-select-soft); }
}
.ask-panel-form {
  display: flex;
  gap: var(--space-2);
  align-items: flex-end;
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--color-border);
}
.ask-panel-input {
  flex: 1;
  padding: var(--space-2);
  border: 1px solid var(--color-border);
  background: var(--color-bg);
  font-size: var(--text-sm);
  resize: none;

  &:focus { outline: none; border-color: var(--color-select); box-shadow: inset 0 0 0 1px var(--color-select); background: var(--color-surface); }
}
.ask-panel-input--flash { animation: ask-panel-input-flash 0.7s ease-out; }
@keyframes ask-panel-input-flash {
  0% { background: var(--color-select); }
  100% { background: var(--color-surface); }
}
.ask-panel-hint { margin: 0; padding: var(--space-2); color: var(--color-text-muted); font-size: var(--text-sm); }
.ask-panel-note {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-2);
  border: none;
  background: none;
  text-align: left;
  cursor: pointer;
  &:hover { background: var(--color-select-soft); }
}
.ask-panel-note-symbol { font-family: var(--font-name); font-weight: 700; }
.ask-panel-note-q { font-size: var(--text-sm); }
.ask-panel-note-meta { font-size: var(--text-xs); color: var(--color-text-muted); }
</style>
