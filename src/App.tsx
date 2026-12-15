import { useCallback, useEffect, useRef, useState } from 'react'
import { CodeEditor } from './components/CodeEditor'
import { FlowCanvas } from './components/FlowCanvas'
import { Icon } from './components/Icon'
import type { Direction, FlowModel } from './diagrams/flowchart/model'
import { parseFlowchart, ParseError, type ParseErrorCode } from './diagrams/flowchart/parse'
import { serializeFlowchart } from './diagrams/flowchart/serialize'
import * as ops from './diagrams/flowchart/ops'
import { DIAGRAM_TYPES, FLOWCHART_TEMPLATES } from './diagrams/registry'
import { detectLang, LANGS, useI18n, type Lang } from './i18n'
import { CANVAS_BG, renderMermaid, type Palette } from './lib/mermaid'
import { useIsDark, type ColorMode } from './lib/colorScheme'
import { decodeCode, download, encodeCode, svgToPng } from './lib/share'
import './App.css'

const STORAGE_KEY = 'diagram-studio:code'
const PALETTE_KEY = 'diagram-studio:palette'
const MODE_KEY = 'diagram-studio:mode'

export const AUTHOR = { name: 'Daniel Marcos Lorrio', url: 'https://github.com/dmarcosl' }
export const REPO_URL = 'https://github.com/dmarcosl/diagram-studio'

