<script setup lang="ts">
// Ordered importance rules (path glob → class). First matching rule wins, so order matters.
import BaseButton from './BaseButton.vue'
import type { FileClass, ImportanceRule } from '@shared/types'

const rules = defineModel<ImportanceRule[]>({ required: true })

// Stable keys per rule object, so moving rows keeps focus and DOM in place.
const keys = new WeakMap<ImportanceRule, number>()
let nextKey = 0
function keyOf(rule: ImportanceRule): number {
  let k = keys.get(rule)
  if (k === undefined) {
    k = nextKey++
    keys.set(rule, k)
  }
  return k
}

function update(i: number, patch: Partial<ImportanceRule>) {
  rules.value = rules.value.map((r, j) => {
    if (j !== i) return r
    const next = { ...r, ...patch }
    keys.set(next, keyOf(r))
    return next
  })
}
function move(i: number, by: -1 | 1) {
  const j = i + by
  if (j < 0 || j >= rules.value.length) return
  const next = [...rules.value]
  ;[next[i], next[j]] = [next[j], next[i]]
  rules.value = next
}
function remove(i: number) {
  rules.value = rules.value.filter((_, j) => j !== i)
}
function add() {
  rules.value = [...rules.value, { path: '', class: 'important' }]
}

const CLASSES: { id: FileClass; label: string }[] = [
  { id: 'important', label: 'Important' },
  { id: 'boring', label: 'Boring' },
]
</script>

<template>
  <div class="rule-list-editor">
    <p v-if="!rules.length" class="rule-list-editor-empty">No rules. Every file gets the default class.</p>
    <ol v-else class="rule-list-editor-list">
      <li v-for="(rule, i) in rules" :key="keyOf(rule)" class="rule-list-editor-row" :class="`rule-list-editor-row--${rule.class}`">
        <span class="rule-list-editor-number">{{ i + 1 }}</span>
        <label class="rule-list-editor-field rule-list-editor-field--path">
          <span class="rule-list-editor-label">Path</span>
          <input
            class="rule-list-editor-input rule-list-editor-path"
            :value="rule.path"
            :aria-label="`Rule ${i + 1} path`"
            placeholder="src/auth/**"
            spellcheck="false"
            autocomplete="off"
            @input="update(i, { path: ($event.target as HTMLInputElement).value })"
          />
        </label>
        <label class="rule-list-editor-field">
          <span class="rule-list-editor-label">Class</span>
          <select
            class="rule-list-editor-input rule-list-editor-class"
            :value="rule.class"
            :aria-label="`Rule ${i + 1} class`"
            @change="update(i, { class: ($event.target as HTMLSelectElement).value as FileClass })"
          >
            <option v-for="c in CLASSES" :key="c.id" :value="c.id">{{ c.label }}</option>
          </select>
        </label>
        <div class="rule-list-editor-actions">
          <BaseButton class="rule-list-editor-action" variant="ghost" :disabled="i === 0" :aria-label="`Move rule ${i + 1} up`" @click="move(i, -1)">Up</BaseButton>
          <BaseButton class="rule-list-editor-action" variant="ghost" :disabled="i === rules.length - 1" :aria-label="`Move rule ${i + 1} down`" @click="move(i, 1)">Down</BaseButton>
          <BaseButton class="rule-list-editor-action" variant="ghost" :aria-label="`Remove rule ${i + 1}`" @click="remove(i)">Remove</BaseButton>
        </div>
      </li>
    </ol>
    <BaseButton class="rule-list-editor-add" @click="add">Add rule</BaseButton>
  </div>
</template>

<style scoped>
.rule-list-editor { display: flex; flex-direction: column; gap: var(--space-2); }
.rule-list-editor-empty { margin: 0; color: var(--color-text-muted); font-size: var(--text-sm); }
.rule-list-editor-list {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-border);
}
.rule-list-editor-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-2);
  padding: var(--space-2);
  border-left: 3px solid var(--color-boring);

  & + & { border-top: 1px solid var(--color-border); }
}
.rule-list-editor-row--important { border-left-color: var(--color-important); }
.rule-list-editor-number {
  align-self: center;
  min-width: 2ch;
  font-family: var(--font-code);
  font-size: var(--text-sm);
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}
.rule-list-editor-field { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
.rule-list-editor-field--path { flex: 1 1 220px; }
.rule-list-editor-label { font-size: var(--text-sm); color: var(--color-text-muted); }
.rule-list-editor-input {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  font-size: var(--text-sm);
}
.rule-list-editor-path { font-family: var(--font-code); }
.rule-list-editor-actions { display: flex; gap: 2px; }
.rule-list-editor-action,
.rule-list-editor-add { min-height: 36px; }
.rule-list-editor-add { align-self: flex-start; }

@media (max-width: 560px) {
  /* Number in its own column; path, class and actions stack beside it. */
  .rule-list-editor-row { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: end; }
  .rule-list-editor-number { grid-row: 1 / span 3; align-self: start; padding-top: var(--space-1); }
  .rule-list-editor-field, .rule-list-editor-actions { grid-column: 2; }
  .rule-list-editor-actions { justify-content: flex-end; }
}
</style>
