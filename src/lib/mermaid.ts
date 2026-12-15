import mermaid, { type MermaidConfig } from 'mermaid'

/** Paleta opcional de Mermaid; el modo claro/oscuro se elige aparte. */
export type Palette = 'default' | 'neutral' | 'forest' | 'base'

export const CANVAS_BG = { light: '#f7f8fa', dark: '#16181f' }

const FONT = 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

// Variantes oscuras propias de cada paleta (sobre el tema 'base' de Mermaid).
const DARK_VARS: Record<Palette, Record<string, string | boolean>> = {
  default: {
    darkMode: true,
    background: CANVAS_BG.dark,
    primaryColor: '#2c2a4a',
    primaryTextColor: '#ecebff',
    primaryBorderColor: '#8b7ad8',
    secondaryColor: '#3a3650',
    tertiaryColor: '#22212f',
    lineColor: '#a9b1c7',
    textColor: '#ecebff',
    clusterBkg: '#24233a',
    clusterBorder: '#6d6496',
    edgeLabelBackground: '#2c2a4a',
    titleColor: '#ecebff',
  },
  neutral: {
    darkMode: true,
    background: CANVAS_BG.dark,
    primaryColor: '#2a2e3a',
    primaryTextColor: '#e6e8ee',
    primaryBorderColor: '#7b8396',
    secondaryColor: '#323746',
    tertiaryColor: '#1f222c',
    lineColor: '#9aa2b4',
    textColor: '#e6e8ee',
    clusterBkg: '#1f222c',
    clusterBorder: '#4b5263',
    edgeLabelBackground: '#2a2e3a',
    titleColor: '#e6e8ee',
  },
  forest: {
    darkMode: true,
    background: CANVAS_BG.dark,
    primaryColor: '#1f3b2a',
    primaryTextColor: '#e3f5e9',
    primaryBorderColor: '#4caf72',
    secondaryColor: '#2a4a36',
    tertiaryColor: '#18261e',
    lineColor: '#7fcf9a',
    textColor: '#e3f5e9',
    clusterBkg: '#18261e',
    clusterBorder: '#3d7a53',
    edgeLabelBackground: '#1f3b2a',
    titleColor: '#e3f5e9',
  },
  base: {
    darkMode: true,
    background: CANVAS_BG.dark,
    primaryColor: '#2b3550',
    primaryTextColor: '#e8ecf8',
    primaryBorderColor: '#6b86c9',
    secondaryColor: '#3a2f52',
    tertiaryColor: '#1d2130',
    lineColor: '#94a3c8',
    textColor: '#e8ecf8',
    clusterBkg: '#1d2130',
    clusterBorder: '#47557a',
    edgeLabelBackground: '#2b3550',
    titleColor: '#e8ecf8',
  },
}

// Variables oscuras comunes para Gantt, pie y git (rejillas, fondos de sección, días excluidos…)
const DARK_COMMON: Record<string, string> = {
  excludeBkgColor: '#20232c',
  sectionBkgColor: 'rgba(255,255,255,0.05)',
  sectionBkgColor2: 'rgba(255,255,255,0.025)',
  altSectionBkgColor: 'rgba(0,0,0,0)',
  gridColor: '#3a3f4d',
  todayLineColor: '#ef5b5b',
  doneTaskBkgColor: '#3a3f4d',
  doneTaskBorderColor: '#6b7385',
  taskTextOutsideColor: '#d8dbe6',
  pie1: '#5b8def',
  pie2: '#e0a33b',
  pie3: '#4fb98a',
  pie4: '#d9658b',
  pie5: '#8b7ad8',
  pie6: '#3fb6c6',
  pie7: '#c9784a',
  pie8: '#9aa35a',
  pie9: '#7f9cc9',
  pie10: '#c48fd6',
  pie11: '#6fc28f',
  pie12: '#d0b45a',
  pieStrokeColor: '#16181f',
  pieOuterStrokeColor: '#3a3f4d',
  pieTitleTextColor: '#e6e8ee',
  pieSectionTextColor: '#16181f',
  pieLegendTextColor: '#d8dbe6',
}

function themeConfig(palette: Palette, dark: boolean): Pick<MermaidConfig, 'theme' | 'themeVariables'> {
  if (!dark) return { theme: palette, themeVariables: { fontFamily: FONT } }
  return { theme: 'base', themeVariables: { fontFamily: FONT, ...DARK_VARS[palette], ...DARK_COMMON } }
}

let currentKey: string | null = null
let counter = 0
let queue: Promise<unknown> = Promise.resolve()

function init(palette: Palette, dark: boolean) {
  const key = `${palette}-${dark}`
  if (currentKey === key) return
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    ...themeConfig(palette, dark),
    htmlLabels: false,
    flowchart: { htmlLabels: false, curve: 'basis' },
  })
  currentKey = key
}

/** Renderiza en serie (mermaid no tolera renders concurrentes). */
export function renderMermaid(code: string, palette: Palette, dark: boolean): Promise<string> {
  const run = async () => {
    init(palette, dark)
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
