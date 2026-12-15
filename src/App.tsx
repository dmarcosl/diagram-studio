import { useCallback, useEffect, useRef, useState } from 'react'
import { CodeEditor } from './components/CodeEditor'
import { FlowCanvas } from './components/FlowCanvas'
import { Icon } from './components/Icon'
import type { Direction, FlowModel } from './diagrams/flowchart/model'
import { parseFlowchart, ParseError } from './diagrams/flowchart/parse'
import { serializeFlowchart } from './diagrams/flowchart/serialize'
import * as ops from './diagrams/flowchart/ops'
import { DIAGRAM_TYPES, FLOWCHART_TEMPLATES } from './diagrams/registry'
import { renderMermaid, type MermaidTheme } from './lib/mermaid'
import { decodeCode, download, encodeCode, svgToPng } from './lib/share'
import './App.css'

const STORAGE_KEY = 'diagram-studio:code'
const THEME_KEY = 'diagram-studio:theme'

function initialCode(): string {
  const m = location.hash.match(/^#c=(.+)$/)
  if (m) {
    const c = decodeCode(m[1])
    if (c) return c
  }
  return localStorage.getItem(STORAGE_KEY) ?? FLOWCHART_TEMPLATES[0].code
}

interface Status {
  parseError: { message: string; line?: number } | null
  renderError: string | null
}

export default function App() {
  const [code, setCode] = useState(initialCode)
  const [model, setModel] = useState<FlowModel | null>(null)
  const [svg, setSvg] = useState('')
  const [status, setStatus] = useState<Status>({ parseError: null, renderError: null })
  const [theme, setTheme] = useState<MermaidTheme>(() => (localStorage.getItem(THEME_KEY) as MermaidTheme) || 'default')
  const [panelWidth, setPanelWidth] = useState(420)
  const [toast, setToast] = useState<string | null>(null)
  const [fitSignal, setFitSignal] = useState(0)
  const immediate = useRef(true)
  const history = useRef<{ stack: string[]; i: number }>({ stack: [], i: -1 })
  const [hist, setHist] = useState({ canUndo: false, canRedo: false })

  const notify = (msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(null), 1800)
  }
  const syncHist = () => {
    const h = history.current
    setHist({ canUndo: h.i > 0, canRedo: h.i < h.stack.length - 1 })
  }

  // Código -> modelo + render (con debounce cuando se escribe a mano)
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      let parsed: FlowModel | null = null
      let parseError: Status['parseError'] = null
      try {
        parsed = parseFlowchart(code)
      } catch (e) {
        parseError = { message: (e as Error).message, line: e instanceof ParseError ? e.line : undefined }
      }
      let renderError: string | null = null
      let out: string | null = null
      try {
        out = await renderMermaid(code, theme)
      } catch (e) {
        renderError = ((e as Error).message || String(e)).split('\n').slice(0, 4).join('\n')
      }
      if (cancelled) return
      setModel(parsed)
      if (out !== null) setSvg(out)
      setStatus({ parseError, renderError })
      localStorage.setItem(STORAGE_KEY, code)
      const h = history.current
      if (h.stack[h.i] !== code) {
        h.stack = h.stack.slice(0, h.i + 1)
        h.stack.push(code)
        if (h.stack.length > 200) h.stack.shift()
        h.i = h.stack.length - 1
        syncHist()
      }
    }
    const delay = immediate.current ? 0 : 350
    immediate.current = false
    const t = window.setTimeout(run, delay)
    return () => {
      cancelled = true
      window.clearTimeout(t)
    }
  }, [code, theme])

  const onCanvasChange = useCallback((m: FlowModel) => {
    immediate.current = true
    setModel(m)
    setCode(serializeFlowchart(m))
  }, [])

  const onEditorChange = useCallback((c: string) => setCode(c), [])

  const loadCode = (c: string) => {
    immediate.current = true
    setCode(c)
  }

  const step = useCallback((d: number) => {
    const h = history.current
    const ni = h.i + d
    if (ni < 0 || ni >= h.stack.length) return
    h.i = ni
    immediate.current = true
    setCode(h.stack[ni])
    syncHist()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('.cm-editor, input, textarea')) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        step(e.shiftKey ? 1 : -1)
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        step(1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [step])

  useEffect(() => localStorage.setItem(THEME_KEY, theme), [theme])

  // Divisor redimensionable
  const startResize = (e: React.PointerEvent) => {
    const startX = e.clientX
    const startW = panelWidth
    const move = (ev: PointerEvent) => setPanelWidth(Math.min(Math.max(260, startW - (ev.clientX - startX)), window.innerWidth - 320))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing')
    }
    document.body.classList.add('resizing')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const dark = theme === 'dark'

  const copyCode = async () => {
    await navigator.clipboard.writeText(code)
    notify('Código copiado')
  }
  const share = async () => {
    const url = `${location.origin}${location.pathname}#c=${encodeCode(code)}`
    window.history.replaceState(null, '', url)
    await navigator.clipboard.writeText(url)
    notify('Enlace copiado al portapapeles')
  }
  const exportSvg = () => svg && download('diagrama.svg', new Blob([svg], { type: 'image/svg+xml' }))
  const exportPng = async () => {
    if (!svg) return
    try {
      download('diagrama.png', await svgToPng(svg, dark ? '#1e1e2e' : '#ffffff'))
    } catch (e) {
      notify((e as Error).message)
    }
  }
  const addNode = () => {
    if (!model) return
    onCanvasChange(ops.addNode(model, ops.freshId(model), 'Nuevo nodo'))
  }
  const setDir = (d: Direction) => model && onCanvasChange(ops.setDirection(model, d))

  const readOnlyReason = status.parseError
    ? status.renderError
      ? 'el código tiene errores'
      : 'el código usa sintaxis que el editor visual aún no soporta'
    : undefined

  const families = DIAGRAM_TYPES.reduce<Record<string, typeof DIAGRAM_TYPES>>((acc, t) => {
    ;(acc[t.family] ||= []).push(t)
    return acc
  }, {})

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">
            <Icon name="node" size={16} />
          </span>
          Diagram Studio
        </div>

        <select className="type-select" value="mermaid-flowchart" onChange={() => undefined} title="Tipo de diagrama">
          {Object.entries(families).map(([fam, types]) => (
            <optgroup key={fam} label={fam}>
              {types.map((t) => (
                <option key={t.id} value={t.id} disabled={!t.available}>
                  {fam} · {t.label}
                  {t.available ? '' : ' (pronto)'}
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        <div className="sep" />

        <div className="seg" title="Dirección del diagrama">
          {(['TD', 'LR', 'BT', 'RL'] as Direction[]).map((d) => (
            <button key={d} className={model?.direction === d ? 'on' : ''} disabled={!model} onClick={() => setDir(d)}>
              {{ TD: '↓', LR: '→', BT: '↑', RL: '←' }[d]} {d}
            </button>
          ))}
        </div>

        <button className="btn primary" disabled={!model} onClick={addNode}>
          <Icon name="plus" /> Nodo
        </button>

        <div className="seg">
          <button onClick={() => step(-1)} disabled={!hist.canUndo} title="Deshacer (⌘Z)">
            <Icon name="undo" />
          </button>
          <button onClick={() => step(1)} disabled={!hist.canRedo} title="Rehacer (⌘⇧Z)">
            <Icon name="redo" />
          </button>
        </div>

        <div className="spacer" />

        <select
          className="small-select"
          value=""
          onChange={(e) => {
            const t = FLOWCHART_TEMPLATES[Number(e.target.value)]
            if (t && confirm(`¿Reemplazar el diagrama actual por "${t.name}"?`)) {
              loadCode(t.code)
              setTimeout(() => setFitSignal((x) => x + 1), 300)
            }
          }}
          title="Plantillas"
        >
          <option value="" disabled>
            Plantillas…
          </option>
          {FLOWCHART_TEMPLATES.map((t, i) => (
            <option key={t.name} value={i}>
              {t.name}
            </option>
          ))}
        </select>

        <select className="small-select" value={theme} onChange={(e) => setTheme(e.target.value as MermaidTheme)} title="Tema de Mermaid">
          <option value="default">Tema: default</option>
          <option value="neutral">Tema: neutral</option>
          <option value="forest">Tema: forest</option>
          <option value="dark">Tema: dark</option>
          <option value="base">Tema: base</option>
        </select>

        <div className="seg">
          <button onClick={exportSvg} title="Descargar SVG">
            <Icon name="download" /> SVG
          </button>
          <button onClick={exportPng} title="Descargar PNG">
            PNG
          </button>
        </div>
        <button className="btn" onClick={share} title="Copiar un enlace que contiene el diagrama">
          <Icon name="share" /> Compartir
        </button>
      </header>

      <main className="workspace">
        <FlowCanvas svg={svg} model={model} readOnlyReason={readOnlyReason} onChange={onCanvasChange} dark={dark} fitSignal={fitSignal} />

        <div className="resizer" onPointerDown={startResize} />

        <aside className="code-panel" style={{ width: panelWidth }}>
          <div className="panel-head">
            <span className="panel-title">
              <Icon name="file" /> Código Mermaid
            </span>
            <span className={`sync ${status.parseError || status.renderError ? 'warn' : 'ok'}`}>
              {status.renderError ? (
                <>
                  <Icon name="alert" size={14} /> Error
                </>
              ) : status.parseError ? (
                <>
                  <Icon name="alert" size={14} /> Solo código
                </>
              ) : (
                <>
                  <Icon name="check" size={14} /> Sincronizado
                </>
              )}
            </span>
            <button className="btn ghost" onClick={copyCode} title="Copiar código">
              <Icon name="copy" /> Copiar
            </button>
          </div>
          <CodeEditor value={code} onChange={onEditorChange} errorLine={status.parseError?.line} />
          {(status.renderError || status.parseError) && (
            <div className="errors">
              {status.renderError && (
                <div className="err">
                  <strong>Mermaid:</strong>
                  <pre>{status.renderError}</pre>
                </div>
              )}
              {status.parseError && (
                <div className="warn">
                  <strong>Editor visual:</strong> {status.parseError.message}.
                  {!status.renderError && ' El diagrama se muestra, pero el canvas queda en solo lectura.'}
                </div>
              )}
            </div>
          )}
          {model && (
            <div className="stats">
              {model.nodes.length} nodos · {model.edges.length} conexiones · {model.subgraphs.length} subgrafos
            </div>
          )}
        </aside>
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
