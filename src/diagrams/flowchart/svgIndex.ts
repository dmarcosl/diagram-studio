// Relaciona los elementos del SVG que genera Mermaid con el modelo del flowchart.
import type { FlowModel } from './model'
import { addHit, mark } from '../svgUtil'

function nodeIdFromEl(el: Element, model: FlowModel): string | null {
  const dataId = el.getAttribute('data-id')
  if (dataId && model.nodes.some((n) => n.id === dataId)) return dataId
  const m = el.id.match(/flowchart-(.+)-\d+$/)
  if (m && model.nodes.some((n) => n.id === m[1])) return m[1]
  return null
}

function clusterIdFromEl(el: Element, model: FlowModel): string | null {
  for (const c of [el.getAttribute('data-id'), el.id]) {
    if (!c) continue
    const sg = model.subgraphs.find((s) => s.id === c || c.endsWith('-' + s.id))
    if (sg) return sg.id
  }
  return null
}

export function indexFlowSvg(svg: SVGSVGElement, model: FlowModel) {
  svg.querySelectorAll('g.node').forEach((el) => {
    const id = nodeIdFromEl(el, model)
    if (id) mark(el, 'node', id)
  })
  svg.querySelectorAll('g.cluster').forEach((el) => {
    const id = clusterIdFromEl(el, model)
    if (id) mark(el, 'cluster', id)
  })

  // Aristas: Mermaid les da ids L_<from>_<to>_<k>, con k el orden entre aristas
  // con los mismos extremos. Se cruzan por ese id y, si no, por orden.
  const paths = Array.from(new Set(svg.querySelectorAll<SVGPathElement>('path.flowchart-link, .edgePaths > path')))
  const expected = new Map<string, number>()
  const pairCount = new Map<string, number>()
  model.edges.forEach((e, i) => {
    const key = `${e.from}_${e.to}`
    const k = pairCount.get(key) ?? 0
    pairCount.set(key, k + 1)
    expected.set(`L_${key}_${k}`, i)
  })
  const labels = Array.from(svg.querySelectorAll('g.edgeLabel'))
  paths.forEach((path, order) => {
    const raw = path.getAttribute('data-id') || path.id
    let idx: number | undefined
    for (const [key, i] of expected) {
      if (raw === key || raw.endsWith('-' + key)) {
        idx = i
        break
      }
    }
    if (idx === undefined && paths.length === model.edges.length) idx = order
    if (idx === undefined) return
    mark(path, 'edge', String(idx))
    addHit(path, 'edge', String(idx))
    const lbl =
      labels.find((l) => l.querySelector('[data-id]')?.getAttribute('data-id') === raw) ??
      (labels.length === paths.length ? labels[order] : undefined)
    if (lbl) mark(lbl, 'edge', String(idx))
  })
}
