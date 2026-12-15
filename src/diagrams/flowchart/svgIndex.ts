// Relaciona los elementos del SVG que genera Mermaid con el modelo
// (nodos, aristas y subgrafos), añadiendo atributos data-ds-* para la interacción.
import type { FlowModel } from './model'

export function nodeIdFromEl(el: Element, model: FlowModel): string | null {
  const dataId = el.getAttribute('data-id')
  if (dataId && model.nodes.some((n) => n.id === dataId)) return dataId
  const id = el.id
  // flowchart-<id>-<n>, posiblemente con prefijo del svg
  const m = id.match(/flowchart-(.+)-\d+$/)
  if (m && model.nodes.some((n) => n.id === m[1])) return m[1]
  return dataId
}

function clusterIdFromEl(el: Element, model: FlowModel): string | null {
  const candidates = [el.getAttribute('data-id'), el.id]
  for (const c of candidates) {
    if (!c) continue
    const sg = model.subgraphs.find((s) => s.id === c || c.endsWith('-' + s.id))
    if (sg) return sg.id
  }
  return null
}

/** Anota el SVG y crea zonas de impacto anchas para las aristas. */
export function indexSvg(svg: SVGSVGElement, model: FlowModel) {
  svg.querySelectorAll('g.node').forEach((el) => {
    const id = nodeIdFromEl(el, model)
    if (id) el.setAttribute('data-ds-node', id)
  })
  svg.querySelectorAll('g.cluster').forEach((el) => {
    const id = clusterIdFromEl(el, model)
    if (id) el.setAttribute('data-ds-cluster', id)
  })

  // Aristas: Mermaid les da ids L_<from>_<to>_<k>, con k el número de orden
  // entre aristas con los mismos extremos. Se cruzan con el modelo por ese id
  // y, si no se puede, por orden de aparición.
  const paths = Array.from(svg.querySelectorAll<SVGPathElement>('path.flowchart-link, .edgePaths > path'))
  const unique = Array.from(new Set(paths))
  const expected = new Map<string, number>()
  const pairCount = new Map<string, number>()
  model.edges.forEach((e, i) => {
    const key = `${e.from}_${e.to}`
    const k = pairCount.get(key) ?? 0
    pairCount.set(key, k + 1)
    expected.set(`L_${key}_${k}`, i)
  })
  const labels = Array.from(svg.querySelectorAll('g.edgeLabel'))
  unique.forEach((path, order) => {
    const raw = path.getAttribute('data-id') || path.id
    let idx: number | undefined
    for (const [key, i] of expected) {
      if (raw === key || raw.endsWith('-' + key)) {
        idx = i
        break
      }
    }
    if (idx === undefined && unique.length === model.edges.length) idx = order
    if (idx === undefined) return
    path.setAttribute('data-ds-edge', String(idx))
    const hit = path.cloneNode() as SVGPathElement
    hit.removeAttribute('id')
    hit.removeAttribute('marker-start')
    hit.removeAttribute('marker-end')
    hit.removeAttribute('style')
    hit.setAttribute('class', 'ds-edge-hit')
    hit.setAttribute('data-ds-edge', String(idx))
    path.after(hit)
    // Etiqueta de la arista (mismo orden, o enlazada por data-id)
    const lbl =
      labels.find((l) => {
        const inner = l.querySelector('[data-id]')
        return inner && inner.getAttribute('data-id') === raw
      }) ?? (labels.length === unique.length ? labels[order] : undefined)
    lbl?.setAttribute('data-ds-edge', String(idx))
  })
}
