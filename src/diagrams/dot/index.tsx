import type { CanvasAdapter, Change, DiagramDef, ToolItem } from '../types'
import { colorItems, freshName, shade, textColorFor } from '../common'
import { addHit, mark } from '../svgUtil'
import type { TFunc } from '../../i18n'
import { DirectionControl } from '../../components/DirectionControl'
import { Icon } from '../../components/Icon'
import { nodeLabel, parseDot, serializeDot, type Attrs, type DotModel } from './model'

const clone = (m: DotModel): DotModel => structuredClone(m)

const SHAPES = ['box', 'ellipse', 'circle', 'doublecircle', 'diamond', 'plaintext', 'note', 'cylinder', 'hexagon', 'parallelogram', 'component', 'folder', 'tab', 'house', 'octagon', 'star']
const STYLES = ['solid', 'dashed', 'dotted', 'bold', 'invis']
const ARROWHEADS = ['normal', 'vee', 'empty', 'dot', 'odot', 'diamond', 'odiamond', 'box', 'inv', 'tee', 'none']

const base = (id: string) => id.split(':')[0]
const isCluster = (id: string) => /^cluster/i.test(id)

function index(svg: SVGSVGElement, m: DotModel) {
  const title = (g: Element) => g.querySelector(':scope > title')?.textContent ?? ''
  const nodeIds = new Set(m.nodes.map((n) => n.id))
  svg.querySelectorAll('g.node').forEach((g) => {
    const id = title(g)
    if (nodeIds.has(id)) mark(g, 'node', id)
  })
  svg.querySelectorAll('g.cluster').forEach((g) => {
    const id = title(g)
    if (m.subgraphs.some((s) => s.id === id)) mark(g, 'cluster', id)
  })
  // Aristas: el título es "a->b" (o "a--b"); se cruza por orden de aparición entre aristas iguales
  const op = m.directed ? '->' : '--'
  const pending = new Map<string, number[]>()
  m.edges.forEach((e, i) => {
    const key = `${e.from}${op}${e.to}`
    pending.set(key, [...(pending.get(key) ?? []), i])
  })
  svg.querySelectorAll('g.edge').forEach((g) => {
    const list = pending.get(title(g))
    const i = list?.shift()
    if (i === undefined) return
    mark(g, 'edge', String(i))
    const path = g.querySelector('path')
    if (path) addHit(path, 'edge', String(i))
  })
}

function newNode(m: DotModel, t: TFunc, parent?: string): { model: DotModel; id: string } {
  const r = clone(m)
  const id = freshName(
    r.nodes.map((n) => n.id),
    'n',
  )
  r.nodes.push({ id, attrs: { label: t('canvas.newNode') }, parent })
  if (parent) r.subgraphs.find((s) => s.id === parent)?.members.push(id)
  return { model: r, id }
}

function addEdge(m: DotModel, from: string, to: string, attrs: Attrs = {}): DotModel {
  const r = clone(m)
  r.edges.push({ from, to, attrs })
  return r
}

function removeNodes(m: DotModel, ids: string[]): DotModel {
  const set = new Set(ids)
  const r = clone(m)
  r.nodes = r.nodes.filter((n) => !set.has(n.id))
  r.edges = r.edges.filter((e) => !set.has(base(e.from)) && !set.has(base(e.to)))
  for (const s of r.subgraphs) s.members = s.members.filter((id) => !set.has(id))
  return r
}

/** Mueve nodos a un subgrafo (o a la raíz) actualizando su pertenencia. */
function moveNodes(r: DotModel, ids: string[], to: string | undefined) {
  for (const n of r.nodes) {
    if (!ids.includes(n.id)) continue
    const from = r.subgraphs.find((s) => s.id === n.parent)
    if (from) from.members = from.members.filter((x) => x !== n.id)
    n.parent = to
    const dest = r.subgraphs.find((s) => s.id === to)
    if (dest && !dest.members.includes(n.id)) dest.members.push(n.id)
  }
}

