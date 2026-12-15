import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FlowModel } from '../diagrams/flowchart/model'
import { HEADS, SHAPES, STROKES } from '../diagrams/flowchart/model'
import * as ops from '../diagrams/flowchart/ops'
import { indexSvg } from '../diagrams/flowchart/svgIndex'
import { Icon } from './Icon'
import { useI18n } from '../i18n'

interface Props {
  svg: string
  model: FlowModel | null
  readOnlyReason?: string
  onChange: (m: FlowModel) => void
  fitSignal: number
}

type Target = { kind: 'node'; id: string } | { kind: 'edge'; index: number } | { kind: 'cluster'; id: string }

interface Editing {
  target: Target
  value: string
  x: number
  y: number
  w: number
}

interface Connecting {
  from: string
  sx: number
  sy: number
  x: number
  y: number
}

const COLORS = ['#ffffff', '#fde68a', '#fecaca', '#bbf7d0', '#bfdbfe', '#ddd6fe', '#fbcfe8', '#e5e7eb', '#f97316', '#ef4444', '#22c55e', '#3b82f6', '#8b5cf6', '#1f2937']

const sameTarget = (a: Target | null, b: Target | null) =>
  !!a && !!b && a.kind === b.kind && (a.kind === 'edge' ? a.index === (b as { index: number }).index : (a as { id: string }).id === (b as { id: string }).id)

