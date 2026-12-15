import type { CanvasAdapter, DiagramDef, ToolItem } from '../types'
import { headerLine } from '../types'
import { colorItems } from '../common'
import type { Direction, FlowModel } from './model'
import { HEADS, SHAPES, STROKES } from './model'
import * as ops from './ops'
import { parseFlowchart } from './parse'
import { serializeFlowchart } from './serialize'
import { indexFlowSvg } from './svgIndex'
import { DirectionControl } from '../../components/DirectionControl'

const adapter: CanvasAdapter<FlowModel> = {
  index: indexFlowSvg,
  hintKey: 'canvas.hint',
  isEmpty: (m) => m.nodes.length === 0 && m.subgraphs.length === 0,
  placement: (t) => (t.kind === 'cluster' ? 'top-left' : t.kind === 'edge' ? 'mid' : 'above'),
  selectable: (t) => t.kind === 'node',
  connectable: (t) => t.kind === 'node',

  getText(m, t) {
    if (t.kind === 'node') return { value: m.nodes.find((n) => n.id === t.id)?.label ?? '' }
    if (t.kind === 'edge') return { value: m.edges[Number(t.id)]?.label ?? '' }
    if (t.kind === 'cluster') return { value: m.subgraphs.find((s) => s.id === t.id)?.label ?? '' }
    return null
  },
  setText(m, t, v) {
    if (t.kind === 'node') return ops.renameNode(m, t.id, v)
    if (t.kind === 'edge') return ops.setEdgeLabel(m, Number(t.id), v)
    return ops.renameSubgraph(m, t.id, v)
  },

  connect(m, from, to, t) {
    if (to && (to.kind === 'node' || to.kind === 'cluster')) {
      return to.id === from.id ? null : { model: ops.addEdge(m, from.id, to.id) }
    }
    if (to) return null
    const id = ops.freshId(m)
    return { model: ops.addChild(m, from.id, id, t('canvas.newNode')), edit: { kind: 'node', id } }
  },
  create(m, inside, t) {
    const id = ops.freshId(m)
    return { model: ops.addNode(m, id, t('canvas.newNode'), inside?.kind === 'cluster' ? inside.id : undefined), edit: { kind: 'node', id } }
  },
  addNext(m, from, t) {
    if (from.kind !== 'node') return null
    const id = ops.freshId(m)
    return { model: ops.addChild(m, from.id, id, t('canvas.newNode')), edit: { kind: 'node', id }, select: [{ kind: 'node', id }] }
  },
  remove: (m, ts) => ops.deleteNodes(m, ts.filter((x) => x.kind === 'node').map((x) => x.id)),

  toolbar(target, { model: m, t, apply, edit, selected }): ToolItem[] {
    if (target.kind === 'node') {
      const node = m.nodes.find((n) => n.id === target.id)
      if (!node) return []
      const ids = selected.length > 1 && selected.some((s) => s.id === node.id) ? selected.map((s) => s.id) : [node.id]
      const items: ToolItem[] = [
        { type: 'button', icon: 'edit', title: t('node.edit'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'shape',
          icon: 'shape',
          title: t('node.shape'),
          layout: 'grid',
          items: SHAPES.map((s) => ({
            label: t(`shape.${s.shape}`),
            hint: `${s.open}…${s.close}`,
            active: node.shape === s.shape,
            onClick: () => apply(ops.setShape(m, node.id, s.shape)),
          })),
        },
        { type: 'menu', id: 'color', icon: 'palette', title: t('node.color'), layout: 'colors', items: colorItems(t, (c) => apply(ops.setNodeFill(m, ids, c))) },
        { type: 'connect', icon: 'link', title: t('node.connect') },
        {
          type: 'button',
          icon: 'plus',
          title: t('node.addChild'),
          onClick: () => {
            const id = ops.freshId(m)
            apply({ model: ops.addChild(m, node.id, id, t('canvas.newNode')), edit: { kind: 'node', id }, select: [{ kind: 'node', id }] })
          },
        },
      ]
      if (node.parent)
        items.push({
          type: 'button',
          icon: 'ungroup',
          title: t('node.leaveSubgraph'),
          onClick: () => apply(ops.moveToSubgraph(m, [node.id], m.subgraphs.find((s) => s.id === node.parent)?.parent)),
        })
      items.push({ type: 'button', icon: 'trash', title: t('node.delete'), danger: true, onClick: () => apply(ops.deleteNodes(m, [node.id])) })
      items.push({ type: 'tag', text: node.id })
      return items
    }
    if (target.kind === 'edge') {
      const i = Number(target.id)
      const e = m.edges[i]
      if (!e) return []
      return [
        { type: 'button', icon: 'edit', title: t('edge.edit'), onClick: () => edit(target) },
        {
          type: 'menu',
          id: 'stroke',
          icon: 'stroke',
          title: t('edge.stroke'),
          items: STROKES.map((s) => ({ label: t(`stroke.${s.stroke}`), active: e.stroke === s.stroke, onClick: () => apply(ops.setEdgeStroke(m, i, s.stroke)) })),
        },
        {
          type: 'menu',
          id: 'head',
          icon: 'arrow',
          title: t('edge.head'),
          items: HEADS.map((h) => ({ label: t(`head.${h.head}`), active: e.head === h.head, onClick: () => apply(ops.setEdgeHead(m, i, h.head)) })),
        },
        { type: 'button', icon: 'bidir', title: t('edge.bidir'), active: e.bidir, onClick: () => apply(ops.toggleBidir(m, i)) },
        { type: 'button', icon: 'swap', title: t('edge.reverse'), onClick: () => apply(ops.reverseEdge(m, i)) },
        { type: 'button', icon: 'trash', title: t('edge.delete'), danger: true, onClick: () => apply(ops.deleteEdge(m, i)) },
        { type: 'tag', text: `${e.from} → ${e.to}` },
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
            const nid = ops.freshId(m)
            apply({ model: ops.addNode(m, nid, t('canvas.newNode'), id), edit: { kind: 'node', id: nid } })
          },
        },
        { type: 'button', icon: 'ungroup', title: t('cluster.ungroup'), onClick: () => apply(ops.ungroup(m, id)) },
        { type: 'tag', text: `subgraph ${id}` },
      ]
    }
    return []
  },

  selectionActions(sel, { model: m, t, apply }) {
    const ids = sel.filter((s) => s.kind === 'node').map((s) => s.id)
    return [
      {
        type: 'button',
        icon: 'group',
        title: t('sel.group'),
        onClick: () => {
          const sgId = ops.freshId(m, 'grupo')
          apply({ model: ops.groupNodes(m, ids, sgId, t('canvas.newGroup')), edit: { kind: 'cluster', id: sgId }, select: [] })
        },
      },
      {
        type: 'button',
        icon: 'link',
        title: t('sel.chain'),
        onClick: () => {
          let r = m
          for (let i = 0; i < ids.length - 1; i++) r = ops.addEdge(r, ids[i], ids[i + 1])
          apply(r)
        },
      },
      { type: 'button', icon: 'trash', title: t('sel.delete'), danger: true, onClick: () => apply({ model: ops.deleteNodes(m, ids), select: [] }) },
    ]
  },
}

