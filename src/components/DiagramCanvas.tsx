// Canvas genérico: muestra el SVG renderizado y, encima, una capa interactiva
// (barras flotantes, edición en línea, conectar arrastrando, selección, zoom y desplazamiento).
// Qué se puede hacer con cada elemento lo decide el adaptador de cada tipo de diagrama.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { sameTarget, type AdapterCtx, type CanvasAdapter, type Change, type Target, type ToolItem } from '../diagrams/types'
import { useI18n } from '../i18n'
import { Icon } from './Icon'

interface Props<M> {
  svg: string
  model: M | null
  adapter: CanvasAdapter<M>
  readOnlyReason?: string
  onChange: (m: M) => void
  fitSignal: number
  /** Cada incremento crea un elemento con onAdd (botón "+" de la barra superior) */
  addSignal?: number
  onAdd?: (m: M) => Change<M>
}

interface Editing {
  target: Target
  value: string
  multiline: boolean
  placeholder?: string
  x: number
  y: number
  w: number
}

interface Connecting {
  from: Target
  sx: number
  sy: number
  x: number
  y: number
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
  cx: number
  cy: number
}

const sel = (t: Target) => `[data-ds-kind="${CSS.escape(t.kind)}"][data-ds-id="${CSS.escape(t.id)}"]`

export function targetFromElement(el: EventTarget | Element | null): Target | null {
  if (!(el instanceof Element)) return null
  const n = el.closest('[data-ds-kind]')
  if (!n) return null
  return { kind: n.getAttribute('data-ds-kind')!, id: n.getAttribute('data-ds-id')! }
}

