<script setup lang="ts">
import ClassBadge from './ClassBadge.vue'
import { ago } from '@/lib/format'
import type { TaskSpec } from '@shared/types'

defineProps<{ spec: TaskSpec }>()
</script>

<template>
  <section class="spec-panel" aria-labelledby="spec-panel-title">
    <header class="spec-panel-header">
      <h2 id="spec-panel-title" class="spec-panel-title">Spec</h2>
      <span class="spec-panel-updated">updated {{ ago(spec.updatedAt) }}</span>
    </header>

    <div class="spec-panel-block">
      <h3 class="spec-panel-subtitle">Goal</h3>
      <p class="spec-panel-goal">{{ spec.goal }}</p>
    </div>

    <div v-if="spec.criteria.length" class="spec-panel-block">
      <h3 class="spec-panel-subtitle">Acceptance criteria</h3>
      <ul class="spec-panel-criteria">
        <li v-for="(c, i) in spec.criteria" :key="i" class="spec-panel-criterion">{{ c }}</li>
      </ul>
    </div>

    <div v-if="spec.touchMap.length" class="spec-panel-block">
      <h3 class="spec-panel-subtitle">Touch map</h3>
      <table class="spec-panel-table">
        <thead class="spec-panel-head">
          <tr>
            <th scope="col">Path</th>
            <th scope="col">Why</th>
            <th scope="col">Class</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in spec.touchMap" :key="item.path" class="spec-panel-row">
            <td class="spec-panel-path">{{ item.path }}</td>
            <td class="spec-panel-why">{{ item.why }}</td>
            <td class="spec-panel-class"><ClassBadge :file-class="item.class" /></td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.spec-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}
.spec-panel-header { display: flex; align-items: baseline; gap: var(--space-3); flex-wrap: wrap; }
.spec-panel-title { margin: 0; font-size: var(--text-lg); }
.spec-panel-updated { font-size: var(--text-sm); color: var(--color-text-muted); }
.spec-panel-block { display: flex; flex-direction: column; gap: var(--space-2); }
.spec-panel-subtitle { margin: 0; font-size: var(--text-md); font-weight: 600; }
.spec-panel-goal { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.spec-panel-criteria {
  margin: 0;
  padding-left: var(--space-6);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.spec-panel-criterion { overflow-wrap: anywhere; }
.spec-panel-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);

  th, td {
    padding: var(--space-2);
    border: 1px solid var(--color-border);
    text-align: left;
    vertical-align: top;
  }
  th { background: var(--color-surface-2); font-weight: 600; }
}
.spec-panel-path { font-family: var(--font-name); overflow-wrap: anywhere; }
.spec-panel-why { overflow-wrap: anywhere; }
.spec-panel-class { white-space: nowrap; width: 1%; }

@media (max-width: 760px) {
  .spec-panel { padding: var(--space-3); }
  .spec-panel-head {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .spec-panel-table {
    display: block;
    tbody { display: flex; flex-direction: column; border-top: 1px solid var(--color-border); }
  }
  .spec-panel-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-1) var(--space-2);
    padding: var(--space-2);
    border: 1px solid var(--color-border);
    border-top: none;
  }
  .spec-panel-table td { padding: 0; border: none; }
  .spec-panel-path { grid-column: 1; grid-row: 1; }
  .spec-panel-class { grid-column: 2; grid-row: 1; width: auto; }
  .spec-panel-why { grid-column: 1 / -1; grid-row: 2; color: var(--color-text-muted); }
}
</style>
