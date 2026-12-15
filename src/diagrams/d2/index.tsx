import type { CanvasAdapter, DiagramDef, ToolItem } from '../types'
import { COLORS, freshName } from '../common'
import { addHit, mark } from '../svgUtil'
import type { TFunc } from '../../i18n'
import { renderD2 } from '../../lib/engines'
import { allShapes, findShape, fullPath, parseD2, serializeD2, type ConnOp, type D2Model, type D2Shape } from './model'

const clone = (m: D2Model): D2Model => structuredClone(m)
const SHAPES = ['rectangle', 'square', 'oval', 'circle', 'diamond', 'hexagon', 'cylinder', 'queue', 'package', 'page', 'document', 'parallelogram', 'step', 'callout', 'stored_data', 'person', 'cloud']
const OPS: ConnOp[] = ['->', '<-', '<->', '--']

const decode = (cls: string): string | null => {
  try {
    return atob(cls).replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/&#34;|&quot;/g, '"')
  } catch {
    return null
  }
}

function index(svg: SVGSVGElement, m: D2Model) {
  const shapes = new Map(allShapes(m).map((p) => [p.toLowerCase(), p]))
  // Clave de cada conexión: "<ámbito>.(<de> <op> <a>)[k]"
  const connKeys = new Map<string, number>()
  const counter = new Map<string, number>()
  m.conns.forEach((c, i) => {
    const base = `${c.scope ? c.scope + '.' : ''}(${c.from} ${c.op} ${c.to})`.toLowerCase()
    const k = counter.get(base) ?? 0
    counter.set(base, k + 1)
    connKeys.set(`${base}[${k}]`, i)
  })
  svg.querySelectorAll('g[class]').forEach((g) => {
    for (const cls of Array.from(g.classList)) {
      const id = decode(cls)
      if (!id) continue
      const key = id.toLowerCase().replace(/"/g, '')
      const shape = shapes.get(key)
      if (shape) {
        mark(g, 'shape', shape)
        return
      }
      const ci = connKeys.get(key)
      if (ci !== undefined) {
        mark(g, 'conn', String(ci))
        const path = g.querySelector('path')
        if (path) addHit(path, 'conn', String(ci))
        return
      }
    }
  })
}

function newShape(m: D2Model, t: TFunc, parentPath?: string): { model: D2Model; path: string } {
  const r = clone(m)
  const parent = parentPath ? findShape(r, parentPath)?.shape ?? r.root : r.root
  const id = freshName(
    parent.children.map((c) => c.id),
    t('d2.newId'),
  )
  parent.children.push({ id, label: t('canvas.newNode'), attrs: [], children: [], raw: [] })
  return { model: r, path: parentPath ? `${parentPath}.${id}` : id }
}

const addConn = (m: D2Model, from: string, to: string): D2Model => ({ ...clone(m), conns: [...m.conns, { scope: '', from, to, op: '->', attrs: [] }] })

function removeShapes(m: D2Model, paths: string[]): D2Model {
  const r = clone(m)
  const dead = paths.map((p) => p.toLowerCase())
  const isDead = (p: string) => dead.some((d) => p.toLowerCase() === d || p.toLowerCase().startsWith(d + '.'))
  for (const p of paths) {
    const f = findShape(r, p)
    if (f) f.parent.children = f.parent.children.filter((c) => c !== f.shape)
  }
  r.conns = r.conns.filter((c) => !isDead(fullPath(c, 'from')) && !isDead(fullPath(c, 'to')) && !(c.scope && isDead(c.scope)))
  return r
}

function setAttr(attrs: D2Shape['attrs'], k: string, v: string | null) {
  const i = attrs.findIndex((a) => a.k === k)
  if (v === null) {
    if (i >= 0) attrs.splice(i, 1)
  } else if (i >= 0) attrs[i].v = v
  else attrs.push({ k, v })
}

const adapter: CanvasAdapter<D2Model> = {
  index,
  hintKey: 'canvas.hint',
  isEmpty: (m) => m.root.children.length === 0,
  placement: (t) => (t.kind === 'conn' ? 'mid' : t.kind === 'container' ? 'top-left' : 'above'),
  selectable: (t) => t.kind === 'shape',
  connectable: (t) => t.kind === 'shape',

  getText(m, t) {
    if (t.kind === 'shape') {
      const s = findShape(m, t.id)?.shape
      return s ? { value: s.label ?? s.id } : null
    }
    if (t.kind === 'conn') return { value: m.conns[Number(t.id)]?.label ?? '' }
    return null
  },
  setText(m, t, v) {
    const r = clone(m)
    if (t.kind === 'shape') {
      const s = findShape(r, t.id)?.shape
      if (s) s.label = v.trim() && v.trim() !== s.id ? v.trim() : undefined
    } else {
      const c = r.conns[Number(t.id)]
      if (c) c.label = v.trim() || undefined
    }
    return r
  },

  connect(m, from, to, t) {
    if (to?.kind === 'shape') return to.id === from.id ? null : { model: addConn(m, from.id, to.id) }
    if (to) return null
    const parent = from.id.includes('.') ? from.id.slice(0, from.id.lastIndexOf('.')) : undefined
    const n = newShape(m, t, parent)
    return { model: addConn(n.model, from.id, n.path), edit: { kind: 'shape', id: n.path } }
  },
  create(m, inside, t) {
    const n = newShape(m, t, inside?.kind === 'shape' && findShape(m, inside.id)?.shape.children.length ? inside.id : undefined)
    return { model: n.model, edit: { kind: 'shape', id: n.path } }
  },
  addNext(m, from, t) {
    const c = adapter.connect!(m, from, null, t)
    return c && { ...c, select: c.edit ? [c.edit] : [] }
  },
  remove: (m, ts) => removeShapes(
    m,
    ts.filter((x) => x.kind === 'shape').map((x) => x.id),
  ),

  toolbar(target, { model: m, t, apply, edit, selected }): ToolItem[] {
    if (target.kind === 'shape') {
      const f = findShape(m, target.id)
      if (!f) return []
      const s = f.shape
      const paths = selected.length > 1 && selected.some((x) => x.id === target.id) ? selected.map((x) => x.id) : [target.id]
      const shapeAttr = s.attrs.find((a) => a.k === 'shape')?.v ?? 'rectangle'
      const update = (fn: (x: D2Shape) => void, ps = [target.id]) => {
        const r = clone(m)
        for (const p of ps) {
          const x = findShape(r, p)?.shape
          if (x) fn(x)
        }
        apply(r)
      }
      return [
        { type: 'button', icon: 'edit', title: t('node.edit'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'shape',
          icon: 'shape',
          title: t('node.shape'),
          layout: 'grid',
          items: SHAPES.map((sh) => ({ label: sh, active: shapeAttr === sh, onClick: () => update((x) => setAttr(x.attrs, 'shape', sh === 'rectangle' ? null : sh)) })),
        },
        {
          type: 'menu',
          id: 'color',
          icon: 'palette',
          title: t('node.color'),
          layout: 'colors',
          items: [
            ...COLORS.map((c) => ({ label: c, swatch: c, onClick: () => update((x) => setAttr(x.attrs, 'style.fill', `"${c}"`), paths) })),
            { label: t('node.noColor'), onClick: () => update((x) => setAttr(x.attrs, 'style.fill', null), paths) },
          ],
        },
        { type: 'connect', icon: 'link', title: t('node.connect') },
        {
          type: 'button',
          icon: 'plus',
          title: t('node.addChild'),
          onClick: () => {
            const c = adapter.addNext!(m, target, t)
            if (c) apply(c)
          },
        },
        {
          type: 'button',
          icon: 'group',
          title: t('d2.addInside'),
          onClick: () => {
            const n = newShape(m, t, target.id)
            apply({ model: n.model, edit: { kind: 'shape', id: n.path } })
          },
        },
        { type: 'button', icon: 'trash', title: t('node.delete'), danger: true, onClick: () => apply(removeShapes(m, [target.id])) },
        { type: 'tag', text: target.id },
      ]
    }
    if (target.kind === 'conn') {
      const i = Number(target.id)
      const c = m.conns[i]
      if (!c) return []
      const dashed = c.attrs.some((a) => a.k === 'style.stroke-dash')
      const update = (fn: (x: typeof c) => void) => {
        const r = clone(m)
        fn(r.conns[i])
        apply(r)
      }
      return [
        { type: 'button', icon: 'edit', title: t('edge.edit'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'op',
          icon: 'arrow',
          title: t('edge.head'),
          items: OPS.map((op) => ({ label: t(`d2.op.${op}`), hint: op, active: c.op === op, onClick: () => update((x) => (x.op = op)) })),
        },
        { type: 'button', icon: 'stroke', title: t('d2.dashed'), active: dashed, onClick: () => update((x) => setAttr(x.attrs, 'style.stroke-dash', dashed ? null : '3')) },
        {
          type: 'button',
          icon: 'swap',
          title: t('edge.reverse'),
          onClick: () => update((x) => ([x.from, x.to] = [x.to, x.from])),
        },
        { type: 'button', icon: 'trash', title: t('edge.delete'), danger: true, onClick: () => apply({ ...clone(m), conns: m.conns.filter((_, k) => k !== i) }) },
        { type: 'tag', text: `${fullPath(c, 'from')} ${c.op} ${fullPath(c, 'to')}` },
      ]
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    const paths = sel.map((s) => s.id)
    return [
      {
        type: 'button',
        icon: 'group',
        title: t('sel.group'),
        onClick: () => {
          // Mete las formas seleccionadas (de la raíz) en un contenedor nuevo
          const r = clone(m)
          const top = paths.filter((p) => !p.includes('.'))
          if (!top.length) return
          const id = freshName(
            r.root.children.map((c) => c.id),
            t('d2.group'),
          )
          const moved = r.root.children.filter((c) => top.includes(c.id))
          r.root.children = r.root.children.filter((c) => !top.includes(c.id))
          r.root.children.push({ id, label: t('canvas.newGroup'), attrs: [], children: moved, raw: [] })
          // Las conexiones de la raíz que tocan esas formas pasan a usar la ruta dentro del contenedor
          for (const c of r.conns)
            if (!c.scope)
              for (const end of ['from', 'to'] as const) if (top.includes(c[end].split('.')[0])) c[end] = `${id}.${c[end]}`
          for (const c of r.conns) if (c.scope && top.includes(c.scope.split('.')[0])) c.scope = `${id}.${c.scope}`
          apply({ model: r, select: [] })
        },
      },
      {
        type: 'button',
        icon: 'link',
        title: t('sel.chain'),
        onClick: () => {
          let r = m
          for (let i = 0; i < paths.length - 1; i++) r = addConn(r, paths[i], paths[i + 1])
          apply(r)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: removeShapes(m, paths), select: [] }) },
    ]
  },
}

export const d2Def: DiagramDef<D2Model> = {
  id: 'd2',
  family: 'D2',
  labelKey: 'type.d2',
  engine: 'd2',
  codeName: 'D2',
  // D2 acepta casi cualquier texto: se reconoce lo que no es de otro tipo y parece D2
  detect: (code) => {
    const first = code
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'))
    return !!first && /^("[^"]+"|[\wÀ-￿.-]+)\s*(:|->|<-|<->|--|\{|$)/.test(first) && !/^(graph|flowchart|digraph|strict)\b/i.test(first)
  },
  parse: parseD2,
  serialize: serializeD2,
  render: (code, { dark }) => renderD2(code, dark),
  adapter,
  stats: (m, t) => t('panel.stats', { nodes: allShapes(m).length, edges: m.conns.length, subgraphs: allShapes(m).filter((p) => findShape(m, p)!.shape.children.length).length }),
  addLabelKey: 'app.addNode',
  add: (m, t) => adapter.create!(m, null, t)!,
  controls: (m, apply, t) => {
    const cur = m?.root.attrs.find((a) => a.k === 'direction')?.v ?? 'down'
    const dirs: [string, string][] = [
      ['down', '↓ TD'],
      ['right', '→ LR'],
      ['up', '↑ BT'],
      ['left', '← RL'],
    ]
    return (
      <div className="seg" title={t('app.direction')}>
        {dirs.map(([d, label]) => (
          <button
            key={d}
            className={cur === d ? 'on' : ''}
            disabled={!m}
            onClick={() => {
              if (!m) return
              const r = clone(m)
              setAttr(r.root.attrs, 'direction', d === 'down' ? null : d)
              apply(r)
            }}
          >
            {label}
          </button>
        ))}
      </div>
    )
  },
  templates: [
    {
      nameKey: 'template.d2.arch',
      code: {
        es: `direction: right
usuario: Usuario {
  shape: person
}
nube: Nube {
  web: Servidor web
  api: API
  bd: Base de datos {
    shape: cylinder
  }
  web -> api: REST
  api -> bd: SQL
}
cache: Caché {
  shape: hexagon
}
usuario -> nube.web: HTTPS
nube.api -> cache: lectura
`,
        en: `direction: right
user: User {
  shape: person
}
cloud: Cloud {
  web: Web server
  api: API
  db: Database {
    shape: cylinder
  }
  web -> api: REST
  api -> db: SQL
}
cache: Cache {
  shape: hexagon
}
user -> cloud.web: HTTPS
cloud.api -> cache: read
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'a: Inicio\n', en: 'a: Start\n' } },
  ],
}
