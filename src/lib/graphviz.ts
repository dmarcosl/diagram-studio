// Render de Graphviz (DOT) en el navegador con @viz-js/viz (WebAssembly), cargado bajo demanda.
import type { Viz } from '@viz-js/viz'

let vizPromise: Promise<Viz> | null = null

function getViz() {
  vizPromise ??= import('@viz-js/viz').then((m) => m.instance())
  return vizPromise
}

const FONT = 'Helvetica,Arial,sans-serif'

export async function renderGraphviz(code: string, dark: boolean): Promise<string> {
  const viz = await getViz()
  // Valores por defecto (los atributos del propio DOT tienen prioridad)
  const fg = dark ? '#d8dbe6' : '#1f2430'
  const result = viz.render(code, {
    format: 'svg',
    graphAttributes: { bgcolor: 'transparent', fontname: FONT, fontcolor: fg, color: dark ? '#6b7385' : '#8a90a0' },
    nodeAttributes: { fontname: FONT, fontsize: 12, color: dark ? '#8b93a7' : '#4b5263', fontcolor: fg, ...(dark ? { fillcolor: '#262a36' } : {}) },
    edgeAttributes: { fontname: FONT, fontsize: 11, color: dark ? '#a9b1c7' : '#4b5263', fontcolor: fg },
  })
  if (result.status !== 'success') {
    const msg = result.errors.map((e) => e.message).join('\n') || 'Graphviz error'
    throw new Error(msg)
  }
  return result.output
}