function setAttr(m: DotModel, kind: 'node' | 'edge' | 'cluster', id: string, key: string, value: string | null): DotModel {
  const r = clone(m)
  const a = kind === 'node' ? r.nodes.find((n) => n.id === id)?.attrs : kind === 'edge' ? r.edges[Number(id)]?.attrs : r.subgraphs.find((s) => s.id === id)?.attrs
  if (!a) return m
  if (value === null) delete a[key]
  else a[key] = value
  return r
}

function setFill(m: DotModel, ids: string[], color: string | null): DotModel {
  const r = clone(m)
  for (const n of r.nodes) {
    if (!ids.includes(n.id)) continue
    const styles = (n.attrs.style ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s !== 'filled')
    if (color) {
      n.attrs.style = ['filled', ...styles].join(',')
      n.attrs.fillcolor = color
      n.attrs.color = shade(color)
      n.attrs.fontcolor = textColorFor(color)
    } else {
      if (styles.length) n.attrs.style = styles.join(',')
      else delete n.attrs.style
      delete n.attrs.fillcolor
      delete n.attrs.color
      delete n.attrs.fontcolor
    }
  }
  return r
}

function ungroup(m: DotModel, id: string): DotModel {
  const r = clone(m)
  const sg = r.subgraphs.find((s) => s.id === id)
  if (!sg) return m
  for (const n of r.nodes) if (n.parent === id) n.parent = sg.parent
  const up = r.subgraphs.find((s) => s.id === sg.parent)
  if (up) for (const x of sg.members) if (!up.members.includes(x)) up.members.push(x)
  for (const e of r.edges) if (e.scope === id) e.scope = sg.parent
  for (const s of r.subgraphs) if (s.parent === id) s.parent = sg.parent
  r.subgraphs = r.subgraphs.filter((s) => s.id !== id)
  return r
}