export function FlowCanvas({ svg, model, readOnlyReason, onChange, fitSignal }: Props) {
  const { t: tr } = useI18n()
  const container = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 40, y: 40, k: 1 })
  const [version, setVersion] = useState(0)
  const [hover, setHover] = useState<Target | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [editing, setEditing] = useState<Editing | null>(null)
  const [connecting, setConnecting] = useState<Connecting | null>(null)
  const pendingEdit = useRef<Target | null>(null)
  const hideTimer = useRef<number | undefined>(undefined)
  const fitted = useRef(false)
  const modelRef = useRef(model)
  modelRef.current = model
  const editable = !!model

  // ---------- Render del SVG y anotación ----------
  useLayoutEffect(() => {
    const st = stage.current
    if (!st) return
    st.innerHTML = svg
    const el = st.querySelector('svg')
    if (el) {
      const vb = el.viewBox.baseVal
      if (vb && vb.width) {
        el.setAttribute('width', String(vb.width))
        el.setAttribute('height', String(vb.height))
      }
      el.style.maxWidth = 'none'
      if (model) indexSvg(el, model)
    }
    setVersion((v) => v + 1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [svg])

  const fit = useCallback(() => {
    const el = stage.current?.querySelector('svg')
    const c = container.current
    if (!el || !c) return
    const w = Number(el.getAttribute('width')) || el.getBoundingClientRect().width
    const h = Number(el.getAttribute('height')) || el.getBoundingClientRect().height
    const cw = c.clientWidth
    const ch = c.clientHeight
    const k = Math.min(1.5, Math.max(0.2, Math.min((cw - 80) / w, (ch - 80) / h)))
    setView({ k, x: (cw - w * k) / 2, y: (ch - h * k) / 2 })
  }, [])

  useEffect(() => {
    if (!fitted.current && svg) {
      fitted.current = true
      fit()
    }
  }, [svg, fit])

  useEffect(() => {
    if (fitSignal) fit()
  }, [fitSignal, fit])

  // ---------- Helpers de geometría ----------
  const findEl = useCallback((t: Target): Element | null => {
    const st = stage.current
    if (!st) return null
    if (t.kind === 'node') return st.querySelector(`[data-ds-node="${CSS.escape(t.id)}"]`)
    if (t.kind === 'cluster') return st.querySelector(`[data-ds-cluster="${CSS.escape(t.id)}"]`)
    return st.querySelector(`path[data-ds-edge="${t.index}"]:not(.ds-edge-hit)`)
  }, [])

  const rectOf = useCallback(
    (t: Target) => {
      const el = findEl(t)
      const c = container.current
      if (!el || !c) return null
      const cr = c.getBoundingClientRect()
      if (t.kind === 'edge') {
        const path = el as SVGPathElement
        const len = path.getTotalLength()
        const p = path.getPointAtLength(len / 2)
        const m = path.getScreenCTM()
        if (!m) return null
        const x = p.x * m.a + p.y * m.c + m.e - cr.left
        const y = p.x * m.b + p.y * m.d + m.f - cr.top
        return { x: x - 1, y: y - 1, w: 2, h: 2, cx: x, cy: y }
      }
      const target = t.kind === 'cluster' ? el.querySelector('rect') ?? el : el
      const r = target.getBoundingClientRect()
      return { x: r.left - cr.left, y: r.top - cr.top, w: r.width, h: r.height, cx: r.left - cr.left + r.width / 2, cy: r.top - cr.top + r.height / 2 }
    },
    [findEl],
  )

  const targetFromEvent = (el: EventTarget | null): Target | null => {
    if (!(el instanceof Element)) return null
    const n = el.closest('[data-ds-node]')
    if (n) return { kind: 'node', id: n.getAttribute('data-ds-node')! }
    const e = el.closest('[data-ds-edge]')
    if (e) return { kind: 'edge', index: Number(e.getAttribute('data-ds-edge')) }
    const c = el.closest('[data-ds-cluster]')
    if (c) return { kind: 'cluster', id: c.getAttribute('data-ds-cluster')! }
    return null
  }

  // ---------- Edición en línea ----------
  const startEdit = useCallback(
    (t: Target) => {
      const m = modelRef.current
      if (!m) return
      const r = rectOf(t)
      if (!r) return
      let value = ''
      if (t.kind === 'node') value = m.nodes.find((n) => n.id === t.id)?.label ?? ''
      else if (t.kind === 'edge') value = m.edges[t.index]?.label ?? ''
      else value = m.subgraphs.find((s) => s.id === t.id)?.label ?? ''
      const y = t.kind === 'cluster' ? r.y + 14 : r.cy
      setMenu(null)
      setEditing({ target: t, value, x: r.cx, y, w: Math.max(140, Math.min(r.w + 40, 360)) })
    },
    [rectOf],
  )

  // Abre el editor de un elemento recién creado tras el siguiente render
  useEffect(() => {
    if (pendingEdit.current && findEl(pendingEdit.current)) {
      const t = pendingEdit.current
      pendingEdit.current = null
      startEdit(t)
    }
  }, [version, findEl, startEdit])

  const commitEdit = () => {
    if (!editing || !model) return
    const { target: t, value } = editing
    setEditing(null)
    if (t.kind === 'node') onChange(ops.renameNode(model, t.id, value))
    else if (t.kind === 'edge') onChange(ops.setEdgeLabel(model, t.index, value))
    else onChange(ops.renameSubgraph(model, t.id, value))
  }

  // ---------- Hover ----------
  const scheduleHide = () => {
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      setHover(null)
      setMenu(null)
    }, 350)
  }
  const cancelHide = () => window.clearTimeout(hideTimer.current)

  const onPointerMove = (e: React.PointerEvent) => {
    if (connecting || panning.current || menu) return
    const t = targetFromEvent(e.target)
    if (t) {
      cancelHide()
      if (!sameTarget(t, hover)) {
        setHover(t)
        setMenu(null)
      }
    } else if (hover) scheduleHide()
  }

  // ---------- Pan & zoom ----------
  const panning = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return
    const t = targetFromEvent(e.target)
    if (t && t.kind !== 'cluster' && e.button === 0) return
    panning.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPanMove = (e: React.PointerEvent) => {
    const p = panning.current
    if (!p) return
    const dx = e.clientX - p.x
    const dy = e.clientY - p.y
    if (Math.abs(dx) + Math.abs(dy) > 3) p.moved = true
    if (p.moved) setView((v) => ({ ...v, x: p.vx + dx, y: p.vy + dy }))
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const p = panning.current
    panning.current = null
    if (p && !p.moved && !targetFromEvent(e.target)) {
      setSelected([])
      setMenu(null)
    }
  }

  useEffect(() => {
    const c = container.current
    if (!c) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = c.getBoundingClientRect()
      const mx = e.clientX - r.left
      const my = e.clientY - r.top
      if (!e.ctrlKey && !e.metaKey) {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
      } else {
        const factor = Math.exp(-e.deltaY * 0.01)
        setView((v) => {
          const k = Math.min(4, Math.max(0.15, v.k * factor))
          return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
        })
      }
    }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => c.removeEventListener('wheel', onWheel)
  }, [])

  const zoomBy = (f: number) => {
    const c = container.current!
    const mx = c.clientWidth / 2
    const my = c.clientHeight / 2
    setView((v) => {
      const k = Math.min(4, Math.max(0.15, v.k * f))
      return { k, x: mx - ((mx - v.x) * k) / v.k, y: my - ((my - v.y) * k) / v.k }
    })
  }

  // ---------- Click / doble click ----------
  const onClick = (e: React.MouseEvent) => {
    const t = targetFromEvent(e.target)
    if (t?.kind === 'node') {
      setSelected((s) => (e.shiftKey || e.metaKey ? (s.includes(t.id) ? s.filter((x) => x !== t.id) : [...s, t.id]) : [t.id]))
    }
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!model) return
    const t = targetFromEvent(e.target)
    if (t && t.kind !== 'cluster') return startEdit(t)
    if (t?.kind === 'cluster') {
      // Doble clic en la cabecera del subgrafo: renombrar; en el interior: nuevo nodo dentro
      const r = rectOf(t)
      const cr = container.current!.getBoundingClientRect()
      if (r && e.clientY - cr.top < r.y + 28) return startEdit(t)
    }
    const id = ops.freshId(model)
    pendingEdit.current = { kind: 'node', id }
    onChange(ops.addNode(model, id, tr('canvas.newNode'), t?.kind === 'cluster' ? t.id : undefined))
  }

  // ---------- Conectar arrastrando ----------
  const startConnect = (e: React.PointerEvent, from: string, sx: number, sy: number) => {
    e.stopPropagation()
    e.preventDefault()
    const cr = container.current!.getBoundingClientRect()
    setMenu(null)
    setConnecting({ from, sx, sy, x: e.clientX - cr.left, y: e.clientY - cr.top })
  }

  useEffect(() => {
    if (!connecting) return
    const cr = container.current!.getBoundingClientRect()
    const move = (e: PointerEvent) => setConnecting((c) => c && { ...c, x: e.clientX - cr.left, y: e.clientY - cr.top })
    const up = (e: PointerEvent) => {
      const m = modelRef.current
      setConnecting(null)
      setHover(null)
      if (!m) return
      const t = targetFromEvent(document.elementFromPoint(e.clientX, e.clientY))
      if (t?.kind === 'node' || t?.kind === 'cluster') {
        if (t.id !== connecting.from) onChange(ops.addEdge(m, connecting.from, t.id))
      }
      else if (!t) {
        const dist = Math.hypot(e.clientX - cr.left - connecting.sx, e.clientY - cr.top - connecting.sy)
        if (dist < 30) return
        const id = ops.freshId(m)
        pendingEdit.current = { kind: 'node', id }
        onChange(ops.addChild(m, connecting.from, id, tr('canvas.newNode')))
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connecting?.from])

  // ---------- Teclado ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement
      if (tgt.closest('input, textarea, .cm-editor, select')) return
      const m = modelRef.current
      if (!m) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length) {
        e.preventDefault()
        onChange(ops.deleteNodes(m, selected))
        setSelected([])
        setHover(null)
      } else if (e.key === 'Enter' && selected.length === 1) {
        e.preventDefault()
        startEdit({ kind: 'node', id: selected[0] })
      } else if (e.key === 'Tab' && selected.length === 1) {
        e.preventDefault()
        const id = ops.freshId(m)
        pendingEdit.current = { kind: 'node', id }
        onChange(ops.addChild(m, selected[0], id, tr('canvas.newNode')))
        setSelected([id])
      } else if (e.key === 'Escape') {
        setSelected([])
        setMenu(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, onChange, startEdit, tr])

  // Limpia la selección de nodos que ya no existen
  useEffect(() => {
    if (!model) return
    setSelected((s) => {
      const f = s.filter((id) => model.nodes.some((n) => n.id === id))
      return f.length === s.length ? s : f
    })
  }, [model])

  // Resalta la selección en el SVG
  useEffect(() => {
    const st = stage.current
    if (!st) return
    st.querySelectorAll('.ds-selected').forEach((el) => el.classList.remove('ds-selected'))
    for (const id of selected) st.querySelector(`[data-ds-node="${CSS.escape(id)}"]`)?.classList.add('ds-selected')
  }, [selected, version])

  // ---------- Toolbars ----------
  const active: Target | null = editing || connecting ? null : hover ?? (selected.length === 1 ? { kind: 'node', id: selected[0] } : null)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const activeRect = active && editable ? rectOf(active) : null
  void version
  void view

  const toolbarProps = {
    onPointerEnter: cancelHide,
    onPointerLeave: () => !menu && hover && scheduleHide(),
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
  }

  const renderNodeToolbar = (id: string, r: NonNullable<typeof activeRect>) => {
    const m = model!
    const node = m.nodes.find((n) => n.id === id)
    if (!node) return null
    const above = r.y > 56
    const ports = [
      { x: r.cx, y: r.y },
      { x: r.x + r.w, y: r.cy },
      { x: r.cx, y: r.y + r.h },
      { x: r.x, y: r.cy },
    ]
    const sel = selected.includes(id) && selected.length > 1 ? selected : [id]
    return (
      <>
        {ports.map((p, i) => (
          <div
            key={i}
            className="ds-port"
            style={{ left: p.x, top: p.y }}
            title={tr('canvas.dragToConnect')}
            onPointerEnter={cancelHide}
            onPointerDown={(e) => startConnect(e, id, p.x, p.y)}
          />
        ))}
        <div className={`ds-toolbar ${above ? '' : 'below'}`} style={{ left: r.cx, top: above ? r.y - 12 : r.y + r.h + 12 }} {...toolbarProps}>
          <button title={tr('node.edit')} onClick={() => startEdit({ kind: 'node', id })}>
            <Icon name="edit" />
          </button>
          <div className="ds-menu-wrap">
            <button title={tr('node.shape')} className={menu === 'shape' ? 'on' : ''} onClick={() => setMenu(menu === 'shape' ? null : 'shape')}>
              <Icon name="shape" />
            </button>
            {menu === 'shape' && (
              <div className="ds-menu grid">
                {SHAPES.map((s) => (
                  <button
                    key={s.shape}
                    className={node.shape === s.shape ? 'on' : ''}
                    onClick={() => {
                      onChange(ops.setShape(m, id, s.shape))
                      setMenu(null)
                    }}
                  >
                    <code>{`${s.open}…${s.close}`}</code>
                    <span>{tr(`shape.${s.shape}`)}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="ds-menu-wrap">
            <button title={tr('node.color')} className={menu === 'color' ? 'on' : ''} onClick={() => setMenu(menu === 'color' ? null : 'color')}>
              <Icon name="palette" />
            </button>
            {menu === 'color' && (
              <div className="ds-menu colors">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    className="swatch"
                    style={{ background: c }}
                    title={c}
                    onClick={() => {
                      onChange(ops.setNodeFill(m, sel, c))
                      setMenu(null)
                    }}
                  />
                ))}
                <button
                  className="swatch none"
                  title={tr('node.noColor')}
                  onClick={() => {
                    onChange(ops.setNodeFill(m, sel, null))
                    setMenu(null)
                  }}
                >
                  ∅
                </button>
              </div>
            )}
          </div>
          <button title={tr('node.connect')} className="drag" onPointerDown={(e) => startConnect(e, id, r.cx, r.cy)}>
            <Icon name="link" />
          </button>
          <button
            title={tr('node.addChild')}
            onClick={() => {
              const nid = ops.freshId(m)
              pendingEdit.current = { kind: 'node', id: nid }
              onChange(ops.addChild(m, id, nid, tr('canvas.newNode')))
              setSelected([nid])
              setHover(null)
            }}
          >
            <Icon name="plus" />
          </button>
          {node.parent && (
            <button title={tr('node.leaveSubgraph')} onClick={() => onChange(ops.moveToSubgraph(m, [id], m.subgraphs.find((s) => s.id === node.parent)?.parent))}>
              <Icon name="ungroup" />
            </button>
          )}
          <button
            title={tr('node.delete')}
            className="danger"
            onClick={() => {
              onChange(ops.deleteNodes(m, [id]))
              setHover(null)
            }}
          >
            <Icon name="trash" />
          </button>
          <span className="ds-tag">{id}</span>
        </div>
      </>
    )
  }

  const renderEdgeToolbar = (index: number, r: NonNullable<typeof activeRect>) => {
    const m = model!
    const edge = m.edges[index]
    if (!edge) return null
    return (
      <div className="ds-toolbar" style={{ left: r.cx, top: r.cy - 14 }} {...toolbarProps}>
        <button title={tr('edge.edit')} onClick={() => startEdit({ kind: 'edge', index })}>
          <Icon name="edit" />
        </button>
        <div className="ds-menu-wrap">
          <button title={tr('edge.stroke')} className={menu === 'stroke' ? 'on' : ''} onClick={() => setMenu(menu === 'stroke' ? null : 'stroke')}>
            <Icon name="stroke" />
          </button>
          {menu === 'stroke' && (
            <div className="ds-menu">
              {STROKES.map((s) => (
                <button
                  key={s.stroke}
                  className={edge.stroke === s.stroke ? 'on' : ''}
                  onClick={() => {
                    onChange(ops.setEdgeStroke(m, index, s.stroke))
                    setMenu(null)
                  }}
                >
                  <span className={`stroke-sample ${s.stroke}`} />
                  <span>{tr(`stroke.${s.stroke}`)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="ds-menu-wrap">
          <button title={tr('edge.head')} className={menu === 'head' ? 'on' : ''} onClick={() => setMenu(menu === 'head' ? null : 'head')}>
            <Icon name="arrow" />
          </button>
          {menu === 'head' && (
            <div className="ds-menu">
              {HEADS.map((h) => (
                <button
                  key={h.head}
                  className={edge.head === h.head ? 'on' : ''}
                  onClick={() => {
                    onChange(ops.setEdgeHead(m, index, h.head))
                    setMenu(null)
                  }}
                >
                  <span>{tr(`head.${h.head}`)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button title={tr('edge.bidir')} className={edge.bidir ? 'on' : ''} onClick={() => onChange(ops.toggleBidir(m, index))}>
          <Icon name="bidir" />
        </button>
        <button title={tr('edge.reverse')} onClick={() => onChange(ops.reverseEdge(m, index))}>
          <Icon name="swap" />
        </button>
        <button
          title={tr('edge.delete')}
          className="danger"
          onClick={() => {
            onChange(ops.deleteEdge(m, index))
            setHover(null)
          }}
        >
          <Icon name="trash" />
        </button>
        <span className="ds-tag">
          {edge.from} → {edge.to}
        </span>
      </div>
    )
  }

  const renderClusterToolbar = (id: string, r: NonNullable<typeof activeRect>) => {
    const m = model!
    return (
      <div className="ds-toolbar left" style={{ left: r.x + 4, top: r.y - 8 }} {...toolbarProps}>
        <button title={tr('cluster.rename')} onClick={() => startEdit({ kind: 'cluster', id })}>
          <Icon name="edit" />
        </button>
        <button
          title={tr('cluster.addNode')}
          onClick={() => {
            const nid = ops.freshId(m)
            pendingEdit.current = { kind: 'node', id: nid }
            onChange(ops.addNode(m, nid, tr('canvas.newNode'), id))
          }}
        >
          <Icon name="plus" />
        </button>
        <button
          title={tr('cluster.ungroup')}
          onClick={() => {
            onChange(ops.ungroup(m, id))
            setHover(null)
          }}
        >
          <Icon name="ungroup" />
        </button>
        <span className="ds-tag">subgraph {id}</span>
      </div>
    )
  }

  const connectSource = connecting
  return (
    <div
      className={`canvas ${connecting ? 'connecting' : ''} ${editable ? '' : 'readonly'}`}
      ref={container}
      onPointerMove={(e) => {
        onPanMove(e)
        onPointerMove(e)
      }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={() => hover && !menu && scheduleHide()}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div className="canvas-grid" style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.k}px ${24 * view.k}px` }} />
      <div ref={stage} className="stage" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }} />

      {/* Capa de interacción */}
      <div className="overlay">
        {activeRect && active?.kind === 'node' && renderNodeToolbar(active.id, activeRect)}
        {activeRect && active?.kind === 'edge' && renderEdgeToolbar(active.index, activeRect)}
        {activeRect && active?.kind === 'cluster' && renderClusterToolbar(active.id, activeRect)}

        {connectSource && (
          <svg className="ds-connect-line">
            <line x1={connectSource.sx} y1={connectSource.sy} x2={connectSource.x} y2={connectSource.y} />
            <circle cx={connectSource.x} cy={connectSource.y} r={5} />
          </svg>
        )}

        {editing && (
          <input
            className="ds-inline-edit"
            autoFocus
            style={{ left: editing.x, top: editing.y, width: editing.w }}
            value={editing.value}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setEditing({ ...editing, value: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitEdit()
              if (e.key === 'Escape') setEditing(null)
              e.stopPropagation()
            }}
            onBlur={commitEdit}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
          />
        )}

        {model && selected.length > 1 && (
          <div className="ds-selbar" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
            <span>{tr('sel.count', { n: selected.length })}</span>
            <button
              onClick={() => {
                const sgId = ops.freshId(model, 'grupo')
                onChange(ops.groupNodes(model, selected, sgId, tr('canvas.newGroup')))
                pendingEdit.current = { kind: 'cluster', id: sgId }
                setSelected([])
              }}
            >
              <Icon name="group" /> {tr('sel.group')}
            </button>
            <button
              onClick={() => {
                let m2 = model
                for (let i = 0; i < selected.length - 1; i++) m2 = ops.addEdge(m2, selected[i], selected[i + 1])
                onChange(m2)
              }}
            >
              <Icon name="link" /> {tr('sel.chain')}
            </button>
            <button
              className="danger"
              onClick={() => {
                onChange(ops.deleteNodes(model, selected))
                setSelected([])
              }}
            >
              <Icon name="trash" /> {tr('sel.delete')}
            </button>
          </div>
        )}
      </div>

      {!editable && readOnlyReason && (
        <div className="canvas-banner">
          <Icon name="lock" /> {tr('canvas.readOnly', { reason: readOnlyReason })}
        </div>
      )}
      {editable && model && model.nodes.length === 0 && (
        <div className="canvas-empty">{tr('canvas.empty')}</div>
      )}

      <div className="zoom-ctl" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <button onClick={() => zoomBy(1 / 1.2)} title={tr('canvas.zoomOut')}>
          −
        </button>
        <span>{Math.round(view.k * 100)}%</span>
        <button onClick={() => zoomBy(1.2)} title={tr('canvas.zoomIn')}>
          +
        </button>
        <button onClick={fit} title={tr('canvas.fit')}>
          <Icon name="fit" />
        </button>
      </div>
      <div className="canvas-hint">{tr('canvas.hint')}</div>
    </div>
  )
}
