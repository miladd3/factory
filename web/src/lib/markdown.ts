// Tiny markdown → HTML for agent answers (code, bold, lists, paragraphs). Escapes everything else.
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function inline(s: string): string {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
}

export function renderMarkdown(src: string): string {
  const out: string[] = []
  const blocks = src.split(/```/)
  blocks.forEach((block, i) => {
    if (i % 2 === 1) {
      out.push(`<pre><code>${esc(block.replace(/^[\w-]*\n/, ''))}</code></pre>`)
      return
    }
    let list: string[] = []
    const flush = () => {
      if (list.length) out.push(`<ul>${list.map((l) => `<li>${inline(l)}</li>`).join('')}</ul>`)
      list = []
    }
    for (const para of block.split(/\n{2,}/)) {
      for (const line of para.split('\n')) {
        const m = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/)
        if (m) list.push(m[1])
        else if (line.trim()) {
          flush()
          const h = line.match(/^#{1,6}\s+(.*)$/)
          out.push(h ? `<p><strong>${inline(h[1])}</strong></p>` : `<p>${inline(line)}</p>`)
        }
      }
      flush()
    }
  })
  return out.join('')
}