export function DiagramCanvas<M>({ svg, model, adapter, readOnlyReason, onChange, fitSignal, addSignal, onAdd }: Props<M>) {
  const { t: tr } = useI18n()
  const container = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 40, y: 40, k: 1 })
  const [version, setVersion] = useState(0)
  const [hover, setHover] = useState<Target | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [selected, setSelected] = useState<Target[]>([])
  const [editing, setEditing] = useState<Editing | null>(null)
  const [connecting, setConnecting] = useState<Connecting | null>(null)
  const pendingEdit = useRef<Target | null>(null)
  const clickTimer = useRef<number | undefined>(undefined)
  const hideTimer = useRef<number | undefined>(undefined)
  const fitted = useRef(false)
  const modelRef = useRef(model)
  const adapterRef = useRef(adapter)
  useEffect(() => {
    modelRef.current = model
    adapterRef.current = adapter
  })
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
      if (model) {
        try {
          adapter.index(el, model)
        } catch (e) {
          console.warn('index failed', e)
        }
      }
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
    if (fitSignal) {
      setSelected([])
      setHover(null)
      fit()
    }
  }, [fitSignal, fit])

  // ---------- Geometría ----------
  const findEl = useCallback((t: Target): Element | null => {
    const a = adapterRef.current.anchor?.(t) ?? t
    return stage.current?.querySelector(`${sel(a)}:not(.ds-hit)`) ?? null
  }, [])

  const rectOf = useCallback(
    (t: Target): Rect | null => {
      const el = findEl(t)
      const c = container.current
      if (!el || !c) return null
      const cr = c.getBoundingClientRect()
      if (el instanceof SVGGeometryElement && adapterRef.current.placement?.(t) === 'mid') {
        const len = el.getTotalLength()
        const p = el.getPointAtLength(len / 2)
        const m = el.getScreenCTM()
        if (!m) return null
        const x = p.x * m.a + p.y * m.c + m.e - cr.left
        const y = p.x * m.b + p.y * m.d + m.f - cr.top
        return { x: x - 1, y: y - 1, w: 2, h: 2, cx: x, cy: y }
      }
      const r = el.getBoundingClientRect()
      return { x: r.left - cr.left, y: r.top - cr.top, w: r.width, h: r.height, cx: r.left - cr.left + r.width / 2, cy: r.top - cr.top + r.height / 2 }
    },
    [findEl],
  )

  // ---------- Aplicar cambios ----------
  const apply = useCallback(
    (c: Change<M> | M) => {
      const ch = c && typeof c === 'object' && 'model' in (c as object) ? (c as Change<M>) : { model: c as M }
      if (ch.edit) pendingEdit.current = ch.edit
      if (ch.select) setSelected(ch.select)
      setMenu(null)
      onChange(ch.model)
    },
    [onChange],
  )

  useEffect(() => {
    if (addSignal && modelRef.current && onAdd) apply(onAdd(modelRef.current))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addSignal])

  // ---------- Edición en línea ----------
  const startEdit = useCallback(
    (t: Target) => {
      const m = modelRef.current
      const a = adapterRef.current
      if (!m || !a.getText) return
      const spec = a.getText(m, t)
      if (!spec) return
      const r = rectOf(t)
      if (!r) return
      const place = a.placement?.(t)
      setMenu(null)
      setEditing({
        target: t,
        value: spec.value,
        multiline: !!spec.multiline,
        placeholder: spec.placeholder,
        x: place === 'top-left' ? r.x + Math.min(r.w, 260) / 2 : r.cx,
        y: place === 'top-left' ? r.y + 14 : r.cy,
        w: Math.max(spec.multiline ? 240 : 140, Math.min(r.w + 40, 380)),
      })
    },
    [rectOf],
  )

  useEffect(() => {
    if (pendingEdit.current && findEl(pendingEdit.current)) {
      const t = pendingEdit.current
      pendingEdit.current = null
      startEdit(t)
    }
  }, [version, findEl, startEdit])

  const commitEdit = () => {
    if (!editing || !model || !adapter.setText) return
    const { target, value } = editing
    setEditing(null)
    onChange(adapter.setText(model, target, value))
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

  const panning = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)

  const onPointerMove = (e: React.PointerEvent) => {
    const p = panning.current
    if (p) {
      const dx = e.clientX - p.x
      const dy = e.clientY - p.y
      if (Math.abs(dx) + Math.abs(dy) > 3) p.moved = true
      if (p.moved) setView((v) => ({ ...v, x: p.vx + dx, y: p.vy + dy }))
      return
    }
    if (connecting || menu || !editable) return
    const t = targetFromElement(e.target)
    if (t) {
      cancelHide()
      if (!sameTarget(t, hover)) {
        setHover(t)
        setMenu(null)
      }
    } else if (hover) scheduleHide()
  }

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.button !== 1) return
    const t = targetFromElement(e.target)
    if (t && e.button === 0 && adapter.selectable?.(t)) return
    panning.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const p = panning.current
    panning.current = null
    if (p && !p.moved && !targetFromElement(e.target)) {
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
    if (!editable) return
    const t = targetFromElement(e.target)
    if (t && adapter.click && model && e.target instanceof Element) {
      // Se espera un poco por si es un doble clic (que no debe aplicar dos clics)
      const info = { el: e.target, clientX: e.clientX, clientY: e.clientY }
      window.clearTimeout(clickTimer.current)
      if (e.detail > 1) return
      const probe = adapter.click(model, t, info)
      if (probe) {
        clickTimer.current = window.setTimeout(() => {
          const m = modelRef.current
          const c = m && adapterRef.current.click?.(m, t, info)
          if (c) apply(c)
        }, 230)
        return
      }
    }
    if (t && adapter.selectable?.(t)) {
      setSelected((s) => {
        if (!(e.shiftKey || e.metaKey)) return [t]
        const has = s.some((x) => sameTarget(x, t))
        return has ? s.filter((x) => !sameTarget(x, t)) : [...s, t]
      })
    }
  }

  const onDoubleClick = (e: React.MouseEvent) => {
    window.clearTimeout(clickTimer.current)
    if (!model) return
    const t = targetFromElement(e.target)
    if (t) {
      const place = adapter.placement?.(t)
      const isContainer = place === 'top-left'
      if (!isContainer) return startEdit(t)
      // Contenedor: cabecera → renombrar; interior → crear dentro
      const r = rectOf(t)
      const cr = container.current!.getBoundingClientRect()
      if (r && e.clientY - cr.top < r.y + 28 && adapter.getText?.(model, t)) return startEdit(t)
    }
    const c = adapter.create?.(model, t, tr)
    if (c) apply(c)
  }

  // ---------- Conectar arrastrando ----------
  const startConnect = (e: React.PointerEvent, from: Target, sx: number, sy: number) => {
    e.stopPropagation()
    e.preventDefault()
    const cr = container.current!.getBoundingClientRect()
    setMenu(null)
    setConnecting({ from, sx, sy, x: e.clientX - cr.left, y: e.clientY - cr.top })
  }

  useEffect(() => {
    if (!connecting) return
    const cr = container.current!.getBoundingClientRect()
    const from = connecting.from
    const move = (e: PointerEvent) => setConnecting((c) => c && { ...c, x: e.clientX - cr.left, y: e.clientY - cr.top })
    const up = (e: PointerEvent) => {
      const m = modelRef.current
      const a = adapterRef.current
      setConnecting(null)
      setHover(null)
      if (!m || !a.connect) return
      const to = targetFromElement(document.elementFromPoint(e.clientX, e.clientY))
      if (!to) {
        const dist = Math.hypot(e.clientX - cr.left - connecting.sx, e.clientY - cr.top - connecting.sy)
        if (dist < 30) return
      }
      const c = a.connect(m, from, to, tr)
      if (c) apply(c)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connecting?.from.kind, connecting?.from.id])

  // ---------- Teclado ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement
      if (tgt.closest('input, textarea, .cm-editor, select')) return
      const m = modelRef.current
      const a = adapterRef.current
      if (!m) return
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected.length && a.remove) {
        e.preventDefault()
        onChange(a.remove(m, selected))
        setSelected([])
        setHover(null)
      } else if (e.key === 'Enter' && selected.length === 1) {
        e.preventDefault()
        startEdit(selected[0])
      } else if (e.key === 'Tab' && selected.length === 1 && a.addNext) {
        e.preventDefault()
        const c = a.addNext(m, selected[0], tr)
        if (c) apply(c)
      } else if (e.key === 'Escape') {
        setSelected([])
        setMenu(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected, onChange, startEdit, apply, tr])

  // Limpia la selección de elementos que ya no existen y la resalta en el SVG
  useEffect(() => {
    const st = stage.current
    if (!st) return
    st.querySelectorAll('.ds-selected').forEach((el) => el.classList.remove('ds-selected'))
    const alive = selected.filter((t) => st.querySelector(sel(t)))
    if (alive.length !== selected.length) setSelected(alive)
    for (const t of alive) st.querySelectorAll(`${sel(t)}:not(.ds-hit)`).forEach((el) => el.classList.add('ds-selected'))
  }, [selected, version])

  // ---------- Barras flotantes ----------
  const ctx: AdapterCtx<M> | null = model ? { model, t: tr, apply, edit: startEdit, selected } : null
  const single = selected.length === 1 ? selected[0] : null
  const active: Target | null = editing || connecting ? null : (hover ?? single)
  const activeRect = active && editable ? rectOf(active) : null
  void version
  void view

  const stop = {
    onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
    onDoubleClick: (e: React.MouseEvent) => e.stopPropagation(),
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
  }

  const renderItems = (items: ToolItem[], from: Target | null, r: Rect | null) =>
    items.map((it, i) => {
      if (it.type === 'tag')
        return (
          <span key={i} className="ds-tag">
            {it.text}
          </span>
        )
      if (it.type === 'connect')
        return (
          <button key={i} title={it.title} className="drag" onPointerDown={(e) => from && r && startConnect(e, from, r.cx, r.cy)}>
            <Icon name={it.icon} />
          </button>
        )
      if (it.type === 'button')
        return (
          <button
            key={i}
            title={it.title}
            className={`${it.danger ? 'danger' : ''} ${it.active ? 'on' : ''}`}
            onClick={() => {
              it.onClick()
              if (it.danger) setHover(null)
            }}
          >
            <Icon name={it.icon} />
          </button>
        )
      return (
        <div key={i} className="ds-menu-wrap">
          <button title={it.title} className={menu === it.id ? 'on' : ''} onClick={() => setMenu(menu === it.id ? null : it.id)}>
            <Icon name={it.icon} />
          </button>
          {menu === it.id && (
            <div className={`ds-menu ${it.layout === 'grid' ? 'grid' : it.layout === 'colors' ? 'colors' : ''}`}>
              {it.items.map((mi, j) =>
                it.layout === 'colors' ? (
                  <button
                    key={j}
                    className={`swatch ${mi.swatch ? '' : 'none'}`}
                    style={mi.swatch ? { background: mi.swatch } : undefined}
                    title={mi.label}
                    onClick={() => {
                      mi.onClick()
                      setMenu(null)
                    }}
                  >
                    {mi.swatch ? '' : '∅'}
                  </button>
                ) : (
                  <button
                    key={j}
                    className={mi.active ? 'on' : ''}
                    onClick={() => {
                      mi.onClick()
                      setMenu(null)
                    }}
                  >
                    {mi.hint && <code>{mi.hint}</code>}
                    <span>{mi.label}</span>
                  </button>
                ),
              )}
            </div>
          )}
        </div>
      )
    })

  const renderToolbar = () => {
    if (!active || !activeRect || !ctx) return null
    const r = activeRect
    const items = adapter.toolbar(active, ctx)
    const place = adapter.placement?.(active) ?? 'above'
    const canConnect = adapter.connectable?.(active)
    const above = r.y > 56
    let style: React.CSSProperties
    let cls = 'ds-toolbar'
    if (place === 'top-left') {
      style = { left: r.x + 4, top: r.y - 8 }
      cls += ' left'
    } else if (place === 'mid') {
      style = { left: r.cx, top: r.cy - 14 }
    } else {
      style = { left: r.cx, top: above ? r.y - 12 : r.y + r.h + 12 }
      if (!above) cls += ' below'
    }
    const ports = canConnect
      ? [
          { x: r.cx, y: r.y },
          { x: r.x + r.w, y: r.cy },
          { x: r.cx, y: r.y + r.h },
          { x: r.x, y: r.cy },
        ]
      : []
    return (
      <>
        {ports.map((p, i) => (
          <div
            key={i}
            className="ds-port"
            style={{ left: p.x, top: p.y }}
            title={tr('canvas.dragToConnect')}
            onPointerEnter={cancelHide}
            onPointerDown={(e) => startConnect(e, active, p.x, p.y)}
          />
        ))}
        {items.length > 0 && (
          <div className={cls} style={style} onPointerEnter={cancelHide} onPointerLeave={() => !menu && hover && scheduleHide()} {...stop}>
            {renderItems(items, active, r)}
          </div>
        )}
      </>
    )
  }

  const selActions = ctx && selected.length > 1 && adapter.selectionActions ? adapter.selectionActions(selected, ctx) : []

  return (
    <div
      className={`canvas ${connecting ? 'connecting' : ''} ${editable ? '' : 'readonly'}`}
      ref={container}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={() => hover && !menu && scheduleHide()}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div className="canvas-grid" style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.k}px ${24 * view.k}px` }} />
      <div ref={stage} className="stage" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }} />

      <div className="overlay">
        {renderToolbar()}

        {connecting && (
          <svg className="ds-connect-line">
            <line x1={connecting.sx} y1={connecting.sy} x2={connecting.x} y2={connecting.y} />
            <circle cx={connecting.x} cy={connecting.y} r={5} />
          </svg>
        )}

        {editing &&
          (editing.multiline ? (
            <textarea
              className="ds-inline-edit multiline"
              autoFocus
              rows={Math.min(12, Math.max(3, editing.value.split('\n').length + 1))}
              style={{ left: editing.x, top: editing.y, width: editing.w }}
              value={editing.value}
              placeholder={editing.placeholder}
              onFocus={(e) => {
                const n = e.currentTarget.value.length
                e.currentTarget.setSelectionRange(n, n)
              }}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) commitEdit()
                if (e.key === 'Escape') setEditing(null)
                e.stopPropagation()
              }}
              onBlur={commitEdit}
              {...stop}
            />
          ) : (
            <input
              className="ds-inline-edit"
              autoFocus
              style={{ left: editing.x, top: editing.y, width: editing.w }}
              value={editing.value}
              placeholder={editing.placeholder}
              onFocus={(e) => e.currentTarget.select()}
              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitEdit()
                if (e.key === 'Escape') setEditing(null)
                e.stopPropagation()
              }}
              onBlur={commitEdit}
              {...stop}
            />
          ))}
        {editing?.multiline && (
          <div className="ds-edit-hint" style={{ left: editing.x, top: editing.y }}>
            {tr('canvas.multilineHint')}
          </div>
        )}

        {selActions.length > 0 && (
          <div className="ds-selbar" {...stop}>
            <span>{tr('sel.count', { n: selected.length })}</span>
            {selActions.map((it, i) =>
              it.type === 'button' ? (
                <button key={i} className={it.danger ? 'danger' : ''} onClick={it.onClick}>
                  <Icon name={it.icon} /> {it.title}
                </button>
              ) : null,
            )}
          </div>
        )}
      </div>

      {!editable && readOnlyReason && (
        <div className="canvas-banner">
          <Icon name="lock" /> {tr('canvas.readOnly', { reason: readOnlyReason })}
        </div>
      )}
      {editable && model && adapter.isEmpty?.(model) && <div className="canvas-empty">{tr(adapter.emptyHintKey ?? 'canvas.empty')}</div>}

      <div className="zoom-ctl" {...stop}>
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
      <div className="canvas-hint">{tr(adapter.hintKey)}</div>
    </div>
  )
}
