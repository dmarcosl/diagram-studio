// Operaciones del canvas sobre el modelo. Todas son puras: devuelven un modelo nuevo.
import type { Direction, EdgeHead, EdgeStroke, FlowModel, NodeShape } from './model'

type Op<A extends unknown[]> = (m: FlowModel, ...args: A) => FlowModel

const clone = (m: FlowModel): FlowModel => structuredClone(m)

export function freshId(m: FlowModel, prefix = 'n'): string {
  const used = new Set([...m.nodes.map((n) => n.id), ...m.subgraphs.map((s) => s.id)])
  let i = 1
  while (used.has(`${prefix}${i}`)) i++
  return `${prefix}${i}`
}

export const addNode: Op<[id: string, label: string, parent?: string, shape?: NodeShape]> = (m, id, label, parent, shape = 'rect') => {
  const r = clone(m)
  r.nodes.push({ id, label, shape, parent })
  return r
}

export const addChild: Op<[fromId: string, newId: string, label: string]> = (m, fromId, newId, label) => {
  const parent = m.nodes.find((n) => n.id === fromId)?.parent
  const r = addNode(m, newId, label, parent)
  r.edges.push({ from: fromId, to: newId, label: '', stroke: 'normal', head: 'arrow', bidir: false })
  return r
}

export const renameNode: Op<[id: string, label: string]> = (m, id, label) => {
  const r = clone(m)
  const n = r.nodes.find((x) => x.id === id)
  if (n) n.label = label
  return r
}

export const setShape: Op<[id: string, shape: NodeShape]> = (m, id, shape) => {
  const r = clone(m)
  const n = r.nodes.find((x) => x.id === id)
  if (n) n.shape = shape
  return r
}

export const setNodeFill: Op<[ids: string[], fill: string | null]> = (m, ids, fill) => {
  const r = clone(m)
  for (const id of ids) {
    const rest = (r.styles[id] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && !/^(fill|stroke|color):/.test(s))
    if (fill) rest.unshift(`fill:${fill}`, `stroke:${shade(fill)}`, `color:${textColorFor(fill)}`)
    if (rest.length) r.styles[id] = rest.join(',')
    else delete r.styles[id]
  }
  return r
}

export const deleteNodes: Op<[ids: string[]]> = (m, ids) => {
  const set = new Set(ids)
  const r = clone(m)
  r.nodes = r.nodes.filter((n) => !set.has(n.id))
  r.edges = r.edges.filter((e) => !set.has(e.from) && !set.has(e.to))
  for (const id of ids) delete r.styles[id]
  return r
}

export const addEdge: Op<[from: string, to: string]> = (m, from, to) => {
  const r = clone(m)
  r.edges.push({ from, to, label: '', stroke: 'normal', head: 'arrow', bidir: false })
  return r
}

export const deleteEdge: Op<[index: number]> = (m, index) => {
  const r = clone(m)
  r.edges.splice(index, 1)
  return r
}

export const setEdgeLabel: Op<[index: number, label: string]> = (m, index, label) => {
  const r = clone(m)
  if (r.edges[index]) r.edges[index].label = label
  return r
}

export const setEdgeStroke: Op<[index: number, stroke: EdgeStroke]> = (m, index, stroke) => {
  const r = clone(m)
  if (r.edges[index]) r.edges[index].stroke = stroke
  return r
}

export const setEdgeHead: Op<[index: number, head: EdgeHead]> = (m, index, head) => {
  const r = clone(m)
  const e = r.edges[index]
  if (e) {
    e.head = head
    if (head === 'none') e.bidir = false
  }
  return r
}

export const toggleBidir: Op<[index: number]> = (m, index) => {
  const r = clone(m)
  const e = r.edges[index]
  if (e) {
    if (e.head === 'none') e.head = 'arrow'
    e.bidir = !e.bidir
  }
  return r
}

export const reverseEdge: Op<[index: number]> = (m, index) => {
  const r = clone(m)
  const e = r.edges[index]
  if (e) [e.from, e.to] = [e.to, e.from]
  return r
}

export const setDirection: Op<[dir: Direction]> = (m, dir) => ({ ...clone(m), direction: dir })

export const groupNodes: Op<[ids: string[], sgId: string, label: string]> = (m, ids, sgId, label) => {
  const r = clone(m)
  const set = new Set(ids)
  const parents = new Set(r.nodes.filter((n) => set.has(n.id)).map((n) => n.parent))
  const common = parents.size === 1 ? [...parents][0] : undefined
  r.subgraphs.push({ id: sgId, label, parent: common })
  for (const n of r.nodes) if (set.has(n.id)) n.parent = sgId
  return r
}

export const renameSubgraph: Op<[id: string, label: string]> = (m, id, label) => {
  const r = clone(m)
  const sg = r.subgraphs.find((s) => s.id === id)
  if (sg) {
    // Si el id coincidía con el título y contiene espacios, le damos un id propio.
    if (sg.id === sg.label && !/^\w+$/.test(sg.id)) {
      const newId = freshId(r, 'sg')
      for (const n of r.nodes) if (n.parent === sg.id) n.parent = newId
      for (const s of r.subgraphs) if (s.parent === sg.id) s.parent = newId
      for (const e of r.edges) {
        if (e.from === sg.id) e.from = newId
        if (e.to === sg.id) e.to = newId
      }
      sg.id = newId
    }
    sg.label = label
  }
  return r
}

/** Elimina el subgrafo; su contenido pasa al nivel superior. */
export const ungroup: Op<[id: string]> = (m, id) => {
  const r = clone(m)
  const sg = r.subgraphs.find((s) => s.id === id)
  if (!sg) return r
  for (const n of r.nodes) if (n.parent === id) n.parent = sg.parent
  for (const s of r.subgraphs) if (s.parent === id) s.parent = sg.parent
  r.subgraphs = r.subgraphs.filter((s) => s.id !== id)
  r.edges = r.edges.filter((e) => e.from !== id && e.to !== id)
  return r
}

export const moveToSubgraph: Op<[ids: string[], sgId: string | undefined]> = (m, ids, sgId) => {
  const r = clone(m)
  const set = new Set(ids)
  for (const n of r.nodes) if (set.has(n.id)) n.parent = sgId
  return r
}

function hexToRgb(hex: string) {
  const h = hex.replace('#', '')
  const v = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16)
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

function shade(hex: string) {
  const [r, g, b] = hexToRgb(hex).map((c) => Math.round(c * 0.7))
  return '#' + [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')
}

function textColorFor(hex: string) {
  const [r, g, b] = hexToRgb(hex)
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#1f2328' : '#ffffff'
}