const adapter: CanvasAdapter<DotModel> = {
  index,
  hintKey: 'canvas.hint',
  isEmpty: (m) => m.nodes.length === 0,
  placement: (t) => (t.kind === 'cluster' ? 'top-left' : t.kind === 'edge' ? 'mid' : 'above'),
  selectable: (t) => t.kind === 'node',
  connectable: (t) => t.kind === 'node',
  anchor: (t) => t,

  getText(m, t) {
    if (t.kind === 'node') {
      const n = m.nodes.find((x) => x.id === t.id)
      return n ? { value: nodeLabel(n) } : null
    }
    if (t.kind === 'edge') return { value: m.edges[Number(t.id)]?.attrs.label ?? '' }
    if (t.kind === 'cluster') return { value: m.subgraphs.find((s) => s.id === t.id)?.attrs.label ?? '' }
    return null
  },
  setText(m, t, v) {
    if (t.kind === 'node') return setAttr(m, 'node', t.id, 'label', v === t.id ? null : v)
    return setAttr(m, t.kind as 'edge' | 'cluster', t.id, 'label', v.trim() ? v : null)
  },

  connect(m, from, to, t) {
    if (to?.kind === 'node') return to.id === from.id ? null : { model: addEdge(m, from.id, to.id) }
    if (to) return null
    const parent = m.nodes.find((n) => n.id === from.id)?.parent
    const n = newNode(m, t, parent)
    return { model: addEdge(n.model, from.id, n.id), edit: { kind: 'node', id: n.id } }
  },
  create(m, inside, t) {
    const n = newNode(m, t, inside?.kind === 'cluster' ? inside.id : undefined)
    return { model: n.model, edit: { kind: 'node', id: n.id } }
  },
  addNext(m, from, t) {
    if (from.kind !== 'node') return null
    const c = adapter.connect!(m, from, null, t)
    return c && { ...c, select: c.edit ? [c.edit] : [] }
  },
  remove: (m, ts) => removeNodes(
    m,
    ts.filter((x) => x.kind === 'node').map((x) => x.id),
  ),

  toolbar(target, { model: m, t, apply, edit, selected }): ToolItem[] {
    if (target.kind === 'node') {
      const n = m.nodes.find((x) => x.id === target.id)
      if (!n) return []
      const ids = selected.length > 1 && selected.some((s) => s.id === n.id) ? selected.map((s) => s.id) : [n.id]
      const shape = n.attrs.shape ?? m.nodeDefaults.shape ?? 'ellipse'
      const items: ToolItem[] = [
        { type: 'button', icon: 'edit', title: t('node.edit'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'shape',
          icon: 'shape',
          title: t('node.shape'),
          layout: 'grid',
          items: SHAPES.map((s) => ({ label: s, active: shape === s, onClick: () => apply(setAttr(m, 'node', n.id, 'shape', s)) })),
        },
        { type: 'menu', id: 'color', icon: 'palette', title: t('node.color'), layout: 'colors', items: colorItems(t, (c) => apply(setFill(m, ids, c))) },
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
      ]
      if (n.parent)
        items.push({
          type: 'button',
          icon: 'ungroup',
          title: t('node.leaveSubgraph'),
          onClick: () => {
            const r = clone(m)
            moveNodes(r, [n.id], r.subgraphs.find((s) => s.id === n.parent)?.parent)
            // Las aristas escritas dentro del subgrafo también lo meterían en él
            for (const e of r.edges) if (e.scope === n.parent && (base(e.from) === n.id || base(e.to) === n.id)) e.scope = undefined
            apply(r)
          },
        })
      items.push({ type: 'button', icon: 'trash', title: t('node.delete'), danger: true, onClick: () => apply(removeNodes(m, [n.id])) })
      items.push({ type: 'tag', text: n.id })
      return items
    }
    if (target.kind === 'edge') {
      const i = Number(target.id)
      const e = m.edges[i]
      if (!e) return []
      const style = e.attrs.style ?? 'solid'
      const head = e.attrs.arrowhead ?? 'normal'
      const both = e.attrs.dir === 'both'
      return [
        { type: 'button', icon: 'edit', title: t('edge.edit'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'style',
          icon: 'stroke',
          title: t('edge.stroke'),
          items: STYLES.map((s) => ({ label: t(`dot.style.${s}`), hint: s, active: style === s, onClick: () => apply(setAttr(m, 'edge', target.id, 'style', s === 'solid' ? null : s)) })),
        },
        {
          type: 'menu',
          id: 'head',
          icon: 'arrow',
          title: t('edge.head'),
          layout: 'grid',
          items: ARROWHEADS.map((h) => ({ label: h, active: head === h, onClick: () => apply(setAttr(m, 'edge', target.id, 'arrowhead', h === 'normal' ? null : h)) })),
        },
        { type: 'button', icon: 'bidir', title: t('edge.bidir'), active: both, onClick: () => apply(setAttr(m, 'edge', target.id, 'dir', both ? null : 'both')) },
        {
          type: 'button',
          icon: 'swap',
          title: t('edge.reverse'),
          onClick: () => {
            const r = clone(m)
            const x = r.edges[i]
            ;[x.from, x.to] = [x.to, x.from]
            apply(r)
          },
        },
        { type: 'button', icon: 'trash', title: t('edge.delete'), danger: true, onClick: () => apply({ ...clone(m), edges: m.edges.filter((_, k) => k !== i) }) },
        { type: 'tag', text: `${e.from} ${m.directed ? '->' : '--'} ${e.to}` },
      ]
    }
    if (target.kind === 'cluster') {
      const id = target.id
      return [
        { type: 'button', icon: 'edit', title: t('cluster.rename'), onClick: () => edit(target) },
        {
          type: 'button',
          icon: 'plus',
          title: t('cluster.addNode'),
          onClick: () => {
            const c = adapter.create!(m, target, t)
            if (c) apply(c)
          },
        },
        { type: 'button', icon: 'ungroup', title: t('cluster.ungroup'), onClick: () => apply(ungroup(m, id)) },
        { type: 'tag', text: `subgraph ${id}` },
      ]
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    const ids = sel.map((s) => s.id)
    return [
      {
        type: 'button',
        icon: 'group',
        title: t('sel.group'),
        onClick: () => {
          const r = clone(m)
          const id = freshName(
            r.subgraphs.map((s) => s.id),
            'cluster_',
          )
          const parents = new Set(r.nodes.filter((n) => ids.includes(n.id)).map((n) => n.parent))
          r.subgraphs.push({ id, attrs: { label: t('canvas.newGroup') }, parent: parents.size === 1 ? [...parents][0] : undefined, nodeDefaults: {}, edgeDefaults: {}, members: [] })
          moveNodes(r, ids, id)
          apply({ model: r, edit: { kind: 'cluster', id }, select: [] })
        },
      },
      {
        type: 'button',
        icon: 'link',
        title: t('sel.chain'),
        onClick: () => {
          let r = m
          for (let i = 0; i < ids.length - 1; i++) r = addEdge(r, ids[i], ids[i + 1])
          apply(r)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: removeNodes(m, ids), select: [] }) },
    ]
  },
}

export const dotDef: DiagramDef<DotModel> = {
  id: 'graphviz-dot',
  family: 'Graphviz',
  labelKey: 'type.dot',
  engine: 'graphviz',
  detect: (code) => {
    const s = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|#).*$/gm, '')
    return /^\s*(strict\s+)?(di)?graph\b[^\n{]*\{/i.test(s)
  },
  parse: parseDot,
  serialize: serializeDot,
  adapter,
  stats: (m, t) => t('panel.stats', { nodes: m.nodes.length, edges: m.edges.length, subgraphs: m.subgraphs.filter((s) => isCluster(s.id)).length }),
  addLabelKey: 'app.addNode',
  add: (m, t): Change<DotModel> => {
    const n = newNode(m, t)
    return { model: n.model, edit: { kind: 'node', id: n.id } }
  },
  controls: (m, apply, t) => {
    const rd = (m?.graphAttrs.rankdir ?? 'TB').toUpperCase()
    const dir = (rd === 'TB' ? 'TD' : rd) as 'TD' | 'LR' | 'BT' | 'RL'
    return (
      <>
        <DirectionControl
          value={m ? dir : undefined}
          disabled={!m}
          title={t('app.direction')}
          onChange={(d) => {
            if (!m) return
            const r = clone(m)
            if (d === 'TD') delete r.graphAttrs.rankdir
            else r.graphAttrs.rankdir = d
            apply(r)
          }}
        />
        <div className="seg" title={t('dot.graphKind')}>
          <button className={m?.directed ? 'on' : ''} disabled={!m} onClick={() => m && apply({ ...clone(m), directed: true })} title={t('dot.directed')}>
            <Icon name="arrow" /> digraph
          </button>
          <button className={m && !m.directed ? 'on' : ''} disabled={!m} onClick={() => m && apply({ ...clone(m), directed: false })} title={t('dot.undirected')}>
            <Icon name="stroke" /> graph
          </button>
        </div>
      </>
    )
  },
  templates: [
    {
      nameKey: 'template.dot.pipeline',
      code: {
        es: `digraph despliegue {
    rankdir=LR
    node [shape=box, style=rounded]
    subgraph cluster_ci {
        label="Integración continua"
        commit [label="Commit"]
        tests [label="Tests"]
        build [label="Build"]
    }
    subgraph cluster_cd {
        label="Entrega"
        staging [label="Staging"]
        prod [label="Producción", shape=doubleoctagon]
    }
    aprobacion [label="¿Aprobado?", shape=diamond, style=""]
    commit -> tests -> build -> staging
    staging -> aprobacion
    aprobacion -> prod [label="sí"]
    aprobacion -> commit [label="no", style=dashed]
}
`,
        en: `digraph deploy {
    rankdir=LR
    node [shape=box, style=rounded]
    subgraph cluster_ci {
        label="Continuous integration"
        commit [label="Commit"]
        tests [label="Tests"]
        build [label="Build"]
    }
    subgraph cluster_cd {
        label="Delivery"
        staging [label="Staging"]
        prod [label="Production", shape=doubleoctagon]
    }
    approval [label="Approved?", shape=diamond, style=""]
    commit -> tests -> build -> staging
    staging -> approval
    approval -> prod [label="yes"]
    approval -> commit [label="no", style=dashed]
}
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'digraph G {\n}\n', en: 'digraph G {\n}\n' } },
  ],
}
