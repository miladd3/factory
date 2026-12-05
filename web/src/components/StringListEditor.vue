<script setup lang="ts">
// Editable list of strings (e.g. verify commands), shown in mono.
import BaseButton from './BaseButton.vue'

defineProps<{
  /** Label for each row, numbered: "Command" → "Command 1". */
  itemLabel: string
  /** Text of the add button, e.g. "Add command". */
  addLabel: string
  placeholder?: string
}>()
const items = defineModel<string[]>({ required: true })

function update(i: number, value: string) {
  items.value = items.value.map((v, j) => (j === i ? value : v))
}
function remove(i: number) {
  items.value = items.value.filter((_, j) => j !== i)
}
function add() {
  items.value = [...items.value, '']
}
</script>

<template>
  <div class="string-list-editor">
    <p v-if="!items.length" class="string-list-editor-empty">None yet.</p>
    <div v-for="(item, i) in items" :key="i" class="string-list-editor-row">
      <label class="string-list-editor-field">
        <span class="string-list-editor-label">{{ itemLabel }} {{ i + 1 }}</span>
        <input
          class="string-list-editor-input"
          :value="item"
          :placeholder="placeholder"
          spellcheck="false"
          autocomplete="off"
          @input="update(i, ($event.target as HTMLInputElement).value)"
        />
      </label>
      <BaseButton class="string-list-editor-remove" variant="ghost" :aria-label="`Remove ${itemLabel.toLowerCase()} ${i + 1}`" @click="remove(i)">Remove</BaseButton>
    </div>
    <BaseButton class="string-list-editor-add" @click="add">{{ addLabel }}</BaseButton>
  </div>
</template>

<style scoped>
.string-list-editor { display: flex; flex-direction: column; gap: var(--space-2); }
.string-list-editor-empty { margin: 0; color: var(--color-text-muted); font-size: var(--text-sm); }
.string-list-editor-row { display: flex; align-items: flex-end; gap: var(--space-2); }
.string-list-editor-field { display: flex; flex-direction: column; gap: var(--space-1); flex: 1; min-width: 0; }
.string-list-editor-label { font-size: var(--text-sm); color: var(--color-text-muted); }
.string-list-editor-input {
  width: 100%;
  min-height: 36px;
  padding: 6px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  font-family: var(--font-code);
  font-size: var(--text-sm);
}
.string-list-editor-remove,
.string-list-editor-add { min-height: 36px; }
.string-list-editor-add { align-self: flex-start; }
</style>
