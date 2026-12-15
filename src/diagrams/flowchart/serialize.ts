import type { FlowEdge, FlowModel, FlowNode } from './model'
import { SHAPES } from './model'

const INDENT = '    '

function escapeLabel(label: string): string {
  return label.replace(/"/g, '#quot;')
}

function needsQuotes(label: string, close: string): boolean {
  if (label === '') return false
  if (label.includes(close)) return true
  return /[()[\]{}<>|;:"&#/\\%]|^\s|\s$|--|==|\.-/.test(label)
}

export function nodeDecl(n: FlowNode): string {
  const cls = n.cls ? `:::${n.cls}` : ''
  if (n.shape === 'rect' && n.label === n.id) return n.id + cls
  const s = SHAPES.find((x) => x.shape === n.shape) ?? SHAPES[0]
  const text = needsQuotes(n.label, s.close) ? `"${escapeLabel(n.label)}"` : n.label
  return `${n.id}${s.open}${text}${s.close}${cls}`
}

export function linkToken(e: FlowEdge): string {
  let token: string
  const headCh = { arrow: '>', none: '', circle: 'o', cross: 'x' }[e.head]
  switch (e.stroke) {
    case 'invisible':
      return '~~~'
    case 'thick':
      token = '==' + (headCh || '=')
      break
    case 'dotted':
      token = '-.-' + headCh
      break
    default:
      token = '--' + (headCh || '-')
  }
  if (e.bidir && e.head !== 'none') token = (e.head === 'arrow' ? '<' : headCh) + token
  return token
}

export function edgeDecl(e: FlowEdge): string {
  const token = linkToken(e)
  const label = e.label && e.stroke !== 'invisible' ? `|${/[|"]/.test(e.label) ? `"${escapeLabel(e.label)}"` : e.label}|` : ''
  return `${e.from} ${token}${label} ${e.to}`
}

function subgraphHeader(id: string, label: string): string {
  if (id === label && /^\S+$/.test(id)) return `subgraph ${id}`
  if (!/^\S+$/.test(id)) return `subgraph ${label}`
  return `subgraph ${id} [${needsQuotes(label, ']') ? `"${escapeLabel(label)}"` : label}]`
}

export function serializeFlowchart(m: FlowModel): string {
  const out: string[] = [...m.preamble]
  out.push(`${m.keyword} ${m.direction}`)

  const emitScope = (parent: string | undefined, depth: number) => {
    const pad = INDENT.repeat(depth)
    for (const n of m.nodes) if (n.parent === parent) out.push(pad + nodeDecl(n))
    for (const sg of m.subgraphs) {
      if (sg.parent !== parent) continue
      out.push(pad + subgraphHeader(sg.id, sg.label))
      if (sg.direction) out.push(pad + INDENT + `direction ${sg.direction}`)
      emitScope(sg.id, depth + 1)
      out.push(pad + 'end')
    }
  }
  emitScope(undefined, 1)

  for (const e of m.edges) out.push(INDENT + edgeDecl(e))
  for (const [id, css] of Object.entries(m.styles)) out.push(`${INDENT}style ${id} ${css}`)
  for (const p of m.passthrough) out.push(INDENT + p)
  return out.join('\n') + '\n'
}
