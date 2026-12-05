<script setup lang="ts">
import { ref } from 'vue'
import FileListItem from './FileListItem.vue'
import type { ChangedFile } from '@shared/types'

defineProps<{
  important: ChangedFile[]
  boring: ChangedFile[]
  boringSummary?: string
  activePath?: string
}>()
const emit = defineEmits<{ select: [path: string] }>()
const boringOpen = ref(false)
</script>

<template>
  <nav class="file-list">
    <section class="file-list-section">
      <h3 class="file-list-heading file-list-heading--important">Important <span>{{ important.length }}</span></h3>
      <p v-if="important.length === 0" class="file-list-empty">Nothing important in this change.</p>
      <FileListItem
        v-for="f in important"
        :key="f.path"
        :file="f"
        :active="f.path === activePath"
        @select="emit('select', f.path)"
      />
    </section>

    <section class="file-list-section">
      <button class="file-list-toggle" type="button" @click="boringOpen = !boringOpen">
        <h3 class="file-list-heading">Boring <span>{{ boring.length }}</span></h3>
        <span class="file-list-chevron">{{ boringOpen ? '▾' : '▸' }}</span>
      </button>
      <p v-if="boringSummary" class="file-list-summary">{{ boringSummary }}</p>
      <template v-if="boringOpen">
        <FileListItem
          v-for="f in boring"
          :key="f.path"
          :file="f"
          :active="f.path === activePath"
          @select="emit('select', f.path)"
        />
      </template>
    </section>
  </nav>
</template>

<style scoped>
.file-list { display: flex; flex-direction: column; gap: var(--space-4); }
.file-list-section { display: flex; flex-direction: column; gap: 2px; }
.file-list-heading {
  margin: 0;
  padding: 0 var(--space-3);
  font-family: var(--font-name);
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--color-text);

  & span { font-weight: 400; margin-left: 4px; color: var(--color-text-muted); }
}
.file-list-heading--important { color: var(--color-important); }
.file-list-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 var(--space-3) 0 0;
  border: none;
  background: none;
  cursor: pointer;
}
.file-list-chevron { color: var(--color-text-muted); font-size: var(--text-xs); }
.file-list-summary, .file-list-empty {
  margin: 2px 0 4px;
  padding: 0 var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-text-muted);
}
</style>
