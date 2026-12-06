// The only module that knows about CodeMirror (FRONTEND.md §4).
// Read-only code view: added lines, removed blocks, hoverable symbols, click-to-ask.
import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state'
import {
  Decoration, EditorView, ViewPlugin, WidgetType, hoverTooltip, lineNumbers,
  type DecorationSet, type ViewUpdate,
} from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags as t } from '@lezer/highlight'
import { javascript } from '@codemirror/lang-javascript'
import { python } from '@codemirror/lang-python'
import { rust } from '@codemirror/lang-rust'
import type { Language, RemovedBlock } from '@shared/types'

export interface CodeDoc {
  content: string
  language: Language
  addedLines: number[]
  removed: RemovedBlock[]
  /** Identifiers that can be hovered/clicked. */
  symbols: string[]
}

export interface EditorHandlers {
  /** Build hover content for a symbol, or null for no tooltip. */
  hover: (symbol: string) => { dom: HTMLElement; destroy?: () => void } | null
  click: (symbol: string) => void
  /** A line number was clicked (to ask for a fix on that line). */
  line?: (line: number) => void
}

/** A change request shown under its line. */
export interface LineNote { line: number; text: string }

export interface CodeEditor {
  setDoc(doc: CodeDoc): void
  revealLine(line: number): void
  /** Keep every occurrence of this name highlighted (the one being asked about), or none. */
  setActiveSymbol(name: string | null): void
  /** Show these change requests under their lines (replaces the previous ones). */
  setLineNotes(notes: LineNote[]): void
  destroy(): void
}

function languageExt(lang: Language): Extension {
  if (lang === 'typescript') return javascript({ typescript: true, jsx: true })
  if (lang === 'javascript') return javascript({ jsx: true })
  if (lang === 'python') return python()
  if (lang === 'rust') return rust()
  return []
}

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.operatorKeyword, t.definitionKeyword, t.modifier], color: 'var(--syn-keyword)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--syn-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment], color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--syn-type)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: 'var(--syn-function)' },
  { tag: t.propertyName, color: 'var(--syn-property)' },
])

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '13px', backgroundColor: 'var(--color-surface)', color: 'var(--color-text)' },
  '.cm-scroller': { fontFamily: 'var(--font-code)', lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'var(--color-surface)', color: 'var(--color-text-muted)', borderRight: '1px solid var(--color-border)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 12px 0 16px' },
  '.cm-line': { padding: '0 16px' },
  '.cm-line-added': { backgroundColor: 'var(--color-line-added)', boxShadow: 'inset 3px 0 0 var(--color-line-added-gutter)' },
  '.cm-removed-block': {
    backgroundColor: 'var(--color-line-removed)', color: 'var(--color-line-removed-text)',
    fontFamily: 'var(--font-code)', whiteSpace: 'pre', padding: '0 16px 0 calc(16px + 3ch)',
    boxShadow: 'inset 3px 0 0 var(--color-line-removed-text)', textDecoration: 'line-through',
    textDecorationColor: 'color-mix(in srgb, var(--color-line-removed-text) 40%, transparent)',
  },
  '.cm-symbol': {
    textDecoration: 'underline', textDecorationColor: 'color-mix(in srgb, var(--color-select) 45%, transparent)',
    textUnderlineOffset: '4px', cursor: 'pointer',
  },
  '.cm-symbol:hover': { backgroundColor: 'var(--color-select-soft)', textDecorationColor: 'var(--color-select)' },
  '.cm-tooltip.cm-tooltip-hover': { border: 'none', background: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  // Syntax colors live on inner spans, so force the text color on them too.
  '.cm-symbol-active, .cm-symbol-active:hover, .cm-symbol-active *': {
    backgroundColor: 'var(--color-select)', color: 'var(--color-select-text)', textDecoration: 'none',
  },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '&.cm-lineNumbers-clickable .cm-lineNumbers .cm-gutterElement': { cursor: 'pointer' },
  '&.cm-lineNumbers-clickable .cm-lineNumbers .cm-gutterElement:hover': { backgroundColor: 'var(--color-select)', color: 'var(--color-select-text)' },
  '.cm-line-noted': { boxShadow: 'inset 3px 0 0 var(--color-select)' },
  '.cm-line-note': {
    margin: '2px 16px 6px calc(16px + 3ch)', padding: '4px 10px', borderLeft: '3px solid var(--color-select)',
    backgroundColor: 'var(--color-select-soft)', color: 'var(--color-text)', fontFamily: 'var(--font-ui)',
    fontSize: '12px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
  },
  '.cm-line-note-kicker': { fontWeight: '700', marginRight: '6px', color: 'var(--color-select)' },
  '.cm-flash': { animation: 'cm-flash 1.6s ease-out' },
  '@keyframes cm-flash': { from: { backgroundColor: 'color-mix(in srgb, var(--color-accent) 25%, transparent)' }, to: {} },
})

class RemovedWidget extends WidgetType {
  constructor(readonly lines: string[]) { super() }
  eq(o: RemovedWidget) { return o.lines.join('\n') === this.lines.join('\n') }
  toDOM() {
    const el = document.createElement('div')
    el.className = 'cm-removed-block'
    el.textContent = this.lines.join('\n')
    return el
  }
}