export const flowchartDef: DiagramDef<FlowModel> = {
  id: 'mermaid-flowchart',
  family: 'Mermaid',
  labelKey: 'type.flowchart',
  engine: 'mermaid',
  detect: (code) => /^(flowchart|graph)(\s+(TB|TD|LR|RL|BT))?\s*;?$/.test(headerLine(code)),
  parse: parseFlowchart,
  serialize: serializeFlowchart,
  adapter,
  stats: (m, t) => t('panel.stats', { nodes: m.nodes.length, edges: m.edges.length, subgraphs: m.subgraphs.length }),
  addLabelKey: 'app.addNode',
  add: (m, t) => {
    const id = ops.freshId(m)
    return { model: ops.addNode(m, id, t('canvas.newNode')), edit: { kind: 'node', id } }
  },
  controls: (m, apply, t) => (
    <DirectionControl value={m?.direction} disabled={!m} title={t('app.direction')} onChange={(d: Direction) => m && apply(ops.setDirection(m, d))} />
  ),
  templates: [
    {
      nameKey: 'template.example',
      code: {
        es: `flowchart TD
    A([Inicio]) --> B[Añadir al carrito]
    B --> C{¿Usuario registrado?}
    C -->|Sí| D[Elegir envío]
    C -->|No| E[Crear cuenta]
    E --> D
    D --> F[(Pedidos)]
    subgraph pago [Pago]
        G[/Datos de tarjeta/] --> H{{Validar}}
    end
    F --> G
    H -.->|Error| G
    H ==> I([Fin])
    style I fill:#bbf7d0,stroke:#83ad91,color:#1f2328
`,
        en: `flowchart TD
    A([Start]) --> B[Add to cart]
    B --> C{Registered user?}
    C -->|Yes| D[Choose shipping]
    C -->|No| E[Create account]
    E --> D
    D --> F[(Orders)]
    subgraph payment [Payment]
        G[/Card details/] --> H{{Validate}}
    end
    F --> G
    H -.->|Error| G
    H ==> I([End])
    style I fill:#bbf7d0,stroke:#83ad91,color:#1f2328
`,
      },
    },
    { nameKey: 'template.empty', code: { es: 'flowchart TD\n', en: 'flowchart TD\n' } },
    {
      nameKey: 'template.simple',
      code: {
        es: 'flowchart LR\n    A[Idea] --> B[Diseño] --> C[Desarrollo] --> D[Lanzamiento]\n',
        en: 'flowchart LR\n    A[Idea] --> B[Design] --> C[Development] --> D[Launch]\n',
      },
    },
  ],
}
