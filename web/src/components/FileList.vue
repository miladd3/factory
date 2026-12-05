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
      <h3 class="file-list-heading file-list-heading--important">Important <span class="file-list-count">{{ important.length }}</span></h3>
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
      <h3 class="file-list-heading file-list-heading--toggle">
        <button class="file-list-toggle" type="button" :aria-expanded="boringOpen" @click="boringOpen = !boringOpen">
          <span>Boring <span class="file-list-count">{{ boring.length }}</span></span>
          <span class="file-list-chevron" aria-hidden="true">{{ boringOpen ? '▾' : '▸' }}</span>
        </button>
      </h3>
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

}
.file-list-count { font-weight: 400; margin-left: 4px; color: var(--color-text-muted); }
.file-list-heading--important { color: var(--color-important); }
.file-list-heading--toggle { padding: 0; }
.file-list-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  padding: 0 var(--space-3);
  border: none;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
@media (max-width: 760px), (pointer: coarse) {
  .file-list-toggle { min-height: 36px; }
}
.file-list-chevron { color: var(--color-text-muted); font-size: var(--text-xs); }
.file-list-summary, .file-list-empty {
  margin: 2px 0 4px;
  padding: 0 var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-text-muted);
}
</style>