function diffDecorations(doc: CodeDoc): Extension {
  return StateField.define<DecorationSet>({
    create(state) {
      const ranges: { from: number; deco: Decoration }[] = []
      const total = state.doc.lines
      for (const n of doc.addedLines) {
        if (n >= 1 && n <= total) ranges.push({ from: state.doc.line(n).from, deco: Decoration.line({ class: 'cm-line-added' }) })
      }
      for (const b of doc.removed) {
        const atEnd = b.beforeLine > total
        const pos = atEnd ? state.doc.length : state.doc.line(Math.max(1, b.beforeLine)).from
        ranges.push({ from: pos, deco: Decoration.widget({ widget: new RemovedWidget(b.lines), block: true, side: atEnd ? 1 : -1 }) })
      }
      ranges.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide)
      const builder = new RangeSetBuilder<Decoration>()
      for (const r of ranges) builder.add(r.from, r.from, r.deco)
      return builder.finish()
    },
    update: (d) => d,
    provide: (f) => EditorView.decorations.from(f),
  })
}

class NoteWidget extends WidgetType {
  constructor(readonly text: string) { super() }
  eq(o: NoteWidget) { return o.text === this.text }
  toDOM() {
    const el = document.createElement('div')
    el.className = 'cm-line-note'
    const k = document.createElement('span')
    k.className = 'cm-line-note-kicker'
    k.textContent = 'Fix:'
    el.append(k, this.text)
    return el
  }
}

const setNotes = StateEffect.define<LineNote[]>()
const notesField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (!e.is(setNotes)) continue
      const total = tr.state.doc.lines
      const ranges: { from: number; deco: Decoration }[] = []
      for (const n of [...e.value].sort((a, b) => a.line - b.line)) {
        if (n.line < 1 || n.line > total) continue
        const l = tr.state.doc.line(n.line)
        ranges.push({ from: l.from, deco: Decoration.line({ class: 'cm-line-noted' }) })
        ranges.push({ from: l.to, deco: Decoration.widget({ widget: new NoteWidget(n.text), block: true, side: 1 }) })
      }
      const b = new RangeSetBuilder<Decoration>()
      for (const r of ranges) b.add(r.from, r.from, r.deco)
      deco = b.finish()
    }
    return deco
  },
  provide: (f) => EditorView.decorations.from(f),
})

const setActive = StateEffect.define<string | null>()
const activeField = StateField.define<string | null>({
  create: () => null,
  update: (v, tr) => tr.effects.reduce((cur, e) => (e.is(setActive) ? e.value : cur), v),
})

function symbolMarks(names: Set<string>): Extension {
  const mark = Decoration.mark({ class: 'cm-symbol' })
  const activeMark = Decoration.mark({ class: 'cm-symbol cm-symbol-active' })
  const re = /[A-Za-z_$][\w$]*/g
  const build = (view: EditorView) => {
    const b = new RangeSetBuilder<Decoration>()
    for (const { from, to } of view.visibleRanges) {
      const text = view.state.doc.sliceString(from, to)
      const active = view.state.field(activeField)
      for (const m of text.matchAll(re)) {
        if (names.has(m[0])) b.add(from + m.index, from + m.index + m[0].length, m[0] === active ? activeMark : mark)
      }
    }
    return b.finish()
  }
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) { this.decorations = build(view) }
      update(u: ViewUpdate) {
        const activeChanged = u.startState.field(activeField) !== u.state.field(activeField)
        if (u.viewportChanged || u.docChanged || activeChanged) this.decorations = build(u.view)
      }
    },
    { decorations: (v) => v.decorations },
  )
}

function symbolAt(view: EditorView, pos: number, names: Set<string>): { from: number; to: number; name: string } | null {
  const w = view.state.wordAt(pos)
  if (!w) return null
  const name = view.state.sliceDoc(w.from, w.to)
  return names.has(name) ? { from: w.from, to: w.to, name } : null
}

const canHover = () => window.matchMedia('(hover: hover)').matches

export function createEditor(parent: HTMLElement, handlers: EditorHandlers): CodeEditor {
  const view = new EditorView({ parent })

  return {
    setDoc(doc) {
      const names = new Set(doc.symbols)
      view.setState(EditorState.create({
        doc: doc.content,
        extensions: [
          handlers.line
            ? [
              lineNumbers({
                domEventHandlers: {
                  click: (v, block) => {
                    handlers.line!(v.state.doc.lineAt(block.from).number)
                    return true
                  },
                },
              }),
              EditorView.editorAttributes.of({ class: 'cm-lineNumbers-clickable' }),
            ]
            : lineNumbers(),
          notesField,
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          languageExt(doc.language),
          syntaxHighlighting(highlight),
          theme,
          diffDecorations(doc),
          activeField,
          symbolMarks(names),
          // Touch screens can't hover: a tap goes straight to `click` instead.
          canHover()
            ? hoverTooltip((v, pos) => {
              const s = symbolAt(v, pos, names)
              if (!s) return null
              return { pos: s.from, end: s.to, above: false, create: () => handlers.hover(s.name) ?? { dom: document.createElement('div') } }
            }, { hoverTime: 250 })
            : [],
          EditorView.domEventHandlers({
            click(e, v) {
              const pos = v.posAtCoords({ x: e.clientX, y: e.clientY })
              const s = pos == null ? null : symbolAt(v, pos, names)
              if (s) handlers.click(s.name)
            },
          }),
        ],
      }))
    },
    revealLine(line) {
      const n = Math.min(Math.max(1, line), view.state.doc.lines)
      const l = view.state.doc.line(n)
      view.dispatch({ effects: EditorView.scrollIntoView(l.from, { y: 'center' }) })
      requestAnimationFrame(() => {
        const dom = view.domAtPos(l.from).node
        const el = (dom instanceof HTMLElement ? dom : dom.parentElement)?.closest('.cm-line')
        el?.classList.remove('cm-flash')
        void (el as HTMLElement | undefined)?.offsetWidth
        el?.classList.add('cm-flash')
      })
    },
    setActiveSymbol(name) {
      view.dispatch({ effects: setActive.of(name) })
    },
    setLineNotes(notes) {
      view.dispatch({ effects: setNotes.of(notes) })
    },
    destroy: () => view.destroy(),
  }
}
