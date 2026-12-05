<script setup lang="ts">
// The only component that mounts the editor (FRONTEND.md §4).
import { h, onBeforeUnmount, onMounted, reactive, ref, render, watch } from 'vue'
import { createEditor, type CodeEditor } from '@/lib/editor'
import SymbolHoverCard from './SymbolHoverCard.vue'
import type { FileView, HoverInfo } from '@shared/types'

const props = defineProps<{
  file: FileView
  resolveHover: (symbol: string, generate: boolean) => Promise<HoverInfo | null>
  /** Name currently being asked about; highlighted in the code. */
  activeSymbol?: string | null
}>()
const emit = defineEmits<{ ask: [symbol: string] }>()

const host = ref<HTMLElement>()
let editor: CodeEditor | null = null // kept out of Vue reactivity

function hoverCard(symbol: string) {
  const dom = document.createElement('div')
  const state = reactive({ info: null as HoverInfo | null, loading: true, labeling: false })
  let alive = true
  const draw = () => {
    if (alive) render(h(SymbolHoverCard, { symbol, ...state, onAsk: () => emit('ask', symbol) }), dom)
  }
  draw()
  props.resolveHover(symbol, false).then(async (info) => {
    Object.assign(state, { info, loading: false, labeling: !!info && !info.label })
    draw()
    if (info && !info.label) {
      const full = await props.resolveHover(symbol, true).catch(() => info)
      Object.assign(state, { info: full, labeling: false })
      draw()
    }
  }).catch(() => Object.assign(state, { loading: false }))
  return { dom, destroy: () => { alive = false; render(null, dom) } }
}

function load() {
  editor?.setDoc({
    content: props.file.content,
    language: props.file.language,
    addedLines: props.file.addedLines,
    removed: props.file.removed,
    symbols: props.file.knownSymbols,
  })
  editor?.setActiveSymbol(props.activeSymbol ?? null)
}

onMounted(() => {
  editor = createEditor(host.value!, { hover: hoverCard, click: (s) => emit('ask', s) })
  load()
})
onBeforeUnmount(() => editor?.destroy())
watch(() => props.file, load)
watch(() => props.activeSymbol, (name) => editor?.setActiveSymbol(name ?? null))

defineExpose({ revealLine: (line: number) => editor?.revealLine(line) })
</script>

<template>
  <div ref="host" class="code-view" />
</template>

<style scoped>
.code-view {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
</style>
