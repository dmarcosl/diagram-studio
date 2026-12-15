import mermaid from 'mermaid'

export type MermaidTheme = 'default' | 'dark' | 'forest' | 'neutral' | 'base'

let currentTheme: MermaidTheme | null = null
let counter = 0
let queue: Promise<unknown> = Promise.resolve()

function init(theme: MermaidTheme) {
  if (currentTheme === theme) return
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme,
    htmlLabels: false,
    flowchart: { htmlLabels: false, curve: 'basis' },
  })
  currentTheme = theme
}

/** Renderiza en serie (mermaid no tolera renders concurrentes). */
export function renderMermaid(code: string, theme: MermaidTheme): Promise<string> {
  const run = async () => {
    init(theme)
    const id = `ds-render-${++counter}`
    try {
      const { svg } = await mermaid.render(id, code)
      return svg
    } finally {
      document.getElementById(id)?.remove()
      document.getElementById('d' + id)?.remove()
    }
  }
  const p = queue.then(run, run)
  queue = p.catch(() => undefined)
  return p
}