function initialCode(): string {
  const m = location.hash.match(/^#c=(.+)$/)
  if (m) {
    const c = decodeCode(m[1])
    if (c) return c
  }
  return localStorage.getItem(STORAGE_KEY) ?? FLOWCHART_TEMPLATES[0].code[detectLang()]
}

interface Status {
  parseError: { code?: ParseErrorCode; params?: Record<string, string>; message: string; line?: number } | null
  renderError: string | null
}

const PALETTES: Palette[] = ['default', 'neutral', 'forest', 'base']
const MODES: { mode: ColorMode; icon: string }[] = [
  { mode: 'light', icon: 'sun' },
  { mode: 'dark', icon: 'moon' },
  { mode: 'system', icon: 'monitor' },
]

export default function App() {
  const { t, lang, setLang } = useI18n()
  const [code, setCode] = useState(initialCode)
  const [model, setModel] = useState<FlowModel | null>(null)
  const [svg, setSvg] = useState('')
  const [status, setStatus] = useState<Status>({ parseError: null, renderError: null })
  const [palette, setPalette] = useState<Palette>(() => {
    const p = localStorage.getItem(PALETTE_KEY) as Palette
    return PALETTES.includes(p) ? p : 'default'
  })
  const [mode, setMode] = useState<ColorMode>(() => (localStorage.getItem(MODE_KEY) as ColorMode) || 'system')
  const dark = useIsDark(mode)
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

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => localStorage.setItem(PALETTE_KEY, palette), [palette])
  useEffect(() => localStorage.setItem(MODE_KEY, mode), [mode])

  // Código -> modelo + render (con debounce cuando se escribe a mano)
  useEffect(() => {
    let cancelled = false
    const run = async () => {
      let parsed: FlowModel | null = null
      let parseError: Status['parseError'] = null
      try {
        parsed = parseFlowchart(code)
      } catch (e) {
        parseError =
          e instanceof ParseError
            ? { code: e.code, params: e.params, line: e.line, message: e.message }
            : { message: (e as Error).message }
      }
      let renderError: string | null = null
      let out: string | null = null
      try {
        out = await renderMermaid(code, palette, dark)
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
    const tm = window.setTimeout(run, delay)
    return () => {
      cancelled = true
      window.clearTimeout(tm)
    }
  }, [code, palette, dark])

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

  const copyCode = async () => {
    await navigator.clipboard.writeText(code)
    notify(t('app.codeCopied'))
  }
  const share = async () => {
    const url = `${location.origin}${location.pathname}#c=${encodeCode(code)}`
    window.history.replaceState(null, '', url)
    await navigator.clipboard.writeText(url)
    notify(t('app.linkCopied'))
  }
  const bg = dark ? CANVAS_BG.dark : CANVAS_BG.light
  const exportSvg = () => {
    if (!svg) return
    // Fondo explícito para que el SVG exportado se lea igual fuera de la app
    const withBg = svg.replace(/<svg([^>]*?)style="/, `<svg$1style="background-color:${bg};`)
    download('diagram.svg', new Blob([withBg], { type: 'image/svg+xml' }))
  }
  const exportPng = async () => {
    if (!svg) return
    try {
      download('diagram.png', await svgToPng(svg, bg))
    } catch {
      notify(t('app.rasterError'))
    }
  }
  const addNode = () => {
    if (!model) return
    onCanvasChange(ops.addNode(model, ops.freshId(model), t('canvas.newNode')))
  }
  const setDir = (d: Direction) => model && onCanvasChange(ops.setDirection(model, d))

  const readOnlyReason = status.parseError ? t(status.renderError ? 'canvas.reason.errors' : 'canvas.reason.unsupported') : undefined

  const pe = status.parseError
  const parseMessage = pe
    ? pe.code
      ? t('parse.line', { line: pe.line ?? '?', message: t(`parse.${pe.code}`, pe.params) })
      : pe.message
    : ''

  const families = DIAGRAM_TYPES.reduce<Record<string, typeof DIAGRAM_TYPES>>((acc, d) => {
    ;(acc[d.family] ||= []).push(d)
    return acc
  }, {})

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href={REPO_URL} target="_blank" rel="noreferrer">
          <span className="logo">
            <Icon name="node" size={16} />
          </span>
          Diagram Studio
        </a>

        <select className="type-select" value="mermaid-flowchart" onChange={() => undefined} title={t('app.diagramType')}>
          {Object.entries(families).map(([fam, types]) => (
            <optgroup key={fam} label={fam}>
              {types.map((d) => (
                <option key={d.id} value={d.id} disabled={!d.available}>
                  {fam} · {t(d.labelKey)}
                  {d.available ? '' : ` ${t('app.soon')}`}
                </option>
              ))}
            </optgroup>
          ))}
        </select>

        <div className="sep" />

        <div className="seg" title={t('app.direction')}>
          {(['TD', 'LR', 'BT', 'RL'] as Direction[]).map((d) => (
            <button key={d} className={model?.direction === d ? 'on' : ''} disabled={!model} onClick={() => setDir(d)}>
              {{ TD: '↓', LR: '→', BT: '↑', RL: '←' }[d]} {d}
            </button>
          ))}
        </div>

        <button className="btn primary" disabled={!model} onClick={addNode}>
          <Icon name="plus" /> {t('app.addNode')}
        </button>

        <div className="seg">
          <button onClick={() => step(-1)} disabled={!hist.canUndo} title={t('app.undo')}>
            <Icon name="undo" />
          </button>
          <button onClick={() => step(1)} disabled={!hist.canRedo} title={t('app.redo')}>
            <Icon name="redo" />
          </button>
        </div>

        <div className="spacer" />

        <select
          className="small-select"
          value=""
          onChange={(e) => {
            const tpl = FLOWCHART_TEMPLATES[Number(e.target.value)]
            if (tpl && confirm(t('app.replaceConfirm', { name: t(tpl.nameKey) }))) {
              loadCode(tpl.code[lang])
              setTimeout(() => setFitSignal((x) => x + 1), 300)
            }
          }}
          title={t('app.templatesTitle')}
        >
          <option value="" disabled>
            {t('app.templates')}
          </option>
          {FLOWCHART_TEMPLATES.map((tpl, i) => (
            <option key={tpl.nameKey} value={i}>
              {t(tpl.nameKey)}
            </option>
          ))}
        </select>

        <div className="seg mode-seg" title={t('app.mode')}>
          {MODES.map((m) => (
            <button key={m.mode} className={mode === m.mode ? 'on' : ''} onClick={() => setMode(m.mode)} title={t(`app.mode.${m.mode}`)} aria-label={t(`app.mode.${m.mode}`)}>
              <Icon name={m.icon} />
            </button>
          ))}
        </div>

        <select className="small-select" value={palette} onChange={(e) => setPalette(e.target.value as Palette)} title={t('app.palette')}>
          {PALETTES.map((p) => (
            <option key={p} value={p}>
              {t(`app.palette.${p}`)}
            </option>
          ))}
        </select>

        <select className="small-select" value={lang} onChange={(e) => setLang(e.target.value as Lang)} title={t('app.language')} aria-label={t('app.language')}>
          {LANGS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>

        <div className="seg">
          <button onClick={exportSvg} title={t('app.downloadSvg')}>
            <Icon name="download" /> SVG
          </button>
          <button onClick={exportPng} title={t('app.downloadPng')}>
            PNG
          </button>
        </div>
        <button className="btn" onClick={share} title={t('app.shareTitle')}>
          <Icon name="share" /> {t('app.share')}
        </button>
      </header>

      <main className="workspace">
        <FlowCanvas svg={svg} model={model} readOnlyReason={readOnlyReason} onChange={onCanvasChange} fitSignal={fitSignal} />

        <div className="resizer" onPointerDown={startResize} />

        <aside className="code-panel" style={{ width: panelWidth }}>
          <div className="panel-head">
            <span className="panel-title">
              <Icon name="file" /> {t('panel.code')}
            </span>
            <span className={`sync ${status.parseError || status.renderError ? 'warn' : 'ok'}`}>
              {status.renderError ? (
                <>
                  <Icon name="alert" size={14} /> {t('panel.error')}
                </>
              ) : status.parseError ? (
                <>
                  <Icon name="alert" size={14} /> {t('panel.codeOnly')}
                </>
              ) : (
                <>
                  <Icon name="check" size={14} /> {t('panel.synced')}
                </>
              )}
            </span>
            <button className="btn ghost" onClick={copyCode} title={t('panel.copyTitle')}>
              <Icon name="copy" /> {t('panel.copy')}
            </button>
          </div>
          <CodeEditor value={code} onChange={onEditorChange} errorLine={status.parseError?.line} dark={dark} />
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
                  <strong>{t('panel.visualEditor')}</strong> {parseMessage}.{!status.renderError && ` ${t('panel.readOnlyNote')}`}
                </div>
              )}
            </div>
          )}
          <div className="panel-foot">
            <span className="stats-text">
              {model && t('panel.stats', { nodes: model.nodes.length, edges: model.edges.length, subgraphs: model.subgraphs.length })}
            </span>
            <span className="credits">
              {t('footer.by')}{' '}
              <a href={AUTHOR.url} target="_blank" rel="noreferrer">
                {AUTHOR.name}
              </a>{' '}
              ·{' '}
              <a href={`${REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
                MIT
              </a>{' '}
              ·{' '}
              <a href={REPO_URL} target="_blank" rel="noreferrer" title={t('footer.source')}>
                GitHub
              </a>
            </span>
          </div>
        </aside>
      </main>
      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
